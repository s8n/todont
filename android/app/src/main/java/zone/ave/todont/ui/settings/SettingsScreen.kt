package zone.ave.todont.ui.settings

import android.Manifest
import android.app.Activity
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.Key
import androidx.compose.material.icons.outlined.Language
import androidx.compose.material.icons.outlined.Smartphone
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.MaterialTheme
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import zone.ave.todont.BuildConfig
import zone.ave.todont.auth.Passkeys
import zone.ave.todont.data.ACCENTS
import zone.ave.todont.data.Avatars
import zone.ave.todont.data.NOTIFY_EVENTS
import zone.ave.todont.data.Snapshot
import zone.ave.todont.logic.MAX_TABS
import zone.ave.todont.logic.dayLong
import zone.ave.todont.logic.formatDue
import zone.ave.todont.logic.localParts
import zone.ave.todont.logic.toggleTab
import zone.ave.todont.notify.Notifier
import zone.ave.todont.notify.ReminderMode
import zone.ave.todont.sync.MeInfo
import zone.ave.todont.sync.PasskeyInfo
import zone.ave.todont.sync.SessionInfo
import zone.ave.todont.sync.SyncState
import zone.ave.todont.sync.str
import zone.ave.todont.ui.common.AccentButton
import zone.ave.todont.ui.common.Avatar
import zone.ave.todont.ui.common.ConfirmDialog
import zone.ave.todont.ui.common.GroupHeader
import zone.ave.todont.ui.common.SettingRow
import zone.ave.todont.ui.common.SwitchRow
import zone.ave.todont.ui.common.TextPrompt
import zone.ave.todont.ui.main.LocalUi
import zone.ave.todont.ui.main.Screen
import zone.ave.todont.ui.theme.accentColor
import zone.ave.todont.ui.theme.extra
import zone.ave.todont.ui.theme.onColor
import kotlinx.serialization.json.JsonArray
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

/** The twelve accents as two rows of six rounded-square swatches, like the web; the chosen one carries a ring and a check. */
@Composable
private fun AccentSwatches(current: String, onPick: (String) -> Unit) {
    Column(Modifier.fillMaxWidth().padding(horizontal = 14.dp)) {
        for (row in ACCENTS.keys.chunked(6)) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                for (name in row) {
                    val fill = accentColor(name)
                    val on = name == current || (name == "lamp" && current !in ACCENTS)
                    Box(
                        Modifier.size(48.dp).clip(CircleShape)
                            .selectable(on, role = Role.RadioButton) { onPick(name) }
                            .semantics { contentDescription = name },
                        contentAlignment = Alignment.Center,
                    ) {
                        if (on) Box(Modifier.size(40.dp).border(2.dp, MaterialTheme.colorScheme.onSurface, RoundedCornerShape(12.dp)))
                        Box(Modifier.size(30.dp).clip(RoundedCornerShape(9.dp)).background(fill), contentAlignment = Alignment.Center) {
                            if (on) Icon(Icons.Outlined.Check, null, Modifier.size(18.dp), tint = onColor(fill))
                        }
                    }
                }
            }
        }
    }
}

private fun dayOf(at: Long, today: String): String = formatDue(localParts(null, at).date, today).replaceFirstChar { it.lowercase() }

/** One signed-in browser or app. Every one but this phone's own can be signed out from here. */
@Composable
private fun SessionRow(sn: SessionInfo, current: Boolean, today: String, onSignOut: () -> Unit) {
    Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(start = 20.dp, end = 8.dp, top = 6.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(if (sn.kind == "app") Icons.Outlined.Smartphone else Icons.Outlined.Language, null, Modifier.size(20.dp), tint = extra.muted)
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    sn.name?.takeIf { it.isNotBlank() } ?: if (sn.kind == "app") "Android app" else "Browser",
                    Modifier.weight(1f, fill = false), style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
                if (current) {
                    Spacer(Modifier.width(8.dp))
                    Text(
                        "This device", style = MaterialTheme.typography.labelSmall, color = extra.accentText,
                        modifier = Modifier.clip(RoundedCornerShape(6.dp)).background(extra.accent.copy(alpha = 0.16f)).padding(horizontal = 6.dp, vertical = 2.dp),
                    )
                }
            }
            Text(
                "Signed in ${dayOf(sn.createdAt, today)}" + (sn.lastUsedAt?.let { ", last active ${dayOf(it, today)}" } ?: ""),
                style = MaterialTheme.typography.bodySmall, color = extra.muted,
            )
        }
        if (!current) TextButton(onSignOut) { Text("Sign out", color = extra.danger) } else Spacer(Modifier.width(12.dp))
    }
}

