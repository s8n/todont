package app.todont.android.ui.task

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Send
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.AttachFile
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material.icons.outlined.SubdirectoryArrowLeft
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import app.todont.android.data.Attachment
import app.todont.android.data.Comment
import app.todont.android.data.Reminder
import app.todont.android.data.Snapshot
import app.todont.android.data.Task
import app.todont.android.data.labelsJson
import app.todont.android.logic.formatDue
import app.todont.android.logic.localParts
import app.todont.android.logic.orderBetween
import app.todont.android.logic.parseDate
import app.todont.android.ui.common.DayPickerDialog
import app.todont.android.ui.common.DueChoice
import app.todont.android.ui.common.LabelsDialog
import app.todont.android.ui.common.Pill
import app.todont.android.ui.common.SettingRow
import app.todont.android.ui.common.StruckTitle
import app.todont.android.ui.common.TaskCheckbox
import app.todont.android.ui.common.TaskMenu
import app.todont.android.ui.common.TaskRow
import app.todont.android.ui.common.TextPrompt
import app.todont.android.ui.common.describeDue
import app.todont.android.ui.common.inlineMarkdown
import app.todont.android.ui.main.LocalUi
import app.todont.android.ui.main.PickMode
import app.todont.android.ui.main.Sheet
import app.todont.android.ui.main.Ui
import app.todont.android.ui.theme.extra
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.put
import sh.calvin.reorderable.ReorderableColumn
import java.io.File

/**
 * Text that reads as rendered markdown (links tappable) until it is tapped,
 * then becomes a plain field. The edit is saved when focus leaves, on Done,
 * and when the sheet goes away.
 */
@Composable
private fun EditableMarkdown(
    value: String,
    placeholder: String,
    style: TextStyle,
    singleLine: Boolean,
    done: Boolean = false,
    onCommit: (String) -> Unit,
) {
    var editing by remember { mutableStateOf(false) }
    // The caret starts at the end: editing a title mostly means adding to it.
    var field by remember(value) { mutableStateOf(TextFieldValue(value, TextRange(value.length))) }
    val focus = remember { FocusRequester() }
    val latest by rememberUpdatedState(onCommit)
    fun commit() {
        if (field.text != value) latest(field.text)
    }
    DisposableEffect(Unit) { onDispose { if (editing) commit() } }
    if (!editing) {
        Box(Modifier.fillMaxWidth().clickable(onClickLabel = "Edit") { editing = true }) {
            if (value.isBlank()) Text(placeholder, style = style, color = extra.muted)
            else if (singleLine) StruckTitle(value, done, style)
            else Text(inlineMarkdown(value), style = style, color = MaterialTheme.colorScheme.onSurface)
        }
    } else {
        LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }
        var focused by remember { mutableStateOf(false) }
        BasicTextField(
            field,
            {
                // A title is one line that may wrap; Enter (also from a hardware keyboard) finishes the edit.
                if (singleLine && it.text.contains('\n')) { commit(); editing = false } else field = it
            },
            textStyle = style.copy(color = MaterialTheme.colorScheme.onSurface),
            cursorBrush = SolidColor(extra.accentText),
            keyboardOptions = KeyboardOptions(
                capitalization = KeyboardCapitalization.Sentences,
                imeAction = if (singleLine) ImeAction.Done else ImeAction.Default,
            ),
            keyboardActions = KeyboardActions(onDone = { commit(); editing = false }),
            modifier = Modifier.fillMaxWidth().focusRequester(focus).onFocusChanged {
                if (it.isFocused) focused = true
                else if (focused) { commit(); editing = false }
            },
        )
    }
}

private fun minutesLabel(min: Int): String = when {
    min == 0 -> "At the time it is due"
    min % 1440 == 0 -> if (min == 1440) "1 day before" else "${min / 1440} days before"
    min % 60 == 0 -> if (min == 60) "1 hour before" else "${min / 60} hours before"
    else -> "$min minutes before"
}

