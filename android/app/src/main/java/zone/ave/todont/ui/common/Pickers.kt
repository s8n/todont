package zone.ave.todont.ui.common

import zone.ave.todont.App
import androidx.compose.ui.platform.LocalContext
import java.util.Locale
import androidx.compose.material3.DatePickerState
import zone.ave.todont.ui.theme.LocalMotion
import androidx.compose.material.icons.outlined.ChevronRight
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.indication
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.Flag
import androidx.compose.material.icons.outlined.Inbox
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.ripple
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TimePicker
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.material3.rememberTimePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.DpOffset
import androidx.compose.ui.unit.dp
import zone.ave.todont.data.PROJECT_COLORS
import zone.ave.todont.data.Recurrence
import zone.ave.todont.data.Snapshot
import zone.ave.todont.logic.addDays
import zone.ave.todont.logic.formatDue
import zone.ave.todont.logic.fromDayNum
import zone.ave.todont.logic.parseDate
import zone.ave.todont.logic.startOfWeek
import zone.ave.todont.logic.toDayNum
import zone.ave.todont.logic.weekday
import zone.ave.todont.ui.theme.extra
import zone.ave.todont.ui.theme.projectColor

/** A filled button in the accent color. */
@Composable
fun AccentButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true) {
    Button(
        onClick, modifier, enabled = enabled,
        shape = RoundedCornerShape(8.dp),
        colors = ButtonDefaults.buttonColors(containerColor = extra.accent, contentColor = extra.onAccent),
    ) { Text(text) }
}

@Composable
fun ColorDot(color: String?, modifier: Modifier = Modifier) {
    Box(modifier.size(10.dp).clip(CircleShape).background(projectColor(color)))
}

@Composable
fun SheetTitle(text: String) {
    Text(text, style = MaterialTheme.typography.titleMedium, modifier = Modifier.padding(horizontal = 20.dp, vertical = 8.dp))
}

/**
 * Pick where tasks go: a project, or one of its sections. Used by Move to…,
 * Duplicate to… and Copy subtasks to…, and by Quick Add.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ProjectPickerSheet(title: String, s: Snapshot, onDismiss: () -> Unit, onPick: (projectId: String, sectionId: String?) -> Unit) {
    var query by remember { mutableStateOf("") }
    ModalBottomSheet(onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        SheetTitle(title)
        OutlinedTextField(
            query, { query = it }, placeholder = { Text("Find a project or section") }, singleLine = true,
            modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp),
        )
        val q = query.trim().lowercase()
        LazyColumn(Modifier.fillMaxWidth().heightIn(max = 520.dp).navigationBarsPadding().imePadding()) {
            for (p in s.projects) {
                val sections = s.sections(p.id)
                val projectHit = q.isEmpty() || p.name.lowercase().contains(q)
                val hits = sections.filter { projectHit || it.name.lowercase().contains(q) }
                if (!projectHit && hits.isEmpty()) continue
                item(key = p.id) {
                    Row(
                        Modifier.fillMaxWidth().clickable { onPick(p.id, null) }.padding(horizontal = 20.dp, vertical = 13.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        if (p.isInbox) Icon(Icons.Outlined.Inbox, null, Modifier.size(16.dp), tint = extra.muted) else ColorDot(p.color, Modifier.padding(3.dp))
                        Spacer(Modifier.width(12.dp))
                        Text(p.name, style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
                items(hits, key = { it.id }) { sec ->
                    Row(
                        Modifier.fillMaxWidth().clickable { onPick(p.id, sec.id) }.padding(start = 48.dp, end = 20.dp, top = 11.dp, bottom = 11.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(sec.name, style = MaterialTheme.typography.bodyMedium, color = extra.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
        }
    }
}

/** `keepTime` and `keepRepeat` leave those as each task has them, when several are given a date at once. */
data class DueChoice(
    val date: String?, val time: String?, val recurrence: Recurrence?,
    val keepTime: Boolean = false, val keepRepeat: Boolean = false,
)

fun describeDue(c: DueChoice, today: String): String =
    if (c.date == null) "No date"
    else formatDue(c.date, today, c.time) + (c.recurrence?.let { ", ${it.text}" } ?: "")