/** Which tabs the bottom bar has. Stays open while several are switched. */
@Composable
private fun TabsDialog(s: Snapshot, onDismiss: () -> Unit, onToggle: (String, Boolean) -> Unit) {
    val options = TAB_LABELS + s.projects.filter { !it.isInbox }.map { it.id to it.name }
    val full = s.tabs.size >= MAX_TABS
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Bottom bar") },
        confirmButton = { TextButton(onDismiss) { Text("Done") } },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                Text("Up to $MAX_TABS tabs. Browse is always there.", style = MaterialTheme.typography.bodyMedium, color = extra.muted)
                for ((tab, label) in options) {
                    val on = tab in s.tabs
                    val enabled = on || !full
                    Row(
                        Modifier.fillMaxWidth().heightIn(min = 48.dp).toggleable(on, enabled = enabled, role = Role.Checkbox) { onToggle(tab, it) },
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Checkbox(on, null, enabled = enabled)
                        Spacer(Modifier.width(12.dp))
                        Text(label, maxLines = 1, overflow = TextOverflow.Ellipsis, color = if (enabled) MaterialTheme.colorScheme.onSurface else extra.muted)
                    }
                }
            }
        },
    )
}

private val TAB_LABELS = listOf("inbox" to "Inbox", "today" to "Today", "upcoming" to "Upcoming")

