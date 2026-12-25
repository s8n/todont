package zone.ave.todont.ui.task

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.material.icons.outlined.Alarm
import androidx.compose.material.icons.outlined.CalendarToday
import androidx.compose.material.icons.outlined.ChevronRight
import androidx.compose.material.icons.outlined.EventBusy
import androidx.compose.material.icons.outlined.ExpandLess
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.Flag
import androidx.compose.material.icons.outlined.Inbox
import androidx.compose.material.icons.outlined.Notes
import androidx.compose.material.icons.outlined.Person
import androidx.compose.material.icons.outlined.Sell
import androidx.compose.material.icons.outlined.SubdirectoryArrowRight
import androidx.compose.material.icons.outlined.Tag
import androidx.compose.material.icons.outlined.Timer
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import zone.ave.todont.ui.common.Chip
import zone.ave.todont.ui.theme.projectColor
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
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
import zone.ave.todont.ui.common.ConfirmDialog
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Edit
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
import zone.ave.todont.data.Attachment
import zone.ave.todont.data.Comment
import zone.ave.todont.data.Reminder
import zone.ave.todont.data.Snapshot
import zone.ave.todont.data.Task
import zone.ave.todont.data.labelsJson
import zone.ave.todont.logic.formatDue
import zone.ave.todont.logic.localParts
import zone.ave.todont.logic.orderBetween
import zone.ave.todont.logic.parseDate
import zone.ave.todont.ui.common.AssigneeDialog
import zone.ave.todont.ui.common.Avatar
import zone.ave.todont.ui.common.DayPickerDialog
import zone.ave.todont.ui.common.DueChoice
import zone.ave.todont.ui.common.LabelsDialog
import zone.ave.todont.ui.common.Pill
import zone.ave.todont.ui.common.StruckTitle
import zone.ave.todont.ui.common.TaskCheckbox
import zone.ave.todont.ui.common.TaskMenu
import zone.ave.todont.ui.common.TaskRow
import zone.ave.todont.ui.common.TextPrompt
import zone.ave.todont.ui.common.describeDue
import zone.ave.todont.ui.common.inlineMarkdown
import zone.ave.todont.ui.main.LocalUi
import zone.ave.todont.ui.main.PickMode
import zone.ave.todont.ui.main.Sheet
import zone.ave.todont.ui.main.Ui
import zone.ave.todont.ui.theme.extra
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.put
import sh.calvin.reorderable.ReorderableColumn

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
    startEditing: Boolean = false,
    onCommit: (String) -> Unit,
) {
    var editing by remember { mutableStateOf(startEditing) }
    // The caret starts at the end: editing a title mostly means adding to it.
    var field by remember { mutableStateOf(TextFieldValue(value, TextRange(value.length))) }
    // The text the edit started from. A change arriving by sync while the user types
    // leaves the field alone; only text the user actually changed is saved.
    var startedFrom by remember { mutableStateOf(value) }
    val latestValue by rememberUpdatedState(value)
    fun beginEdit() {
        field = TextFieldValue(latestValue, TextRange(latestValue.length))
        startedFrom = latestValue
        editing = true
    }
    val focus = remember { FocusRequester() }
    val latest by rememberUpdatedState(onCommit)
    fun commit() {
        if (field.text != startedFrom && field.text != latestValue) latest(field.text)
    }
    DisposableEffect(Unit) { onDispose { if (editing) commit() } }
    if (!editing) {
        Box(Modifier.fillMaxWidth().clickable(onClickLabel = "Edit") { beginEdit() }) {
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
        val file = ui.app.attachments.file(a)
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
    var editing by remember(c.id) { mutableStateOf(false) }
    var deleting by remember(c.id) { mutableStateOf(false) }
    if (deleting) {
        ConfirmDialog("Delete this comment?", "It will be permanently deleted.", "Delete comment", { deleting = false }) {
            ui.edit { ui.app.actions.deleteComment(c.id) }
        }
    }
    if (editing) {
        TextPrompt("Edit comment", c.content, multiline = true, onDismiss = { editing = false }) { v ->
            if (v.isNotBlank() && v != c.content) ui.edit { ui.app.actions.editComment(c.id, v.trim()) }
        }
    }
    Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 6.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Avatar(s.user(c.userId), size = 24.dp)
            Spacer(Modifier.width(8.dp))
            Text(s.user(c.userId)?.name ?: "Someone", style = MaterialTheme.typography.labelLarge)
            Spacer(Modifier.width(8.dp))
            Text(formatDue(at.date, today, at.time), style = MaterialTheme.typography.bodySmall, color = extra.muted)
            Spacer(Modifier.weight(1f))
            if (c.userId == s.userId) {
                IconButton({ editing = true }, Modifier.size(40.dp)) { Icon(Icons.Outlined.Edit, "Edit comment", Modifier.size(18.dp), tint = extra.muted) }
                IconButton({ deleting = true }, Modifier.size(40.dp)) { Icon(Icons.Outlined.Delete, "Delete comment", Modifier.size(18.dp), tint = extra.danger) }
            }
        }
        // The text starts under the name, clear of the picture.
        if (c.content.isNotBlank()) Text(inlineMarkdown(c.content), style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(start = 32.dp, top = 2.dp))
        c.attachment?.let { a -> AttachmentView(a, Modifier.padding(start = 32.dp, top = 4.dp)) { openAttachment(ui, context, a) } }
    }
}