private fun reminderLabel(r: Reminder, today: String): String =
    if (r.kind == "at" && r.at != null && r.at.length >= 16) formatDue(r.at.substring(0, 10), today, r.at.substring(11, 16))
    else minutesLabel(r.minutesBefore ?: 0)

private fun durationLabel(min: Int): String =
    if (min % 60 == 0) "${min / 60} h" else if (min > 60) "${min / 60} h ${min % 60} min" else "$min min"

/** "45", "45m", "1.5h", "2 hours" → minutes. */
private fun parseDuration(text: String): Int? {
    val m = Regex("^(\\d+(?:[.,]\\d+)?)\\s*(m|min|mins|minutes|h|hr|hrs|hour|hours)?$").find(text.trim().lowercase()) ?: return null
    val n = m.groupValues[1].replace(',', '.').toDoubleOrNull() ?: return null
    val min = if (m.groupValues[2].startsWith("h")) n * 60 else n
    return Math.round(min).toInt().takeIf { it in 1..100_000 }
}

/** Fetch an attachment with the session and hand it to whatever app can show it. */
private fun openAttachment(ui: Ui, context: Context, a: Attachment) {
    ui.online {
        val dir = File(context.cacheDir, "attachments").apply { mkdirs() }
        val file = File(dir, a.name.replace(Regex("[^\\w.\\- ]"), "_").ifBlank { "file" })
        ui.app.api.download(a.key, file)
        val uri = FileProvider.getUriForFile(context, context.packageName + ".files", file)
        val view = Intent(Intent.ACTION_VIEW).setDataAndType(uri, a.mime.ifBlank { "*/*" }).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        try {
            context.startActivity(Intent.createChooser(view, a.name))
        } catch (e: Exception) {
            ui.say("No app on this phone can open ${a.name}")
        }
    }
}

private suspend fun readUpload(context: Context, uri: Uri): Triple<String, String, ByteArray>? = withContext(Dispatchers.IO) {
    val cr = context.contentResolver
    var name = "file"
    cr.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c -> if (c.moveToFirst()) name = c.getString(0) ?: name }
    val bytes = cr.openInputStream(uri)?.use { it.readBytes() } ?: return@withContext null
    Triple(name, cr.getType(uri) ?: "application/octet-stream", bytes)
}

