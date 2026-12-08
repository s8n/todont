package app.todont.android.ui.common

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.Flag
import androidx.compose.material.icons.outlined.Inbox
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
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
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.todont.android.data.PROJECT_COLORS
import app.todont.android.data.Recurrence
import app.todont.android.data.Snapshot
import app.todont.android.logic.addDays
import app.todont.android.logic.formatDue
import app.todont.android.logic.fromDayNum
import app.todont.android.logic.parseDate
import app.todont.android.logic.startOfWeek
import app.todont.android.logic.toDayNum
import app.todont.android.logic.weekday
import app.todont.android.ui.theme.extra
import app.todont.android.ui.theme.projectColor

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

data class DueChoice(val date: String?, val time: String?, val recurrence: Recurrence?)

fun describeDue(c: DueChoice, today: String): String =
    if (c.date == null) "No date"
    else formatDue(c.date, today, c.time) + (c.recurrence?.let { ", ${it.text}" } ?: "")

/**
 * The date sheet: type a date the way Quick Add understands it ("fri 5pm",
 * "every other mon"), or use the shortcuts, the calendar and the clock.
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun DateSheet(initial: DueChoice, today: String, onDismiss: () -> Unit, onResult: (DueChoice) -> Unit) {
    var choice by remember { mutableStateOf(initial) }
    var text by remember { mutableStateOf("") }
    var calendar by remember { mutableStateOf(false) }
    var clock by remember { mutableStateOf(false) }
    val parsed = remember(text) { parseDate(text, today) }
    val focus = remember { FocusRequester() }

    fun commit(c: DueChoice) { onResult(c); onDismiss() }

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
                        text.isBlank() -> describeDue(choice, today)
                        parsed == null -> "That doesn't read as a date"
                        else -> describeDue(DueChoice(parsed.date, parsed.time, parsed.recurrence), today)
                    }
                    Text(msg)
                },
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done, capitalization = KeyboardCapitalization.None),
                keyboardActions = KeyboardActions(onDone = { parsed?.let { commit(DueChoice(it.date, it.time, it.recurrence)) } }),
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
                Pill("No date", selected = choice.date == null && text.isBlank()) { text = ""; choice = DueChoice(null, null, null) }
            }
            Spacer(Modifier.height(4.dp))
            SettingRow("Calendar", choice.date?.let { formatDue(it, today) } ?: "Pick a day") { calendar = true }
            SettingRow("Time", choice.time ?: "None", enabled = choice.date != null) { clock = true }
            if (choice.time != null) SettingRow("Remove time", "") { choice = choice.copy(time = null) }
            SettingRow("Repeat", choice.recurrence?.text ?: "Type it above, for example \"every week\"", enabled = choice.recurrence != null) {
                choice = choice.copy(recurrence = null)
            }
            if (choice.recurrence != null) {
                Text("Tap Repeat to stop repeating.", style = MaterialTheme.typography.bodySmall, color = extra.muted, modifier = Modifier.padding(horizontal = 20.dp))
            }
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), horizontalArrangement = Arrangement.End) {
                TextButton(onDismiss) { Text("Cancel") }
                Spacer(Modifier.width(8.dp))
                AccentButton("Save", { commit(parsed?.let { DueChoice(it.date, it.time, it.recurrence) } ?: choice) }, enabled = text.isBlank() || parsed != null)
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
                    choice = choice.copy(time = "%02d:%02d".format(state.hour, state.minute)); clock = false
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
    val state = rememberDatePickerState(initialSelectedDateMillis = toDayNum(initial) * 86_400_000L)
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

@Composable
fun Pill(text: String, selected: Boolean = false, color: Color? = null, onClick: () -> Unit) {
    // The web app's chip: a thin outline, and when set, full-strength text on a slightly raised fill.
    val shape = RoundedCornerShape(7.dp)
    Box(
        Modifier
            .padding(vertical = 4.dp)
            .clip(shape)
            .background(if (selected) extra.raised else Color.Transparent)
            .border(1.dp, if (selected) extra.muted else MaterialTheme.colorScheme.outline, shape)
            .clickable(onClick = onClick)
            .padding(horizontal = 11.dp, vertical = 6.dp),
    ) {
        Text(text, style = MaterialTheme.typography.bodyMedium, color = color ?: if (selected) MaterialTheme.colorScheme.onSurface else extra.muted, maxLines = 1)
    }
}

@Composable
fun SettingRow(title: String, value: String, enabled: Boolean = true, onClick: (() -> Unit)? = null) {
    Row(
        Modifier.fillMaxWidth()
            .then(if (onClick != null && enabled) Modifier.clickable(onClick = onClick) else Modifier)
            .padding(horizontal = 20.dp, vertical = 13.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(title, style = MaterialTheme.typography.bodyLarge, color = if (enabled) MaterialTheme.colorScheme.onSurface else extra.muted)
        Spacer(Modifier.width(16.dp))
        Spacer(Modifier.weight(1f))
        Text(value, style = MaterialTheme.typography.bodyMedium, color = extra.muted, maxLines = 2, overflow = TextOverflow.Ellipsis)
    }
}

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
                        Text("Priority $p", Modifier.weight(1f))
                        if (current == p) Icon(Icons.Outlined.Check, "Selected", tint = extra.accentText)
                    }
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

@Composable
fun ColorPicker(selected: String, onPick: (String) -> Unit) {
    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        for (c in PROJECT_COLORS) {
            Box(
                Modifier.size(34.dp).clip(CircleShape)
                    .border(2.dp, if (c == selected) MaterialTheme.colorScheme.onSurface else Color.Transparent, CircleShape)
                    .clickable(onClickLabel = c) { onPick(c) },
                contentAlignment = Alignment.Center,
            ) {
                Box(Modifier.size(22.dp).clip(CircleShape).background(projectColor(c)))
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
                text, { text = it }, placeholder = { Text(placeholder) }, singleLine = true,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { if (text.isNotBlank()) { onConfirm(text.trim()); onDismiss() } }),
                modifier = Modifier.fillMaxWidth().focusRequester(focus),
            )
        },
    )
}

@Composable
fun ConfirmDialog(title: String, body: String, confirm: String, onDismiss: () -> Unit, onConfirm: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        confirmButton = { TextButton({ onConfirm(); onDismiss() }) { Text(confirm, color = extra.danger) } },
        dismissButton = { TextButton(onDismiss) { Text("Cancel") } },
        title = { Text(title) },
        text = { Text(body) },
    )
}
