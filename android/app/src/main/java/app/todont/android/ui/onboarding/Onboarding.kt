package app.todont.android.ui.onboarding

import android.app.Activity
import android.os.Build
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import app.todont.android.App
import app.todont.android.auth.PasskeyError
import app.todont.android.auth.Passkeys
import app.todont.android.sync.ApiError
import app.todont.android.sync.InstanceInfo
import app.todont.android.sync.normalizeServerUrl
import app.todont.android.sync.str
import app.todont.android.ui.common.AccentButton
import app.todont.android.ui.theme.extra
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.jsonPrimitive
import java.io.IOException

private fun deviceName(): String = listOf(Build.MANUFACTURER.replaceFirstChar { it.uppercase() }, Build.MODEL).joinToString(" ").trim().take(80)

/** Accepts a whole https://host/enroll#tde_… link or just the token. */
private fun enrollToken(input: String): String = input.trim().substringAfterLast('#').trim()

/**
 * First run: server address, then one of four ways in. All of them end with a
 * passkey on this phone and a session token.
 */
@Composable
fun OnboardingScreen(app: App) {
    val activity = LocalContext.current as Activity
    val scope = rememberCoroutineScope()
    var step by rememberSaveable { mutableStateOf(if (app.prefs.serverUrl != null) "connect" else "server") }
    var server by rememberSaveable { mutableStateOf(app.prefs.serverUrl ?: "") }
    var info by remember { mutableStateOf<InstanceInfo?>(null) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var name by rememberSaveable { mutableStateOf("") }
    var token by rememberSaveable { mutableStateOf("") }
    var code by rememberSaveable { mutableStateOf("") }
    var inviteKind by remember { mutableStateOf<String?>(null) }
    var inviteName by remember { mutableStateOf<String?>(null) }
    var codes by remember { mutableStateOf<List<String>>(emptyList()) }
    var pendingSession by remember { mutableStateOf<Pair<String, String>?>(null) }

    fun run(block: suspend () -> Unit) {
        if (busy) return
        busy = true
        error = null
        scope.launch {
            try {
                block()
            } catch (e: PasskeyError) {
                error = e.message
            } catch (e: ApiError) {
                error = e.message
            } catch (e: IOException) {
                error = "Couldn't reach the server. Check the address and your connection. (${e.message})"
            } finally {
                busy = false
            }
        }
    }

    suspend fun connect(): Pair<String, InstanceInfo>? {
        val url = normalizeServerUrl(server)
        if (url == null) { error = "That is not a server address. It should look like todo.example.org."; return null }
        val i = app.api.instance(url)
        info = i
        server = url
        return url to i
    }

    /** Register a passkey with a setup, invite or reset token and sign in with the session that comes back. */
    suspend fun register(url: String, regToken: String, regName: String?) {
        val opts = app.api.registerOptions(url, regToken, regName)
        val response = Passkeys(activity).create(opts["options"].toString()) ?: return
        val res = app.api.registerVerify(url, opts.str("challengeId") ?: "", response, deviceName(), signedIn = false)
        val userId = res.str("userId") ?: throw ApiError(500, "The server sent no account")
        val session = res.str("token") ?: throw ApiError(500, "The server sent no session")
        val recovery = (res["recoveryCodes"] as? JsonArray)?.map { it.jsonPrimitive.content }.orEmpty()
        if (recovery.isNotEmpty()) {
            // Shown once: hold the session until the user has seen them.
            codes = recovery
            pendingSession = userId to session
            step = "codes"
        } else {
            app.onSignedIn(url, userId, session)
        }
    }

    // Coming back with a server already known (signed out, or a session that ended): look it up straight away.
    LaunchedEffect(Unit) { if (step == "connect" && info == null) run { connect() } }

    Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
        Column(
            Modifier.fillMaxSize().safeDrawingPadding().imePadding().verticalScroll(rememberScrollState()).padding(24.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Column(Modifier.widthIn(max = 440.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Spacer(Modifier.height(32.dp))
                Text("todont", style = MaterialTheme.typography.displaySmall, color = extra.accentText)
                when (step) {
                    "server" -> {
                        Text("Where is your todont server?", style = MaterialTheme.typography.titleMedium)
                        OutlinedTextField(
                            server, { server = it }, label = { Text("Server address") }, placeholder = { Text("todo.example.org") }, singleLine = true,
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, capitalization = KeyboardCapitalization.None),
                            modifier = Modifier.fillMaxWidth(),
                        )
                        AccentButton("Continue", { run { if (connect() != null) step = "connect" } }, enabled = !busy && server.isNotBlank())
                    }
                    "connect" -> {
                        val i = info
                        if (i == null) {
                            Text(server, style = MaterialTheme.typography.bodyMedium, color = extra.muted)
                            AccentButton("Connect", { run { connect() } }, enabled = !busy)
                        } else if (i.needsSetup) {
                            Text("Set up ${i.name}", style = MaterialTheme.typography.titleMedium)
                            Text("This server has no accounts yet. Enter its setup token (the SETUP_TOKEN secret) to create the first one.", color = extra.muted)
                            OutlinedTextField(token, { token = it }, label = { Text("Setup token") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                            OutlinedTextField(name, { name = it }, label = { Text("Your name") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                            AccentButton("Create account with a passkey", { run { register(server, token.trim(), name) } }, enabled = !busy && token.isNotBlank() && name.isNotBlank())
                        } else {
                            Text("Sign in to ${i.name}", style = MaterialTheme.typography.titleMedium)
                            Text(server, style = MaterialTheme.typography.bodySmall, color = extra.muted)
                            AccentButton("Sign in with a passkey", {
                                run {
                                    val opts = app.api.loginOptions(server)
                                    val response = Passkeys(activity).get(opts["options"].toString()) ?: return@run
                                    val res = app.api.loginVerify(server, opts.str("challengeId") ?: "", response, deviceName())
                                    app.onSignedIn(server, res.str("userId") ?: "", res.str("token") ?: throw ApiError(500, "The server sent no session"))
                                }
                            }, enabled = !busy, modifier = Modifier.fillMaxWidth())
                            OutlinedButton({ step = "invite"; error = null }, Modifier.fillMaxWidth()) { Text("I have an invite or reset link") }
                            OutlinedButton({ step = "recover"; error = null }, Modifier.fillMaxWidth()) { Text("Use a recovery code") }
                        }
                        TextButton({ step = "server"; info = null; error = null }) { Text("Use a different server") }
                    }
                    "invite" -> {
                        Text("Invite or reset link", style = MaterialTheme.typography.titleMedium)
                        Text("Paste the link you were sent. It looks like https://…/enroll#tde_…", color = extra.muted)
                        OutlinedTextField(token, { token = it; inviteKind = null }, label = { Text("Link or token") }, modifier = Modifier.fillMaxWidth(), maxLines = 3)
                        if (inviteKind == null) {
                            AccentButton("Continue", {
                                run {
                                    val res = app.api.enrollCheck(server, enrollToken(token))
                                    inviteKind = res.str("kind")
                                    inviteName = res.str("name")
                                    name = inviteName ?: ""
                                }
                            }, enabled = !busy && token.isNotBlank())
                        } else {
                            if (inviteKind == "invite" && inviteName == null) {
                                OutlinedTextField(name, { name = it }, label = { Text("Choose a name") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                            } else {
                                Text(if (inviteKind == "reset") "This adds a new passkey to the account \"$inviteName\"." else "You are joining as \"$inviteName\".")
                            }
                            AccentButton("Create a passkey", { run { register(server, enrollToken(token), name.ifBlank { null }) } }, enabled = !busy && (inviteName != null || name.isNotBlank()))
                        }
                        TextButton({ step = "connect"; error = null }) { Text("Back") }
                    }
                    "recover" -> {
                        Text("Recover an account", style = MaterialTheme.typography.titleMedium)
                        Text("A recovery code lets you add a new passkey. Each code works once.", color = extra.muted)
                        OutlinedTextField(name, { name = it }, label = { Text("Account name") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                        OutlinedTextField(
                            code, { code = it }, label = { Text("Recovery code") }, placeholder = { Text("abcd-efgh-jkmn") }, singleLine = true,
                            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None), modifier = Modifier.fillMaxWidth(),
                        )
                        AccentButton("Continue", {
                            run {
                                val reset = app.api.recover(server, name.trim(), code.trim())
                                register(server, reset, null)
                            }
                        }, enabled = !busy && name.isNotBlank() && code.isNotBlank())
                        TextButton({ step = "connect"; error = null }) { Text("Back") }
                    }
                    "codes" -> {
                        Text("Your recovery codes", style = MaterialTheme.typography.titleMedium)
                        Text("Keep these somewhere safe. If you lose every passkey, one of them gets you back in. They are not shown again.", color = extra.muted)
                        SelectionContainer {
                            Column {
                                for (c in codes) Text(c, fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(vertical = 2.dp))
                            }
                        }
                        AccentButton("I have saved them", {
                            run { pendingSession?.let { app.onSignedIn(server, it.first, it.second) } }
                        }, enabled = !busy)
                    }
                }
                if (busy) Text("Working…", color = extra.muted, style = MaterialTheme.typography.bodySmall)
                error?.let { Text(it, color = extra.danger, style = MaterialTheme.typography.bodyMedium) }
            }
        }
    }
}