/**
 * The date sheet: type a date the way Quick Add understands it ("fri 5pm",
 * "every other mon"), or use the shortcuts, the calendar and the clock.
 * With `several` tasks only what is chosen here changes: a new day keeps each
 * one's time and repeat.
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun DateSheet(initial: DueChoice, today: String, onDismiss: () -> Unit, several: Boolean = false, onResult: (DueChoice) -> Unit) {
    val start = remember { if (several) DueChoice(null, null, null, keepTime = true, keepRepeat = true) else initial }
    var choice by remember { mutableStateOf(start) }
    var text by remember { mutableStateOf("") }
    var calendar by remember { mutableStateOf(false) }
    var clock by remember { mutableStateOf(false) }
    val parsed = remember(text) { parseDate(text, today) }
    val focus = remember { FocusRequester() }

    fun commit(c: DueChoice) { onResult(c); onDismiss() }
    fun typed(): DueChoice? = parsed?.let {
        DueChoice(it.date, it.time, it.recurrence, keepTime = several && it.time == null, keepRepeat = several && it.recurrence == null)
    }
    val untouched = several && choice == start

    ModalBottomSheet(onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).navigationBarsPadding().imePadding().padding(bottom = 12.dp)) {
            SheetTitle("Date")
            OutlinedTextField(
                text, { text = it },
                placeholder = { Text("tomorrow 5pm, fri, every other mon…") },
                singleLine = true,
                isError = text.isNotBlank() && parsed == null,
                supportingText = {
                    val msg = when {
                        text.isBlank() -> if (untouched) "Each task keeps its time and repeat" else describeDue(choice, today)
                        parsed == null -> "That doesn't read as a date"
                        else -> describeDue(DueChoice(parsed.date, parsed.time, parsed.recurrence), today)
                    }
                    Text(msg)
                },
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done, capitalization = KeyboardCapitalization.None),
                keyboardActions = KeyboardActions(onDone = { typed()?.let { commit(it) } }),
                modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp).focusRequester(focus),
            )
            val sat = addDays(startOfWeek(today), 5).let { if (it < today) addDays(it, 7) else it }
            val quick = listOf(
                "Today" to today, "Tomorrow" to addDays(today, 1),
                (if (weekday(today) >= 5) "Next weekend" else "This weekend") to (if (weekday(today) >= 5) addDays(sat, 7) else sat),
                "Next week" to addDays(startOfWeek(today), 7),
            )
            FlowRow(Modifier.padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                for ((label, date) in quick) {
                    Pill(label, selected = choice.date == date && text.isBlank()) { text = ""; choice = choice.copy(date = date) }
                }
                Pill("No date", selected = choice.date == null && !untouched && text.isBlank()) { text = ""; choice = DueChoice(null, null, null) }
            }
            Spacer(Modifier.height(4.dp))
            SettingRow("Calendar", choice.date?.let { formatDue(it, today) } ?: "Pick a day") { calendar = true }
            SettingRow("Time", choice.time ?: if (choice.keepTime) "As it is" else "None", enabled = choice.date != null) { clock = true }
            if (choice.time != null) SettingRow("Remove time", "") { choice = choice.copy(time = null) }
            SettingRow("Repeat", choice.recurrence?.text ?: if (choice.keepRepeat) "As it is" else "Type it above, for example \"every week\"", enabled = choice.recurrence != null) {
                choice = choice.copy(recurrence = null)
            }
            if (choice.recurrence != null) {
                Text("Tap Repeat to stop repeating.", style = MaterialTheme.typography.bodySmall, color = extra.muted, modifier = Modifier.padding(horizontal = 20.dp))
            }
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), horizontalArrangement = Arrangement.End) {
                TextButton(onDismiss) { Text("Cancel") }
                Spacer(Modifier.width(8.dp))
                AccentButton("Save", { commit(typed() ?: choice) }, enabled = if (text.isBlank()) !untouched else parsed != null)
            }
        }
    }
    if (calendar) {
        DayPickerDialog(choice.date ?: today, { calendar = false }) { choice = choice.copy(date = it); text = "" }
    }
    if (clock) {
        val state = rememberTimePickerState(
            initialHour = choice.time?.substring(0, 2)?.toIntOrNull() ?: 9,
            initialMinute = choice.time?.substring(3, 5)?.toIntOrNull() ?: 0,
            is24Hour = true,
        )
        AlertDialog(
            onDismissRequest = { clock = false },
            confirmButton = {
                TextButton({
                    choice = choice.copy(time = "%02d:%02d".format(state.hour, state.minute), keepTime = false); clock = false
                }) { Text("OK") }
            },
            dismissButton = { TextButton({ clock = false }) { Text("Cancel") } },
            text = { TimePicker(state) },
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DayPickerDialog(initial: String, onDismiss: () -> Unit, onPick: (String) -> Unit) {
    val at = toDayNum(initial) * 86_400_000L
    val weekStart = App.of(LocalContext.current).repo.snapshot.weekStart.coerceIn(0, 6)
    // The picker takes its first day of the week from the locale, so it gets this one's with the day set.
    val state = remember {
        val locale = Locale.Builder().setLocale(Locale.getDefault())
            .setUnicodeLocaleKeyword("fw", listOf("mon", "tue", "wed", "thu", "fri", "sat", "sun")[weekStart]).build()
        DatePickerState(locale, initialSelectedDateMillis = at, initialDisplayedMonthMillis = at)
    }
    DatePickerDialog(
        onDismissRequest = onDismiss,
        confirmButton = {
            TextButton({
                state.selectedDateMillis?.let { onPick(fromDayNum(Math.floorDiv(it, 86_400_000L))) }
                onDismiss()
            }) { Text("OK") }
        },
        dismissButton = { TextButton(onDismiss) { Text("Cancel") } },
    ) { DatePicker(state) }
}

/**
 * The web app's chip: a thin outline, and when set, full-strength text on a
 * slightly raised fill. It is drawn 34dp tall inside a 40dp touch target.
 * `quiet` leaves the outline off, for the project chip at the foot of Quick Add.
 */