private val THEMES = listOf("system" to "System", "dark" to "Dark", "light" to "Light", "amoled" to "AMOLED (true black)")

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
    // "loading", "ok", or "offline" when the account details could not be fetched.
    var meState by remember { mutableStateOf("loading") }
    val today = remember(s) { s.today() }
    suspend fun loadMe() {
        try {
            me = app.api.me()
            meState = "ok"
        } catch (e: Exception) {
            meState = "offline"
        }
    }
    val pickPicture = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri != null) ui.online {
            val jpeg = Avatars.shrink(context, uri)
            if (jpeg == null) { ui.say("That picture could not be read"); return@online }
            val at = app.api.setAvatar(jpeg)
            if (at > 0) app.avatars.put(s.userId, at, jpeg)
            app.sync.syncNow()
            ui.say("Picture updated")
        }
    }
    // Bumped to re-read things that are not observable state: the distributor list, the notification permission.
    var tick by remember { mutableIntStateOf(0) }
    LaunchedEffect(Unit) { loadMe() }
    val askNotify = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { tick++ }

    fun set(key: String, value: JsonElement) = ui.edit { app.actions.setSetting(key, value) }

    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = 32.dp)) {
        GroupHeader("Account")
        SettingRow("Server", app.prefs.serverUrl?.removePrefix("https://") ?: "")
        Row(
            Modifier.fillMaxWidth().heightIn(min = 64.dp).clickable(onClickLabel = "Change picture") { dialog = "picture" }.padding(horizontal = 20.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("Picture", Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge)
            // The picture itself is the control; a small pencil says it can be changed.
            Box {
                Avatar(s.me, size = 44.dp)
                Box(
                    Modifier.align(Alignment.BottomEnd).offset(x = 3.dp, y = 3.dp).size(20.dp).clip(CircleShape)
                        .background(MaterialTheme.colorScheme.background).padding(2.dp).clip(CircleShape).background(extra.raised),
                    contentAlignment = Alignment.Center,
                ) { Icon(Icons.Outlined.Edit, null, Modifier.size(12.dp), tint = MaterialTheme.colorScheme.onSurface) }
            }
        }
        SettingRow("Name", s.me?.name ?: "", chevron = true) { dialog = "name" }
        SettingRow("Passkeys", me?.let { m -> if (m.passkeys.size == 1) "1 passkey" else "${m.passkeys.size} passkeys" } ?: "", chevron = true) { ui.go(Screen.Passkeys) }
        me?.let { SettingRow("Recovery codes left", "${it.recoveryCodesLeft}") }
        SettingRow("Sign out", "", titleColor = extra.danger) { dialog = "signout" }

        GroupHeader("Appearance")
        SettingRow("Theme", THEMES.firstOrNull { it.first == s.theme }?.second ?: "System") { dialog = "theme" }
        Text(
            "The theme is synced between all your phones.",
            style = MaterialTheme.typography.bodySmall, color = extra.muted, modifier = Modifier.padding(horizontal = 20.dp),
        )
        Text("Accent color", style = MaterialTheme.typography.bodyLarge, modifier = Modifier.padding(start = 20.dp, end = 20.dp, top = 12.dp, bottom = 4.dp))
        AccentSwatches(s.accent) { name -> set("accent", JsonPrimitive(name)) }
        Text(
            "Buttons, the selected tab and the app's icon on the home screen follow this color. Some launchers take a moment to show the new icon.",
            style = MaterialTheme.typography.bodySmall, color = extra.muted, modifier = Modifier.padding(horizontal = 20.dp, vertical = 4.dp),
        )
        SwitchRow("Show animations", "", s.animations) { set("animations", JsonPrimitive(it)) }

        GroupHeader("General")
        SettingRow(
            "Start screen",
            when (val h = s.home) { "today" -> "Today"; "inbox" -> "Inbox"; "upcoming" -> "Upcoming"; else -> s.project(h)?.name?.let { "Project: $it" } ?: "Today" },
        ) { dialog = "home" }
        SettingRow(
            "Bottom bar",
            (s.tabs.mapNotNull { t -> TAB_LABELS.firstOrNull { it.first == t }?.second ?: s.project(t)?.name } + "Browse").joinToString(),
        ) { dialog = "tabs" }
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
                else "With UnifiedPush the server sends each reminder, and the notifications about what others do. Without it, reminders are alarms set from the tasks stored on this phone. Only one of the two is active at a time.",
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

        GroupHeader("Notifications")
        Text(
            "Activity by others in shared projects. These settings are account-wide." +
                (if (app.reminders.mode == ReminderMode.UnifiedPush) "" else " This phone only receives them through UnifiedPush (see Reminders above)."),
            style = MaterialTheme.typography.bodySmall, color = extra.muted, modifier = Modifier.padding(horizontal = 20.dp, vertical = 8.dp),
        )
        val off = s.notifyOff
        for ((event, label, hint) in NOTIFY_EVENTS) {
            SwitchRow(label, hint, event !in off) { on -> ui.edit { app.actions.setNotify(event, on) } }
        }
        Text(
            "Each project's menu also has notifications for added and completed tasks.",
            style = MaterialTheme.typography.bodySmall, color = extra.muted, modifier = Modifier.padding(horizontal = 20.dp, vertical = 8.dp),
        )

        GroupHeader("Signed-in devices")
        val sessions = me?.sessions.orEmpty().filter { it.kind == "web" || it.kind == "app" }
        when {
            meState == "loading" -> Text("Loading…", style = MaterialTheme.typography.bodyMedium, color = extra.muted, modifier = Modifier.padding(horizontal = 20.dp, vertical = 12.dp))
            meState == "offline" -> {
                Text(
                    "Couldn't reach the server. The list of devices is kept there, so it needs a connection.",
                    style = MaterialTheme.typography.bodyMedium, color = extra.muted, modifier = Modifier.padding(horizontal = 20.dp, vertical = 12.dp),
                )
                SettingRow("Try again", "") { meState = "loading"; ui.edit { loadMe() } }
            }
            else -> for (sn in sessions) {
                SessionRow(sn, sn.id == me?.session?.id, today) {
                    ui.online {
                        app.api.revokeSession(sn.id)
                        loadMe()
                        ui.say("Signed out that device")
                    }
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
        "theme" -> Choice("Theme", THEMES, s.theme, { dialog = "" }) { set("themeAndroid", JsonPrimitive(it)) }
        "picture" -> AlertDialog(
            onDismissRequest = { dialog = "" },
            title = { Text("Account picture") },
            text = { Text("Shown next to your name, on tasks assigned to you and on your comments. Everyone on this server can see it.") },
            confirmButton = {
                TextButton({
                    dialog = ""
                    pickPicture.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
                }) { Text("Choose a picture") }
            },
            dismissButton = {
                if (s.me?.avatarAt != null) TextButton({
                    dialog = ""
                    ui.online { app.api.removeAvatar(); app.sync.syncNow(); ui.say("Picture removed") }
                }) { Text("Remove", color = extra.danger) }
                else TextButton({ dialog = "" }) { Text("Cancel") }
            },
        )
        "home" -> Choice(
            "Start screen",
            listOf("today" to "Today", "inbox" to "Inbox", "upcoming" to "Upcoming") + s.projects.filter { !it.isInbox && it.archivedAt == null }.map { it.id to "Project: ${it.name}" },
            s.home, { dialog = "" },
        ) { set("home", JsonPrimitive(it)) }
        "tabs" -> TabsDialog(s, { dialog = "" }) { tab, on ->
            // From the latest state, not this screen's: a second tap may come before the first is drawn.
            ui.edit { app.actions.setSetting("tabs", JsonArray(toggleTab(app.repo.snapshot.tabs, tab, on).map { JsonPrimitive(it) })) }
        }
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

/** Every passkey on the account: rename or remove one, or add one on this phone. */
@Composable
fun PasskeysScreen() {
    val context = LocalContext.current
    val app = LocalUi.current.app
    val ui = LocalUi.current
    var me by remember { mutableStateOf<MeInfo?>(null) }
    var meState by remember { mutableStateOf("loading") }
    var renaming by remember { mutableStateOf<PasskeyInfo?>(null) }
    var removing by remember { mutableStateOf<PasskeyInfo?>(null) }
    suspend fun load() {
        meState = try { me = app.api.me(); "ok" } catch (e: Exception) { "offline" }
    }
    LaunchedEffect(Unit) { load() }
    val today = remember { java.time.LocalDate.now().toString() }
    val keys = me?.passkeys.orEmpty()

    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = 32.dp)) {
        Text(
            "Keeping multiple passkeys is highly recommended.",
            style = MaterialTheme.typography.bodySmall, color = extra.muted, modifier = Modifier.padding(start = 20.dp, end = 20.dp, top = 12.dp, bottom = 4.dp),
        )
        when (meState) {
            "loading" -> Text("Loading…", style = MaterialTheme.typography.bodyMedium, color = extra.muted, modifier = Modifier.padding(horizontal = 20.dp, vertical = 12.dp))
            "offline" -> {
                Text(
                    "Couldn't reach the server. Passkeys are kept there, so this list needs a connection.",
                    style = MaterialTheme.typography.bodyMedium, color = extra.muted, modifier = Modifier.padding(horizontal = 20.dp, vertical = 12.dp),
                )
                SettingRow("Try again", "") { meState = "loading"; ui.edit { load() } }
            }
            else -> for (k in keys) {
                Row(
                    Modifier.fillMaxWidth().heightIn(min = 64.dp).padding(start = 20.dp, end = 8.dp, top = 8.dp, bottom = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(Icons.Outlined.Key, null, Modifier.size(20.dp), tint = extra.muted)
                    Spacer(Modifier.width(14.dp))
                    Column(Modifier.weight(1f)) {
                        Text(k.name.ifBlank { "Passkey" }, style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(
                            "Added ${dayOf(k.createdAt, today)}, last used ${k.lastUsedAt?.let { dayOf(it, today) } ?: "never"}" + (k.rpId?.let { ", for $it" } ?: ""),
                            style = MaterialTheme.typography.bodySmall, color = extra.muted,
                        )
                    }
                    IconButton({ renaming = k }) { Icon(Icons.Outlined.Edit, "Rename ${k.name}", Modifier.size(20.dp), tint = extra.muted) }
                    IconButton({ removing = k }, enabled = keys.size > 1) {
                        Icon(Icons.Outlined.Delete, "Remove ${k.name}", Modifier.size(20.dp), tint = if (keys.size > 1) extra.danger else extra.muted.copy(alpha = 0.4f))
                    }
                }
            }
        }
        if (meState == "ok" && keys.size == 1) {
            Text(
                "Add another passkey before removing this one.",
                style = MaterialTheme.typography.bodySmall, color = extra.muted, modifier = Modifier.padding(horizontal = 20.dp, vertical = 4.dp),
            )
        }
        Spacer(Modifier.height(12.dp))
        Row(Modifier.padding(horizontal = 20.dp)) {
            AccentButton("Add a passkey on this phone", {
                ui.online {
                    val url = app.prefs.serverUrl ?: return@online
                    val opts = app.api.registerOptions(url, null, null)
                    val response = Passkeys(context as Activity).create(opts["options"].toString()) ?: return@online
                    app.api.registerVerify(url, opts.str("challengeId") ?: "", response, Build.MODEL, signedIn = true)
                    load()
                    ui.say("Passkey added")
                }
            })
        }
    }

    renaming?.let { k ->
        TextPrompt("Rename passkey", k.name, onDismiss = { renaming = null }) { n ->
            ui.online { app.api.renamePasskey(k.id, n); load() }
        }
    }
    removing?.let { k ->
        ConfirmDialog("Remove \"${k.name}\"?", "It will no longer sign you in.", "Remove", { removing = null }) {
            ui.online { app.api.deletePasskey(k.id); load(); ui.say("Passkey removed") }
        }
    }
}
