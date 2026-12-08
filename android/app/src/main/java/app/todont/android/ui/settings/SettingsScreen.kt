package app.todont.android.ui.settings

import android.Manifest
import android.app.Activity
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.todont.android.BuildConfig
import app.todont.android.auth.Passkeys
import app.todont.android.data.Snapshot
import app.todont.android.logic.dayLong
import app.todont.android.logic.localParts
import app.todont.android.notify.Notifier
import app.todont.android.notify.ReminderMode
import app.todont.android.sync.MeInfo
import app.todont.android.sync.SyncState
import app.todont.android.sync.str
import app.todont.android.ui.common.ConfirmDialog
import app.todont.android.ui.common.GroupHeader
import app.todont.android.ui.common.SettingRow
import app.todont.android.ui.common.TextPrompt
import app.todont.android.ui.main.LocalUi
import app.todont.android.ui.theme.extra
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive

@Composable
private fun Choice(title: String, options: List<Pair<String, String>>, current: String, onDismiss: () -> Unit, onPick: (String) -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(title) },
        confirmButton = { TextButton(onDismiss) { Text("Cancel") } },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                for ((value, label) in options) {
                    Text(
                        label,
                        color = if (value == current) extra.accentText else MaterialTheme.colorScheme.onSurface,
                        modifier = Modifier.fillMaxWidth().clickable { onPick(value); onDismiss() }.padding(vertical = 12.dp),
                    )
                }
            }
        },
    )
}

@Composable
private fun SwitchRow(title: String, hint: String, checked: Boolean, onChange: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth().clickable { onChange(!checked) }.padding(horizontal = 20.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.bodyLarge)
            Text(hint, style = MaterialTheme.typography.bodySmall, color = extra.muted)
        }
        Switch(
            checked, onChange,
            colors = SwitchDefaults.colors(checkedTrackColor = extra.accent, checkedThumbColor = extra.onAccent),
        )
    }
}

private fun autoLabel(min: Int?): String = when (min) {
    null -> "Off"
    0 -> "At the time a task is due"
    60 -> "1 hour before"
    else -> "$min minutes before"
}