@Composable
fun Chip(
    text: String,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
    iconTint: Color? = null,
    selected: Boolean = false,
    color: Color? = null,
    quiet: Boolean = false,
    onClick: () -> Unit,
) {
    val shape = RoundedCornerShape(8.dp)
    val interaction = remember { MutableInteractionSource() }
    val content = color ?: if (selected || quiet) MaterialTheme.colorScheme.onSurface else extra.muted
    Box(
        modifier.heightIn(min = 40.dp).clickable(interaction, indication = null, role = Role.Button, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Row(
            Modifier
                .height(34.dp)
                .clip(shape)
                .background(if (selected) extra.raised else Color.Transparent)
                .then(if (quiet) Modifier else Modifier.border(1.dp, if (selected) extra.muted else MaterialTheme.colorScheme.outline, shape))
                .indication(interaction, ripple())
                .padding(start = if (icon != null) 9.dp else 12.dp, end = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (icon != null) {
                Icon(icon, null, Modifier.size(16.dp), tint = iconTint ?: content)
                Spacer(Modifier.width(6.dp))
            }
            Text(text, style = MaterialTheme.typography.bodyMedium, color = content, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}

@Composable
fun Pill(text: String, selected: Boolean = false, color: Color? = null, onClick: () -> Unit) =
    Chip(text, selected = selected, color = color, onClick = onClick)

/** A dropdown menu in the app's own shape and surface. Every item carries an icon, so the labels line up. */
@Composable
fun AppMenu(expanded: Boolean, onDismiss: () -> Unit, content: @Composable ColumnScope.() -> Unit) {
    DropdownMenu(
        expanded, onDismiss,
        // Kept off the screen edge, which the overflow buttons it hangs from sit right against.
        offset = DpOffset((-8).dp, 0.dp),
        shape = RoundedCornerShape(14.dp),
        containerColor = extra.raised,
        tonalElevation = 0.dp,
        shadowElevation = 6.dp,
        content = content,
    )
}

@Composable
fun MenuItem(text: String, icon: ImageVector, danger: Boolean = false, onClick: () -> Unit) {
    val c = if (danger) extra.danger else MaterialTheme.colorScheme.onSurface
    Row(
        Modifier.fillMaxWidth().heightIn(min = 46.dp).clickable(role = Role.Button, onClick = onClick).padding(start = 16.dp, end = 24.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, null, Modifier.size(20.dp), tint = if (danger) c else extra.muted)
        Spacer(Modifier.width(14.dp))
        Text(text, style = MaterialTheme.typography.bodyLarge, color = c, maxLines = 1)
    }
}

@Composable
fun MenuDivider() {
    HorizontalDivider(Modifier.padding(vertical = 6.dp), color = MaterialTheme.colorScheme.outline)
}

/** "Add task" as the last row of a list: the plus sits under the checkboxes and the words under the task titles. */
/** True inside an archived project, which is shown read-only: no rows for adding. */
val LocalReadOnly = androidx.compose.runtime.staticCompositionLocalOf { false }

@Composable
fun AddTaskRow(label: String = "Add task", onClick: () -> Unit) {
    if (LocalReadOnly.current) return
    Row(
        // The plus sits where a task's checkbox does.
        Modifier.fillMaxWidth().heightIn(min = 44.dp).clickable(role = Role.Button, onClick = onClick).padding(start = 27.dp, end = 16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.Outlined.Add, null, Modifier.size(18.dp), tint = extra.accentText)
        Spacer(Modifier.width(11.dp))
        Text(label, style = MaterialTheme.typography.bodyLarge, color = extra.muted)
    }
}

/** A title, an optional hint under it, and a switch in the accent color. The whole row toggles. */
@Composable
fun SwitchRow(title: String, hint: String, checked: Boolean, onChange: (Boolean) -> Unit) {
    Row(
        Modifier.fillMaxWidth().heightIn(min = 52.dp).clickable(role = Role.Switch) { onChange(!checked) }.padding(horizontal = 20.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.bodyLarge)
            if (hint.isNotEmpty()) Text(hint, style = MaterialTheme.typography.bodySmall, color = extra.muted)
        }
        Spacer(Modifier.width(16.dp))
        Switch(
            checked, onChange,
            colors = SwitchDefaults.colors(
                checkedTrackColor = extra.accent, checkedThumbColor = extra.onAccent,
                uncheckedTrackColor = extra.raised, uncheckedBorderColor = MaterialTheme.colorScheme.outline, uncheckedThumbColor = extra.muted,
            ),
        )
    }
}

/** A quiet rounded surface for what a screen says when it has nothing to list. */
@Composable
fun EmptyState(title: String, hint: String, modifier: Modifier = Modifier) {
    Column(
        modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 8.dp).clip(RoundedCornerShape(14.dp))
            .background(MaterialTheme.colorScheme.surfaceContainer).padding(horizontal = 20.dp, vertical = 28.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(title, style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center)
        if (hint.isNotEmpty()) {
            Spacer(Modifier.height(4.dp))
            Text(hint, style = MaterialTheme.typography.bodyMedium, color = extra.muted, textAlign = TextAlign.Center)
        }
    }
}

@Composable
fun SettingRow(title: String, value: String, enabled: Boolean = true, titleColor: Color? = null, chevron: Boolean = false, onClick: (() -> Unit)? = null) {
    Row(
        Modifier.fillMaxWidth().heightIn(min = 50.dp)
            .then(if (onClick != null && enabled) Modifier.clickable(onClick = onClick) else Modifier)
            .padding(horizontal = 20.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(title, style = MaterialTheme.typography.bodyLarge, color = if (!enabled) extra.muted else titleColor ?: MaterialTheme.colorScheme.onSurface)
        Spacer(Modifier.width(16.dp))
        Spacer(Modifier.weight(1f))
        Text(value, style = MaterialTheme.typography.bodyMedium, color = extra.muted, maxLines = 2, overflow = TextOverflow.Ellipsis)
        if (chevron) {
            Spacer(Modifier.width(6.dp))
            Icon(Icons.Outlined.ChevronRight, null, Modifier.size(20.dp), tint = extra.muted)
        }
    }
}

/** List items slide and fade into place as they come, go and move, unless animations are switched off. */
@Composable
fun androidx.compose.foundation.lazy.LazyItemScope.itemMotion(): Modifier =
    if (LocalMotion.current) Modifier.animateItem() else Modifier

@Composable
fun PriorityDialog(current: Int?, onDismiss: () -> Unit, onPick: (Int) -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        confirmButton = { TextButton(onDismiss) { Text("Cancel") } },
        title = { Text("Priority") },
        text = {
            Column {
                for (p in 1..4) {
                    Row(
                        Modifier.fillMaxWidth().clip(MaterialTheme.shapes.small).clickable { onPick(p); onDismiss() }.padding(vertical = 12.dp, horizontal = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Icon(Icons.Outlined.Flag, null, tint = extra.priority(p))
                        Spacer(Modifier.width(12.dp))
                        // 4 is what a task has when nobody chose a priority.
                        Text(if (p == 4) "No priority" else "Priority $p", Modifier.weight(1f))
                        if (current == p) Icon(Icons.Outlined.Check, "Selected", tint = extra.accentText)
                    }
                }
            }
        },
    )
}

/** Pick who a task is assigned to from the project's members, or nobody. */
@Composable
fun AssigneeDialog(s: Snapshot, projectId: String?, current: String?, onDismiss: () -> Unit, onPick: (String?) -> Unit) {
    @Composable
    fun row(user: zone.ave.todont.data.User?, text: String, selected: Boolean, onClick: () -> Unit) {
        Row(
            Modifier.fillMaxWidth().clip(MaterialTheme.shapes.small).background(if (selected) extra.raised else Color.Transparent)
                .clickable(onClick = onClick).heightIn(min = 48.dp).padding(horizontal = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (user != null) Avatar(user, size = 28.dp) else Spacer(Modifier.width(28.dp))
            Spacer(Modifier.width(12.dp))
            Text(text, Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (selected) Icon(Icons.Outlined.Check, "Selected", Modifier.size(18.dp), tint = extra.accentText)
        }
    }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Assignee") },
        confirmButton = { TextButton(onDismiss) { Text("Cancel") } },
        text = {
            Column(Modifier.heightIn(max = 420.dp).verticalScroll(rememberScrollState())) {
                row(null, "Nobody", current == null) { onPick(null); onDismiss() }
                for (m in projectId?.let { s.membersOf(it) }.orEmpty()) {
                    val u = s.user(m.userId)
                    row(u, u?.name ?: "Someone", current == m.userId) { onPick(m.userId); onDismiss() }
                }
            }
        },
    )
}

@Composable
fun LabelsDialog(all: List<String>, current: List<String>, onDismiss: () -> Unit, onSave: (List<String>) -> Unit) {
    var chosen by remember { mutableStateOf(current) }
    var fresh by remember { mutableStateOf("") }
    val names = remember(all, chosen) { (all + chosen).distinct() }
    fun addFresh() {
        val n = fresh.trim().removePrefix("@").replace(Regex("\\s+"), "_")
        if (n.isNotEmpty() && n !in chosen) chosen = chosen + n
        fresh = ""
    }
    AlertDialog(
        onDismissRequest = onDismiss,
        confirmButton = { TextButton({ addFresh(); onSave(chosen); onDismiss() }) { Text("Save") } },
        dismissButton = { TextButton(onDismiss) { Text("Cancel") } },
        title = { Text("Labels") },
        text = {
            Column(Modifier.heightIn(max = 420.dp).verticalScroll(rememberScrollState())) {
                OutlinedTextField(
                    fresh, { fresh = it }, placeholder = { Text("New label") }, singleLine = true,
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                    keyboardActions = KeyboardActions(onDone = { addFresh() }),
                    modifier = Modifier.fillMaxWidth(),
                )
                for (n in names) {
                    Row(
                        Modifier.fillMaxWidth().clickable { chosen = if (n in chosen) chosen - n else chosen + n },
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Checkbox(n in chosen, { chosen = if (n in chosen) chosen - n else chosen + n })
                        Text("@$n")
                    }
                }
            }
        },
    )
}

/** Rounded-square swatches that wrap onto as many lines as they need; the chosen one wears a ring. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ColorPicker(selected: String, onPick: (String) -> Unit) {
    // The last custom color stays on its swatch after a named one is picked, so going back is one tap.
    var custom by remember { mutableStateOf(selected.takeIf { zone.ave.todont.logic.parseHexColor(it) != null }) }
    var dialog by remember { mutableStateOf(false) }
    // Each cell is the 26dp swatch plus 4dp around it: the room for the ring, and together the 8dp gap.
    FlowRow(Modifier.fillMaxWidth()) {
        for (c in PROJECT_COLORS) {
            val on = c == selected
            Box(
                Modifier.size(34.dp).clip(RoundedCornerShape(11.dp))
                    .then(if (on) Modifier.border(2.dp, MaterialTheme.colorScheme.onSurface, RoundedCornerShape(11.dp)) else Modifier)
                    .selectable(on, role = Role.RadioButton) { onPick(c) }
                    .semantics { contentDescription = c },
                contentAlignment = Alignment.Center,
            ) {
                Box(Modifier.size(26.dp).clip(RoundedCornerShape(8.dp)).background(projectColor(c)))
            }
        }
        val on = custom != null && custom == selected
        Box(
            Modifier.size(34.dp).clip(RoundedCornerShape(11.dp))
                .then(if (on) Modifier.border(2.dp, MaterialTheme.colorScheme.onSurface, RoundedCornerShape(11.dp)) else Modifier)
                .selectable(on, role = Role.RadioButton) { dialog = true }
                .semantics { contentDescription = "Custom color" },
            contentAlignment = Alignment.Center,
        ) {
            val swatch = Modifier.size(26.dp).clip(RoundedCornerShape(8.dp))
            val c = custom
            if (c != null) Box(swatch.background(projectColor(c)))
            else Box(swatch.background(androidx.compose.ui.graphics.Brush.sweepGradient(HUES)), contentAlignment = Alignment.Center) {
                Icon(Icons.Outlined.Add, null, Modifier.size(16.dp), tint = Color.White)
            }
        }
    }
    if (dialog) CustomColorDialog(custom, { dialog = false }) { hex -> custom = hex; onPick(hex) }
}

/** A row of choices of which one is on, as the web app's segmented control. */
@Composable
fun Segmented(options: List<Pair<String, String>>, value: String, modifier: Modifier = Modifier, onChange: (String) -> Unit) {
    val shape = RoundedCornerShape(10.dp)
    Row(modifier.fillMaxWidth().clip(shape).border(1.dp, MaterialTheme.colorScheme.outline, shape).padding(3.dp)) {
        for ((v, label) in options) {
            val on = v == value
            Box(
                Modifier.weight(1f).height(38.dp).clip(RoundedCornerShape(7.dp))
                    .background(if (on) extra.raised else Color.Transparent)
                    .selectable(on, role = Role.RadioButton) { onChange(v) },
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    label, style = MaterialTheme.typography.bodyMedium.copy(fontWeight = if (on) FontWeight(600) else FontWeight(400)),
                    color = if (on) MaterialTheme.colorScheme.onSurface else extra.muted,
                )
            }
        }
    }
}

/** A small dialog asking for one line of text. */
@Composable
fun TextPrompt(
    title: String,
    initial: String = "",
    placeholder: String = "",
    confirm: String = "Save",
    multiline: Boolean = false,
    onDismiss: () -> Unit,
    onConfirm: (String) -> Unit,
) {
    var text by remember { mutableStateOf(initial) }
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }
    AlertDialog(
        onDismissRequest = onDismiss,
        confirmButton = { TextButton({ onConfirm(text.trim()); onDismiss() }, enabled = text.isNotBlank()) { Text(confirm) } },
        dismissButton = { TextButton(onDismiss) { Text("Cancel") } },
        title = { Text(title) },
        text = {
            OutlinedTextField(
                text, { text = it }, placeholder = { Text(placeholder) }, singleLine = !multiline, maxLines = if (multiline) 8 else 1,
                keyboardOptions = KeyboardOptions(imeAction = if (multiline) ImeAction.Default else ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { if (text.isNotBlank()) { onConfirm(text.trim()); onDismiss() } }),
                modifier = Modifier.fillMaxWidth().focusRequester(focus),
            )
        },
    )
}

@Composable
fun ConfirmDialog(title: String, body: String, confirm: String, onDismiss: () -> Unit, danger: Boolean = true, onConfirm: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        confirmButton = { TextButton({ onConfirm(); onDismiss() }) { Text(confirm, color = if (danger) extra.danger else extra.accentText) } },
        dismissButton = { TextButton(onDismiss) { Text("Cancel") } },
        title = { Text(title) },
        text = { Text(body) },
    )
}