@Composable
private fun CommentRow(c: Comment, s: Snapshot, today: String) {
    val ui = LocalUi.current
    val context = LocalContext.current
    val at = localParts(null, c.createdAt)
    Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 6.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(s.user(c.userId)?.name ?: "Someone", style = MaterialTheme.typography.labelLarge)
            Spacer(Modifier.width(8.dp))
            Text(formatDue(at.date, today, at.time), style = MaterialTheme.typography.bodySmall, color = extra.muted)
            Spacer(Modifier.weight(1f))
            if (c.userId == s.userId) {
                Text("Delete", style = MaterialTheme.typography.bodySmall, color = extra.muted, modifier = Modifier.clickable { ui.edit { ui.app.actions.deleteComment(c.id) } }.padding(4.dp))
            }
        }
        if (c.content.isNotBlank()) Text(inlineMarkdown(c.content), style = MaterialTheme.typography.bodyMedium)
        c.attachment?.let { a ->
            Row(
                Modifier.padding(top = 4.dp).clip(MaterialTheme.shapes.small).background(extra.raised).clickable { openAttachment(ui, context, a) }.padding(horizontal = 10.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(Icons.Outlined.AttachFile, null, Modifier.size(14.dp), tint = extra.muted)
                Spacer(Modifier.width(6.dp))
                Text(a.name, style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

/** A field as the web app shows it: a quiet label, then the value, which is muted while unset. */
@Composable
private fun FieldRow(label: String, value: String, unset: Boolean, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 20.dp).heightIn(min = 40.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(label, Modifier.width(100.dp), style = MaterialTheme.typography.bodyMedium, color = extra.muted)
        Text(
            value, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge,
            color = if (unset) extra.muted else MaterialTheme.colorScheme.onSurface, maxLines = 2, overflow = TextOverflow.Ellipsis,
        )
    }
}

@Composable
private fun SectionLabel(text: String, action: (@Composable () -> Unit)? = null) {
    Column(Modifier.fillMaxWidth().padding(top = 16.dp)) {
        Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 8.dp).heightIn(min = 40.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(text, style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
            action?.invoke()
        }
        HorizontalDivider(Modifier.padding(horizontal = 20.dp), color = MaterialTheme.colorScheme.outline)
    }
}

/** A subtask and everything below it, as rows in the same style as the project list. */
@Composable
private fun Subtree(task: Task, s: Snapshot, today: String, depth: Int, modifier: Modifier = Modifier, dragModifier: Modifier? = null) {
    val kids = s.children[task.id].orEmpty()
    Column(modifier) {
        TaskRow(task, s, today, depth = depth, collapsed = if (kids.isEmpty()) null else task.collapsed, dragModifier = dragModifier)
        if (!task.collapsed) for (k in kids) key(k.id) { Subtree(k, s, today, depth + 1) }
    }
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun TaskDetailSheet(taskId: String, s: Snapshot, today: String) {
    val ui = LocalUi.current
    val context = LocalContext.current
    val task = s.task(taskId)
    if (task == null) {
        LaunchedEffect(taskId) { ui.openTask = null }
        return
    }
    val actions = ui.app.actions
    val project = s.project(task.projectId)
    val section = task.sectionId?.let { s.t.sections[it] }
    val parent = task.parentId?.let { s.task(it) }
    val shared = s.isShared(task.projectId)
    var menu by remember { mutableStateOf(false) }
    var dialog by remember { mutableStateOf("") }
    var newSubtask by remember(taskId) { mutableStateOf("") }
    var newComment by remember(taskId) { mutableStateOf("") }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri != null) ui.online {
            val (name, mime, bytes) = readUpload(context, uri) ?: return@online
            if (bytes.size > 25 * 1024 * 1024) { ui.say("Files can be at most 25 MB"); return@online }
            val att = ui.app.api.upload(name, mime, bytes)
            actions.addComment(taskId, newComment.trim(), att)
            newComment = ""
        }
    }

    ModalBottomSheet({ ui.openTask = null }, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).navigationBarsPadding().imePadding().padding(bottom = 24.dp)) {
            // Where it lives, and the actions.
            Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    (project?.name ?: "") + (section?.let { " / ${it.name}" } ?: ""),
                    style = MaterialTheme.typography.bodySmall, color = extra.muted, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f).clickable(onClickLabel = "Move to…") { ui.sheet = Sheet.PickProject(setOf(taskId), PickMode.Move) }.padding(vertical = 8.dp),
                )
                Box {
                    IconButton({ menu = true }) { Icon(Icons.Outlined.MoreVert, "More actions", tint = extra.muted) }
                    TaskMenu(task, s, menu) { menu = false }
                }
                IconButton({ ui.openTask = null }) { Icon(Icons.Outlined.Close, "Close", tint = extra.muted) }
            }
            if (parent != null) {
                Row(
                    Modifier.fillMaxWidth().clickable { ui.openTask = parent.id }.padding(horizontal = 20.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(Icons.Outlined.SubdirectoryArrowLeft, null, Modifier.size(14.dp), tint = extra.muted)
                    Spacer(Modifier.width(6.dp))
                    Text("Subtask of ", style = MaterialTheme.typography.bodySmall, color = extra.muted)
                    Text(inlineMarkdown(parent.title, clickableLinks = false), style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
            // 10dp in, so the box itself lines up with the fields below it.
            Row(Modifier.fillMaxWidth().padding(start = 10.dp, end = 16.dp), verticalAlignment = Alignment.Top) {
                TaskCheckbox(task.completedAt != null, task.priority, { ui.toggleComplete(task) })
                Column(Modifier.weight(1f).padding(top = 7.dp)) {
                    key(taskId) {
                        EditableMarkdown(task.title, "Task name", MaterialTheme.typography.titleLarge, singleLine = true, done = task.completedAt != null) { v ->
                            if (v.isNotBlank()) ui.edit { actions.update(taskId) { put("title", v.trim()) } }
                        }
                        Spacer(Modifier.height(6.dp))
                        EditableMarkdown(task.description, "Description", MaterialTheme.typography.bodyMedium, singleLine = false) { v ->
                            ui.edit { actions.update(taskId) { put("description", v.trim()) } }
                        }
                    }
                }
            }
            Spacer(Modifier.height(8.dp))

            Spacer(Modifier.height(8.dp))
            FieldRow("Date", if (task.dueDate == null) "No date" else describeDue(DueChoice(task.dueDate, task.dueTime, task.recurrence), today), unset = task.dueDate == null) { ui.sheet = Sheet.Date(setOf(taskId)) }
            FieldRow("Deadline", task.deadline?.let { formatDue(it, today) } ?: "None", unset = task.deadline == null) { dialog = "deadline" }
            FieldRow("Priority", "Priority ${task.priority}", unset = task.priority == 4) { ui.sheet = Sheet.Priority(setOf(taskId)) }
            FieldRow("Labels", if (task.labels.isEmpty()) "None" else task.labels.joinToString(", "), unset = task.labels.isEmpty()) { dialog = "labels" }
            FieldRow("Duration", task.durationMin?.let { durationLabel(it) } ?: "None", unset = task.durationMin == null) { dialog = "duration" }
            if (shared) FieldRow("Assignee", task.assigneeId?.let { s.user(it)?.name } ?: "Nobody", unset = task.assigneeId == null) { dialog = "assignee" }
            FieldRow("Parent task", parent?.let { app.todont.android.logic.plainText(it.title) } ?: "None", unset = parent == null) { dialog = "parent" }

            SectionLabel("Reminders") { IconButton({ dialog = "reminder" }, Modifier.size(40.dp)) { Icon(Icons.Outlined.Add, "Add reminder", tint = extra.muted) } }
            val reminders = s.reminders(taskId)
            if (reminders.isEmpty()) {
                val auto = s.autoReminder
                Text(
                    if (task.dueTime != null && auto != null) "Automatic: ${minutesLabel(auto).replaceFirstChar { it.lowercase() }}" else "None",
                    style = MaterialTheme.typography.bodyMedium, color = extra.muted, modifier = Modifier.padding(horizontal = 20.dp),
                )
            }
            FlowRow(Modifier.padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                for (r in reminders) Pill(reminderLabel(r, today) + "  ×") { ui.edit { actions.deleteReminder(r.id) } }
            }

            // Subtasks, laid out like the project list; hold and drag to reorder.
            val kids = s.children[taskId].orEmpty()
            SectionLabel(if (kids.isEmpty()) "Subtasks" else "Subtasks  ${kids.count { it.completedAt != null }}/${kids.size}")
            ReorderableColumn(
                list = kids,
                onSettle = { from, to ->
                    if (from != to) {
                        val moved = kids[from]
                        val rest = kids.toMutableList().apply { removeAt(from) }
                        val order = orderBetween(rest.getOrNull(to - 1)?.sortOrder, rest.getOrNull(to)?.sortOrder)
                        ui.edit { actions.update(moved.id) { put("sortOrder", order) } }
                    }
                },
            ) { _, kid, dragging ->
                key(kid.id) {
                    ReorderableItem {
                        Subtree(
                            kid, s, today, depth = 0,
                            modifier = if (dragging) Modifier.shadow(6.dp, RoundedCornerShape(10.dp)) else Modifier,
                            dragModifier = Modifier.longPressDraggableHandle(),
                        )
                    }
                }
            }
            Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Outlined.Add, null, Modifier.size(18.dp), tint = extra.accentText)
                Spacer(Modifier.width(12.dp))
                fun add() {
                    val t = newSubtask.trim()
                    if (t.isNotEmpty()) ui.edit { actions.addTask(t, task.projectId, task.sectionId, taskId) }
                    newSubtask = ""
                }
                Box(Modifier.weight(1f).padding(vertical = 12.dp)) {
                    if (newSubtask.isEmpty()) Text("Add subtask", style = MaterialTheme.typography.bodyMedium, color = extra.muted)
                    BasicTextField(
                        newSubtask, { newSubtask = it }, singleLine = true,
                        textStyle = MaterialTheme.typography.bodyLarge.copy(color = MaterialTheme.colorScheme.onSurface),
                        cursorBrush = SolidColor(extra.accentText),
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done, capitalization = KeyboardCapitalization.Sentences),
                        // The keyboard stays up so a list of ingredients can be typed one after another.
                        keyboardActions = KeyboardActions(onDone = { add() }),
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
                if (newSubtask.isNotBlank()) TextButton({ add() }) { Text("Add") }
            }

            HorizontalDivider(Modifier.padding(top = 8.dp), color = MaterialTheme.colorScheme.outline)
            val comments = s.comments(taskId)
            SectionLabel(if (comments.isEmpty()) "Comments" else "Comments  ${comments.size}")
            for (c in comments) key(c.id) { CommentRow(c, s, today) }
            Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 4.dp, top = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                OutlinedTextField(
                    newComment, { newComment = it }, placeholder = { Text("Add a comment") },
                    modifier = Modifier.weight(1f).heightIn(min = 48.dp), maxLines = 5,
                )
                IconButton({ picker.launch("*/*") }) { Icon(Icons.Outlined.AttachFile, "Attach a file", tint = extra.muted) }
                IconButton({
                    val text = newComment.trim()
                    newComment = ""
                    ui.edit { actions.addComment(taskId, text) }
                }, enabled = newComment.isNotBlank()) {
                    Icon(Icons.AutoMirrored.Outlined.Send, "Send comment", tint = if (newComment.isNotBlank()) extra.accentText else extra.muted)
                }
            }
        }
    }

    when (dialog) {
        "labels" -> LabelsDialog(s.labelNames, task.labels, { dialog = "" }) { ui.edit { actions.update(taskId) { put("labels", labelsJson(it)) } } }
        "deadline" -> AlertDialog(
            onDismissRequest = { dialog = "" },
            title = { Text("Deadline") },
            text = { Text("The day this has to be finished by, separate from the day you plan to do it.") },
            confirmButton = { TextButton({ dialog = "deadline-pick" }) { Text("Pick a day") } },
            dismissButton = {
                if (task.deadline != null) TextButton({ ui.edit { actions.update(taskId) { put("deadline", JsonNull) } }; dialog = "" }) { Text("Remove") }
                else TextButton({ dialog = "" }) { Text("Cancel") }
            },
        )
        "deadline-pick" -> DayPickerDialog(task.deadline ?: today, { dialog = "" }) { d -> ui.edit { actions.update(taskId) { put("deadline", d) } } }
        "duration" -> AlertDialog(
            onDismissRequest = { dialog = "" },
            title = { Text("Duration") },
            text = {
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    for (m in listOf(15, 30, 45, 60, 90, 120)) Pill(durationLabel(m), selected = task.durationMin == m) {
                        ui.edit { actions.update(taskId) { put("durationMin", m) } }; dialog = ""
                    }
                    Pill("Other…") { dialog = "duration-text" }
                }
            },
            confirmButton = { TextButton({ ui.edit { actions.update(taskId) { put("durationMin", JsonNull) } }; dialog = "" }) { Text("None") } },
            dismissButton = { TextButton({ dialog = "" }) { Text("Cancel") } },
        )
        "duration-text" -> TextPrompt("Duration", task.durationMin?.toString() ?: "", "45, 90m, 1.5h", onDismiss = { dialog = "" }) { v ->
            val m = parseDuration(v)
            if (m == null) ui.say("\"$v\" is not a duration") else ui.edit { actions.update(taskId) { put("durationMin", m) } }
        }
        "assignee" -> AlertDialog(
            onDismissRequest = { dialog = "" },
            title = { Text("Assignee") },
            confirmButton = { TextButton({ dialog = "" }) { Text("Cancel") } },
            text = {
                Column {
                    ChoiceRow("Nobody", task.assigneeId == null) { ui.edit { actions.update(taskId) { put("assigneeId", JsonNull) } }; dialog = "" }
                    for (m in s.membersOf(task.projectId)) {
                        ChoiceRow(s.user(m.userId)?.name ?: "Someone", task.assigneeId == m.userId) {
                            ui.edit { actions.update(taskId) { put("assigneeId", m.userId) } }; dialog = ""
                        }
                    }
                }
            },
        )
        "parent" -> {
            val below = remember(s, taskId) { s.descendantsOf(taskId).map { it.id }.toSet() + taskId }
            val candidates = remember(s, taskId) {
                s.tasksByProject[task.projectId].orEmpty().filter { it.completedAt == null && it.id !in below }.sortedBy { it.sortOrder }
            }
            AlertDialog(
                onDismissRequest = { dialog = "" },
                title = { Text("Parent task") },
                confirmButton = { TextButton({ dialog = "" }) { Text("Cancel") } },
                text = {
                    Column(Modifier.heightIn(max = 420.dp).verticalScroll(rememberScrollState())) {
                        ChoiceRow("None (top level)", task.parentId == null) { ui.edit { actions.update(taskId) { put("parentId", JsonNull) } }; dialog = "" }
                        for (c in candidates) {
                            ChoiceRow(app.todont.android.logic.plainText(c.title), task.parentId == c.id) {
                                ui.edit {
                                    val order = app.todont.android.logic.orderAfter(s.children[c.id].orEmpty().map { it.sortOrder })
                                    actions.update(taskId) { put("parentId", c.id); put("sortOrder", order) }
                                }
                                dialog = ""
                            }
                        }
                    }
                },
            )
        }
        "reminder" -> ReminderDialog(today, { dialog = "" }) { at, before -> ui.edit { actions.addReminder(taskId, at, before) } }
    }
}