@Composable
fun SettingsScreen(s: Snapshot) {
    val ui = LocalUi.current
    val app = ui.app
    val context = LocalContext.current
    val status by app.sync.status.collectAsStateWithLifecycle()
    val pending by app.repo.pending.collectAsStateWithLifecycle()
    var dialog by remember { mutableStateOf("") }
    var me by remember { mutableStateOf<MeInfo?>(null) }
    // Bumped to re-read things that are not observable state: the distributor list, the notification permission.
    var tick by remember { mutableIntStateOf(0) }
    LaunchedEffect(Unit) { runCatching { me = app.api.me() } }
    val askNotify = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { tick++ }

    fun set(key: String, value: JsonElement) = ui.edit { app.actions.setSetting(key, value) }

    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = 32.dp)) {
        GroupHeader("Account")
        SettingRow("Server", app.prefs.serverUrl?.removePrefix("https://") ?: "")
        SettingRow("Name", s.me?.name ?: "") { dialog = "name" }
        SettingRow("Passkeys", me?.let { m -> if (m.passkeys.size == 1) "1 passkey" else "${m.passkeys.size} passkeys" } ?: "")
        SettingRow("Add a passkey on this phone", "") {
            ui.online {
                val url = app.prefs.serverUrl ?: return@online
                val opts = app.api.registerOptions(url, null, null)
                val response = Passkeys(context as Activity).create(opts["options"].toString()) ?: return@online
                app.api.registerVerify(url, opts.str("challengeId") ?: "", response, Build.MODEL, signedIn = true)
                me = app.api.me()
                ui.say("Passkey added")
            }
        }
        me?.let { SettingRow("Recovery codes left", "${it.recoveryCodesLeft}") }
        SettingRow("Sign out", "") { dialog = "signout" }

        GroupHeader("Appearance")
        SettingRow("Theme", s.theme.replaceFirstChar { it.uppercase() }) { dialog = "theme" }

        GroupHeader("General")
        SettingRow(
            "Start screen",
            when (val h = s.home) { "today" -> "Today"; "inbox" -> "Inbox"; "upcoming" -> "Upcoming"; else -> s.project(h)?.name ?: "Today" },
        ) { dialog = "home" }
        SettingRow("Week starts on", dayLong(s.weekStart.coerceIn(0, 6))) { dialog = "week" }
        SwitchRow("Link titles", "Replace a pasted link with the title of its page", s.unfurl) { set("unfurl", JsonPrimitive(it)) }
        SettingRow("Time zone", s.timezone ?: java.time.ZoneId.systemDefault().id)

        GroupHeader("Reminders")
        key(tick) {
            val distributors = app.reminders.distributors()
            val mode = app.reminders.mode
            SettingRow(
                "Delivered by",
                when {
                    mode == ReminderMode.UnifiedPush -> "UnifiedPush (${app.reminders.currentDistributor() ?: "distributor"})"
                    app.reminders.wantsPush -> "Alarms on this phone, until UnifiedPush has registered"
                    else -> "Alarms on this phone"
                },
            ) { dialog = "push" }
            Text(
                if (distributors.isEmpty()) "No UnifiedPush distributor is installed, so reminders are set as alarms from the tasks stored on this phone. They work offline."
                else "With UnifiedPush the server sends each reminder. Without it, reminders are alarms set from the tasks stored on this phone. Only one of the two is active at a time.",
                style = MaterialTheme.typography.bodySmall, color = extra.muted, modifier = Modifier.padding(horizontal = 20.dp),
            )
            SettingRow("Automatic reminder", autoLabel(s.autoReminder)) { dialog = "auto" }
            if (!Notifier.canNotify(context)) {
                SettingRow("Notifications are off", "Allow") {
                    if (Build.VERSION.SDK_INT >= 33) askNotify.launch(Manifest.permission.POST_NOTIFICATIONS)
                }
            }
            if (mode == ReminderMode.UnifiedPush) {
                SettingRow("Send a test notification", "") {
                    ui.online { val n = app.api.testPush(); ui.say(if (n > 0) "Sent. It should arrive in a moment." else "The server has no push address for this account.") }
                }
            }
        }

        GroupHeader("Sync")
        SettingRow(
            "Status",
            when (status.state) {
                SyncState.Syncing -> "Syncing…"
                SyncState.Offline -> "Offline" + if (pending > 0) ", $pending waiting" else ""
                SyncState.Failed -> "Failed: ${status.message}"
                SyncState.SignedOut -> "Signed out"
                SyncState.Idle -> if (status.lastSyncAt > 0) "Up to date at ${localParts(null, status.lastSyncAt).time}" else "Not synced yet"
            },
        ) { app.sync.request() }

        GroupHeader("About")
        SettingRow("Version", BuildConfig.VERSION_NAME)
        SettingRow("Typeface", "Atkinson Hyperlegible Next (SIL OFL)")
    }

    when (dialog) {
        "name" -> TextPrompt("Your name", s.me?.name ?: "", onDismiss = { dialog = "" }) { n ->
            ui.online { app.api.rename(n); app.sync.syncNow() }
        }
        "signout" -> ConfirmDialog(
            "Sign out?",
            if (pending > 0) "$pending changes have not reached the server yet and will be lost." else "Your tasks stay on the server. The copy on this phone is removed.",
            "Sign out", { dialog = "" },
        ) { ui.edit { app.signOut() } }
        "theme" -> Choice("Theme", listOf("system" to "System", "dark" to "Dark", "light" to "Light"), s.theme, { dialog = "" }) { set("theme", JsonPrimitive(it)) }
        "home" -> Choice(
            "Start screen",
            listOf("today" to "Today", "inbox" to "Inbox", "upcoming" to "Upcoming") + s.projects.filter { !it.isInbox }.map { it.id to it.name },
            s.home, { dialog = "" },
        ) { set("home", JsonPrimitive(it)) }
        "week" -> Choice("Week starts on", (0..6).map { "$it" to dayLong(it) }, "${s.weekStart}", { dialog = "" }) { set("weekStart", JsonPrimitive(it.toInt())) }
        "auto" -> Choice(
            "Automatic reminder",
            listOf("off" to "Off", "0" to autoLabel(0), "10" to autoLabel(10), "30" to autoLabel(30), "60" to autoLabel(60)),
            s.autoReminder?.toString() ?: "off", { dialog = "" },
        ) { set("autoReminder", if (it == "off") JsonNull else JsonPrimitive(it.toInt())) }
        "push" -> {
            val distributors = app.reminders.distributors()
            Choice(
                "Deliver reminders by",
                distributors.map { it to "UnifiedPush: $it" } + ("" to "Alarms on this phone"),
                if (app.reminders.wantsPush) app.reminders.currentDistributor() ?: "" else "",
                { dialog = "" },
            ) { picked ->
                ui.edit {
                    app.reminders.choose(picked.ifEmpty { null })
                    tick++
                }
            }
        }
    }
}