/** A picture is shown in place; any other file, and a picture that can't be loaded, by its name. Tapping opens the file. */
@Composable
private fun AttachmentView(a: Attachment, modifier: Modifier, onOpen: () -> Unit) {
    val files = LocalUi.current.app.attachments
    var image by remember(a.key) { mutableStateOf(files.cachedPreview(a)) }
    LaunchedEffect(a.key) { if (image == null && a.mime.startsWith("image/")) image = files.preview(a) }
    val shown = image
    if (shown != null) {
        Image(
            shown, a.name,
            // As wide as there is room for, but no taller than this and a small picture not blown up.
            modifier.heightIn(max = 260.dp).widthIn(max = shown.width.dp).aspectRatio(shown.width.toFloat() / shown.height)
                .clip(MaterialTheme.shapes.small).clickable(onClickLabel = "Open", onClick = onOpen),
        )
        return
    }
    Row(
        modifier.clip(MaterialTheme.shapes.small).background(extra.raised).clickable(onClickLabel = "Open", onClick = onOpen).padding(horizontal = 10.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.Outlined.AttachFile, null, Modifier.size(14.dp), tint = extra.muted)
        Spacer(Modifier.width(6.dp))
        Text(a.name, style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** A field that has a value: its icon, then the value. Tapping changes it. */
@Composable
private fun FieldRow(icon: ImageVector, value: String, label: String, tint: Color? = null, valueColor: Color? = null, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().clickable(onClickLabel = "Change $label", onClick = onClick).padding(start = FIELD_START, end = 16.dp).heightIn(min = 52.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        // The same 40dp column as the checkbox above, so icon and box share a center line, and the text starts where the title does.
        Box(Modifier.width(40.dp), contentAlignment = Alignment.Center) { Icon(icon, label, Modifier.size(20.dp), tint = tint ?: extra.muted) }
        Text(
            value, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge,
            color = valueColor ?: MaterialTheme.colorScheme.onSurface, maxLines = 2, overflow = TextOverflow.Ellipsis,
        )
    }
}

/** A rounded surface that groups rows, as Browse does. */
@Composable
private fun Card(content: @Composable ColumnScope.() -> Unit) {
    Column(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp).clip(RoundedCornerShape(14.dp)).background(MaterialTheme.colorScheme.surfaceContainer),
        content = content,
    )
}

@Composable
private fun CardDivider() = HorizontalDivider(Modifier.padding(start = FIELD_START + 40.dp), color = extra.lineSoft)

/** Where the checkbox (and every field icon under it) starts inside the card. */
private val FIELD_START = 6.dp

/**
 * A subtask and everything below it, as rows in the same style as the project
 * list. `first` is whether its own row opens the block, `last` whether the
 * last row under it closes the block.
 */
@Composable
private fun Subtree(
    task: Task, s: Snapshot, today: String, depth: Int, first: Boolean, last: Boolean,
    lifted: Boolean = false, dragModifier: Modifier? = null,
) {
    val kids = s.children[task.id].orEmpty()
    val open = !task.collapsed && kids.isNotEmpty()
    Column {
        TaskRow(
            task, s, today, depth = depth, collapsed = if (kids.isEmpty()) null else task.collapsed, dragModifier = dragModifier,
            lifted = lifted, first = first, last = last && !open,
        )
        if (open) kids.forEachIndexed { i, k -> key(k.id) { Subtree(k, s, today, depth + 1, first = false, last = last && i == kids.lastIndex) } }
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
    var removing by remember { mutableStateOf<Reminder?>(null) }
    removing?.let { r ->
        ConfirmDialog("Delete the reminder \"${reminderLabel(r, today)}\"?", "It will be permanently deleted.", "Delete", { removing = null }) {
            ui.edit { actions.deleteReminder(r.id) }
        }
    }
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

    // The page color behind, so the grouped cards stand out from it as they do in Browse.
    ModalBottomSheet({ ui.openTask = null }, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), containerColor = MaterialTheme.colorScheme.background) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).navigationBarsPadding().imePadding().padding(bottom = 24.dp)) {
            // Where it lives; tapping it moves the task.
            Row(Modifier.fillMaxWidth().padding(start = 8.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween) {
                Row(
                    Modifier.weight(1f, fill = false).clip(MaterialTheme.shapes.small)
                        .clickable(onClickLabel = "Move to…") { ui.sheet = Sheet.PickProject(setOf(taskId), PickMode.Move) }
                        .padding(horizontal = 8.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(
                        if (project?.isInbox != false) Icons.Outlined.Inbox else Icons.Outlined.Tag, null, Modifier.size(18.dp),
                        tint = if (project?.isInbox != false) extra.muted else projectColor(project.color),
                    )
                    Spacer(Modifier.width(8.dp))
                    Text(
                        (project?.name ?: "Inbox") + (section?.let { " / ${it.name}" } ?: ""),
                        style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false),
                    )
                    Icon(Icons.Outlined.ChevronRight, null, Modifier.size(18.dp), tint = extra.muted)
                }
                Box {
                    IconButton({ menu = true }) { Icon(Icons.Outlined.MoreVert, "More actions", tint = extra.muted) }
                    TaskMenu(task, s, menu) { menu = false }
                }
            }
            if (parent != null) {
                Row(
                    Modifier.fillMaxWidth().clickable { ui.openTask = parent.id }.padding(horizontal = 20.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(Icons.Outlined.SubdirectoryArrowLeft, null, Modifier.size(16.dp), tint = extra.muted)
                    Spacer(Modifier.width(6.dp))
                    Text("Subtask of ", style = MaterialTheme.typography.bodySmall, color = extra.muted)
                    Text(inlineMarkdown(parent.title, clickableLinks = false), style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }

            // The task, and every field that has a value.
            var showDescription by remember(taskId) { mutableStateOf(false) }
            val reminders = s.reminders(taskId)
            Card {
                Row(Modifier.fillMaxWidth().padding(start = FIELD_START, end = 16.dp, top = 6.dp, bottom = 10.dp), verticalAlignment = Alignment.Top) {
                    TaskCheckbox(task.completedAt != null, task.priority, { ui.toggleComplete(task) })
                    Column(Modifier.weight(1f).padding(top = 6.dp)) {
                        key(taskId) {
                            EditableMarkdown(task.title, "Task name", MaterialTheme.typography.titleLarge, singleLine = true, done = task.completedAt != null) { v ->
                                if (v.isNotBlank()) ui.edit { actions.update(taskId) { put("title", v.trim()) } }
                            }
                            if (task.description.isNotBlank() || showDescription) {
                                Spacer(Modifier.height(6.dp))
                                EditableMarkdown(task.description, "Description", MaterialTheme.typography.bodyMedium, singleLine = false, startEditing = showDescription && task.description.isBlank()) { v ->
                                    ui.edit { actions.update(taskId) { put("description", v.trim()) } }
                                }
                            }
                        }
                    }
                }
                if (task.dueDate != null) {
                    CardDivider()
                    FieldRow(
                        Icons.Outlined.CalendarToday, describeDue(DueChoice(task.dueDate, task.dueTime, task.recurrence), today), "date",
                        tint = if (task.dueDate < today) extra.danger else extra.accentText,
                    ) { ui.sheet = Sheet.Date(setOf(taskId)) }
                }
                if (task.deadline != null) {
                    CardDivider()
                    FieldRow(Icons.Outlined.EventBusy, "Deadline ${formatDue(task.deadline, today)}", "deadline", tint = if (task.deadline < today) extra.danger else null) { dialog = "deadline" }
                }
                if (task.priority < 4) {
                    CardDivider()
                    FieldRow(Icons.Outlined.Flag, "Priority ${task.priority}", "priority", tint = extra.priority(task.priority)) { ui.sheet = Sheet.Priority(setOf(taskId)) }
                }
                if (task.labels.isNotEmpty()) {
                    CardDivider()
                    FieldRow(Icons.Outlined.Sell, task.labels.joinToString(", ") { "@$it" }, "labels") { dialog = "labels" }
                }
                if (task.durationMin != null) {
                    CardDivider()
                    FieldRow(Icons.Outlined.Timer, durationLabel(task.durationMin), "duration") { dialog = "duration" }
                }
                if (shared && task.assigneeId != null) {
                    CardDivider()
                    FieldRow(Icons.Outlined.Person, s.user(task.assigneeId)?.name ?: "Someone", "assignee") { dialog = "assignee" }
                }
                if (reminders.isNotEmpty()) {
                    CardDivider()
                    Row(Modifier.fillMaxWidth().padding(start = FIELD_START, end = 8.dp).heightIn(min = 52.dp), verticalAlignment = Alignment.CenterVertically) {
                        Box(Modifier.width(40.dp), contentAlignment = Alignment.Center) { Icon(Icons.Outlined.Alarm, "Reminders", Modifier.size(20.dp), tint = extra.muted) }
                        FlowRow(Modifier.weight(1f).padding(vertical = 6.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            for (r in reminders) Chip(reminderLabel(r, today), icon = Icons.Outlined.Close, selected = true) { removing = r }
                        }
                        IconButton({ dialog = "reminder" }) { Icon(Icons.Outlined.Add, "Add reminder", tint = extra.muted) }
                    }
                }
            }

            // What is not set yet, one tap away.
            Row(
                Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                if (task.dueDate == null) Chip("Date", icon = Icons.Outlined.CalendarToday) { ui.sheet = Sheet.Date(setOf(taskId)) }
                if (task.description.isBlank() && !showDescription) Chip("Description", icon = Icons.Outlined.Notes) { showDescription = true }
                if (task.priority == 4) Chip("Priority", icon = Icons.Outlined.Flag) { ui.sheet = Sheet.Priority(setOf(taskId)) }
                if (reminders.isEmpty()) {
                    val auto = s.autoReminder
                    Chip(if (task.dueTime != null && auto != null) "Reminders (auto)" else "Reminders", icon = Icons.Outlined.Alarm) { dialog = "reminder" }
                }
                if (task.labels.isEmpty()) Chip("Labels", icon = Icons.Outlined.Sell) { dialog = "labels" }
                if (task.deadline == null) Chip("Deadline", icon = Icons.Outlined.EventBusy) { dialog = "deadline" }
                if (task.durationMin == null) Chip("Duration", icon = Icons.Outlined.Timer) { dialog = "duration" }
                if (shared && task.assigneeId == null) Chip("Assign", icon = Icons.Outlined.Person) { dialog = "assignee" }
                // A task with subtasks can't become a subtask (subtasks go one level deep).
                if (parent != null || s.children[taskId].isNullOrEmpty()) {
                    Chip(if (parent == null) "Make subtask" else "Parent task", icon = Icons.Outlined.SubdirectoryArrowRight) { dialog = "parent" }
                }
            }

            // Subtasks, laid out like the project list; hold and drag to reorder.
            val kids = s.children[taskId].orEmpty()
            // Subtasks go one level deep: a subtask shows this only for subtasks it had from before.
            if (task.parentId == null || kids.isNotEmpty()) {
            Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 8.dp, top = 12.dp).heightIn(min = 44.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("Subtasks", style = MaterialTheme.typography.titleMedium)
                if (kids.isNotEmpty()) {
                    Spacer(Modifier.width(8.dp))
                    Text("${kids.count { it.completedAt != null }}/${kids.size}", style = MaterialTheme.typography.bodyMedium, color = extra.muted)
                }
                Spacer(Modifier.weight(1f))
                if (kids.isNotEmpty()) IconButton({ ui.edit { actions.update(taskId) { put("collapsed", !task.collapsed) } } }) {
                    Icon(if (task.collapsed) Icons.Outlined.ExpandMore else Icons.Outlined.ExpandLess, if (task.collapsed) "Show subtasks" else "Hide subtasks", tint = extra.muted)
                }
            }
            if (!task.collapsed) ReorderableColumn(
                list = kids,
                onSettle = { from, to ->
                    if (from != to) {
                        val moved = kids[from]
                        val rest = kids.toMutableList().apply { removeAt(from) }
                        val order = orderBetween(rest.getOrNull(to - 1)?.sortOrder, rest.getOrNull(to)?.sortOrder)
                        ui.edit { actions.update(moved.id) { put("sortOrder", order) } }
                    }
                },
            ) { i, kid, dragging ->
                key(kid.id) {
                    ReorderableItem {
                        Subtree(
                            kid, s, today, depth = 0, first = i == 0, last = i == kids.lastIndex,
                            lifted = dragging,
                            dragModifier = Modifier.longPressDraggableHandle(),
                        )
                    }
                }
            }
            // The + sits where the subtasks' checkboxes are centered (36dp in), and the text starts where their titles do (56dp).
            if (task.parentId == null) Row(Modifier.fillMaxWidth().padding(start = 27.dp, end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Outlined.Add, null, Modifier.size(18.dp), tint = extra.accentText)
                Spacer(Modifier.width(11.dp))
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
            }

            val comments = s.comments(taskId)
            if (comments.isNotEmpty()) {
                Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 8.dp, top = 16.dp).heightIn(min = 40.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text("Comments", style = MaterialTheme.typography.titleMedium)
                    Spacer(Modifier.width(8.dp))
                    Text("${comments.size}", style = MaterialTheme.typography.bodyMedium, color = extra.muted)
                }
                for (c in comments) key(c.id) { CommentRow(c, s, today) }
            }
            Row(
                Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 16.dp).clip(RoundedCornerShape(28.dp)).background(MaterialTheme.colorScheme.surfaceContainer)
                    .padding(start = 20.dp, end = 4.dp).heightIn(min = 56.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(Modifier.weight(1f).padding(vertical = 14.dp)) {
                    if (newComment.isEmpty()) Text("Add a comment", style = MaterialTheme.typography.bodyLarge, color = extra.muted)
                    BasicTextField(
                        newComment, { newComment = it }, maxLines = 5,
                        textStyle = MaterialTheme.typography.bodyLarge.copy(color = MaterialTheme.colorScheme.onSurface),
                        cursorBrush = SolidColor(extra.accentText),
                        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
                IconButton({ picker.launch("*/*") }) { Icon(Icons.Outlined.AttachFile, "Attach a file", tint = extra.muted) }
                if (newComment.isNotBlank()) IconButton({
                    val text = newComment.trim()
                    newComment = ""
                    ui.edit { actions.addComment(taskId, text) }
                }) {
                    Icon(Icons.AutoMirrored.Outlined.Send, "Send comment", tint = extra.accentText)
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
        "assignee" -> AssigneeDialog(s, task.projectId, task.assigneeId, { dialog = "" }) { who ->
            ui.edit { actions.update(taskId) { put("assigneeId", who) } }
        }
        "parent" -> {
            val below = remember(s, taskId) { s.descendantsOf(taskId).map { it.id }.toSet() + taskId }
            val candidates = remember(s, taskId) {
                // Subtasks go one level deep: only a top-level task can be a parent, and a task with subtasks of its
                // own (from before that rule) can only stay where it is.
                val hasSubtasks = s.children[taskId].orEmpty().isNotEmpty()
                s.tasksByProject[task.projectId].orEmpty()
                    .filter { it.completedAt == null && it.id !in below && (it.id == task.parentId || (it.parentId == null && !hasSubtasks)) }
                    .sortedBy { it.sortOrder }
            }
            AlertDialog(
                onDismissRequest = { dialog = "" },
                title = { Text("Parent task") },
                confirmButton = { TextButton({ dialog = "" }) { Text("Cancel") } },
                text = {
                    Column(Modifier.heightIn(max = 420.dp).verticalScroll(rememberScrollState())) {
                        ChoiceRow("None (top level)", task.parentId == null) { ui.edit { actions.update(taskId) { put("parentId", JsonNull) } }; dialog = "" }
                        for (c in candidates) {
                            ChoiceRow(zone.ave.todont.logic.plainText(c.title), task.parentId == c.id) {
                                ui.edit {
                                    val order = zone.ave.todont.logic.orderAfter(s.children[c.id].orEmpty().map { it.sortOrder })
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