@Composable
private fun ChoiceRow(text: String, selected: Boolean, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().clip(MaterialTheme.shapes.small).background(if (selected) extra.raised else androidx.compose.ui.graphics.Color.Transparent)
            .clickable(onClick = onClick).padding(horizontal = 12.dp, vertical = 12.dp),
    ) { Text(text, maxLines = 1, overflow = TextOverflow.Ellipsis) }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ReminderDialog(today: String, onDismiss: () -> Unit, onAdd: (at: String?, minutesBefore: Int?) -> Unit) {
    var text by remember { mutableStateOf("") }
    val parsed = remember(text) { parseDate(text, today)?.takeIf { it.date != null && it.time != null && it.recurrence == null } }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Add reminder") },
        confirmButton = {
            TextButton({ parsed?.let { onAdd("${it.date}T${it.time}", null) }; onDismiss() }, enabled = parsed != null) { Text("Add") }
        },
        dismissButton = { TextButton(onDismiss) { Text("Cancel") } },
        text = {
            Column {
                Text("Before the task is due", style = MaterialTheme.typography.labelLarge, color = extra.muted)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    for (m in listOf(0, 10, 30, 60, 1440)) Pill(minutesLabel(m)) { onAdd(null, m); onDismiss() }
                }
                Spacer(Modifier.height(12.dp))
                OutlinedTextField(
                    text, { text = it }, label = { Text("Or at a set time") }, placeholder = { Text("tomorrow 9am") }, singleLine = true,
                    supportingText = { Text(parsed?.let { formatDue(it.date!!, today, it.time) } ?: "A day and a time, for example \"fri 17:00\"") },
                    modifier = Modifier.fillMaxWidth(),
                )
            }
        },
    )
}
