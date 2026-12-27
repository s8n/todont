package zone.ave.todont.ui.task

import zone.ave.todont.sync.ActivityEntry
import zone.ave.todont.ui.project.describeActivity
import kotlinx.coroutines.CancellationException
import zone.ave.todont.logic.formatMoment
import zone.ave.todont.ui.common.MarkdownText
import zone.ave.todont.data.recurrenceJson
import zone.ave.todont.logic.NamedRef
import zone.ave.todont.logic.QuickAddContext
import zone.ave.todont.logic.parseQuickAdd
import zone.ave.todont.logic.pastedLines
import zone.ave.todont.ui.quickadd.Highlighter
import kotlinx.serialization.json.buildJsonObject
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.gestures.detectDragGesturesAfterLongPress
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.runtime.State
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerId
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInParent
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.unit.toSize
import androidx.compose.ui.zIndex
import zone.ave.todont.ui.common.EdgeScroll
import zone.ave.todont.ui.common.ROW_MARGIN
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
import zone.ave.todont.logic.placeOrders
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
            else MarkdownText(value, style.copy(color = MaterialTheme.colorScheme.onSurface))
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
internal fun CommentRow(c: Comment, s: Snapshot, today: String) {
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
        if (c.content.isNotBlank()) MarkdownText(c.content, MaterialTheme.typography.bodyMedium, Modifier.padding(start = 32.dp, top = 2.dp))
        c.attachment?.let { a -> AttachmentView(a, Modifier.padding(start = 32.dp, top = 4.dp)) { openAttachment(ui, context, a) } }
    }
}

/** Where a comment is written. `key` is what it is about: another task's box starts empty. */
@Composable
internal fun CommentBox(key: String, onSend: suspend (text: String, file: Attachment?) -> Unit) {
    val ui = LocalUi.current
    val context = LocalContext.current
    var text by remember(key) { mutableStateOf("") }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri != null) ui.online {
            val (name, mime, bytes) = readUpload(context, uri) ?: return@online
            if (bytes.size > 25 * 1024 * 1024) { ui.say("Files can be at most 25 MB"); return@online }
            onSend(text.trim(), ui.app.api.upload(name, mime, bytes))
            text = ""
        }
    }
    Row(
        Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 16.dp).clip(RoundedCornerShape(28.dp)).background(MaterialTheme.colorScheme.surfaceContainer)
            .padding(start = 20.dp, end = 4.dp).heightIn(min = 56.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.weight(1f).padding(vertical = 14.dp)) {
            if (text.isEmpty()) Text("Add a comment", style = MaterialTheme.typography.bodyLarge, color = extra.muted)
            BasicTextField(
                text, { text = it }, maxLines = 5,
                textStyle = MaterialTheme.typography.bodyLarge.copy(color = MaterialTheme.colorScheme.onSurface),
                cursorBrush = SolidColor(extra.accentText),
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                modifier = Modifier.fillMaxWidth(),
            )
        }
        IconButton({ picker.launch("*/*") }) { Icon(Icons.Outlined.AttachFile, "Attach a file", tint = extra.muted) }
        if (text.isNotBlank()) IconButton({
            val written = text.trim()
            text = ""
            ui.edit { onSend(written, null) }
        }) {
            Icon(Icons.AutoMirrored.Outlined.Send, "Send comment", tint = extra.accentText)
        }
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

/** A subtask being held: `grab` is how far below the row's top the finger took it. */
private class HeldRow(val id: String, val pointer: PointerId, start: Offset, val grab: Float) {
    /** In root coordinates, which stay put while the sheet scrolls. */
    var finger by mutableStateOf(start)
    val start = start
    var travelled by mutableStateOf(false)
}

/**
 * A task's subtasks; hold one and drag it to reorder. As in the project's
 * list the others stay where they are and a line shows where it lands. The
 * sheet scrolls while it is held near the top or bottom of `view`.
 * `onMove` gets the subtask and its new index among the others.
 */
@Composable
private fun SubtaskList(kids: List<Task>, s: Snapshot, today: String, scroll: ScrollState, view: State<Rect>, onMove: (id: String, at: Int) -> Unit) {
    val density = LocalDensity.current
    val haptics = LocalHapticFeedback.current
    var origin by remember { mutableStateOf(Offset.Zero) }
    // Each row's top and bottom in this list.
    val rows = remember { mutableStateMapOf<String, ClosedFloatingPointRange<Float>>() }
    var held by remember { mutableStateOf<HeldRow?>(null) }
    val down = remember { mutableMapOf<PointerId, Offset>() }
    val h = held
    val others = kids.filter { it.id != h?.id }
    val from = kids.indexOfFirst { it.id == h?.id }
    // The gap the finger is closest to, as an index among the others; null where it would stay put.
    val at = if (h == null || !h.travelled || from < 0) null else {
        val y = h.finger.y - origin.y
        others.count { k -> rows[k.id]?.let { (it.start + it.endInclusive) / 2 < y } == true }.takeIf { it != from }
    }
    LaunchedEffect(at) { if (at != null) haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove) }
    val latestAt by rememberUpdatedState(at)
    val latestMove by rememberUpdatedState(onMove)

    LaunchedEffect(h?.travelled == true) {
        if (held?.travelled != true) return@LaunchedEffect
        val edges = EdgeScroll(density)
        while (true) {
            val now = withFrameNanos { it }
            val y = (held ?: break).finger.y - view.value.top
            val by = edges.step(now, y, y, view.value.height)
            if (by != 0f) scroll.scrollBy(by)
        }
    }

    Box(
        Modifier.onGloballyPositioned { origin = it.positionInRoot() }
            // Follows the finger that holds a row before the sheet can take its movement for scrolling or closing.
            .pointerInput(Unit) {
                val slop = 8.dp.toPx()
                awaitPointerEventScope {
                    while (true) {
                        val e = awaitPointerEvent(PointerEventPass.Initial)
                        for (c in e.changes) if (c.pressed) down[c.id] = c.position + origin else down.remove(c.id)
                        val d = held ?: continue
                        val c = e.changes.firstOrNull { it.id == d.pointer }
                        if (c == null) { held = null; continue }
                        if (!c.pressed) {
                            val to = latestAt
                            held = null
                            // Already consumed, the release is the system taking the touch away: nothing was dropped.
                            if (d.travelled && !c.isConsumed && to != null) latestMove(d.id, to)
                            if (d.travelled) c.consume()
                            continue
                        }
                        d.finger = c.position + origin
                        if (!d.travelled && (d.finger - d.start).getDistance() > slop) d.travelled = true
                        if (d.travelled) e.changes.forEach { it.consume() }
                    }
                }
            },
    ) {
        Column {
            kids.forEachIndexed { i, kid ->
                key(kid.id) {
                    val mine = h?.id == kid.id
                    DisposableEffect(kid.id) { onDispose { rows.remove(kid.id) } }
                    Box(
                        Modifier.zIndex(if (mine) 1f else 0f)
                            .onGloballyPositioned { val y = it.positionInParent().y; rows[kid.id] = y..(y + it.size.height) }
                            .graphicsLayer {
                                val row = rows[kid.id]
                                if (mine && h != null && h.travelled && row != null) translationY = h.finger.y - origin.y - h.grab - row.start
                            },
                    ) {
                        Subtree(
                            kid, s, today, depth = 0, first = i == 0, last = i == kids.lastIndex,
                            lifted = mine,
                            dragModifier = Modifier.pointerInput(kid.id) {
                                detectDragGesturesAfterLongPress(
                                    onDragStart = {
                                        // The finger on this row, should another one rest on the screen.
                                        val row = rows[kid.id]
                                        val p = down.entries.firstOrNull { (_, p) -> row != null && p.y - origin.y in row }
                                        if (held == null && row != null && p != null) {
                                            haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                                            held = HeldRow(kid.id, p.key, p.value, p.value.y - origin.y - row.start)
                                        }
                                    },
                                    onDrag = { change, _ -> change.consume() },
                                )
                            },
                        )
                    }
                }
            }
        }
        if (at != null) {
            val y = rows[others.getOrNull(at)?.id]?.start ?: rows[others.lastOrNull()?.id]?.endInclusive
            val accent = extra.accent
            if (y != null) Box(
                Modifier.matchParentSize().zIndex(2f).drawBehind {
                    val dot = 4.dp.toPx()
                    val left = ROW_MARGIN.toPx() + 14.dp.toPx()
                    drawCircle(accent, dot, Offset(left + dot, y))
                    drawLine(accent, Offset(left + dot, y), Offset(size.width - ROW_MARGIN.toPx(), y), strokeWidth = 2.5.dp.toPx(), cap = StrokeCap.Round)
                },
            )
        }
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
    // The page color behind, so the grouped cards stand out from it as they do in Browse.
    ModalBottomSheet({ ui.openTask = null }, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), containerColor = MaterialTheme.colorScheme.background) {
        val scroll = rememberScrollState()
        // The part of the sheet that shows, in root coordinates.
        val view = remember { mutableStateOf(Rect.Zero) }
        Column(
            Modifier.fillMaxWidth().onGloballyPositioned { view.value = Rect(it.positionInRoot(), it.size.toSize()) }
                .verticalScroll(scroll).navigationBarsPadding().imePadding().padding(bottom = 24.dp),
        ) {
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
            if (!task.collapsed) SubtaskList(kids, s, today, scroll, view) { id, at ->
                val others = kids.filter { it.id != id }.map { it.id to it.sortOrder }
                ui.edit { actions.place(id, placeOrders(others, id, at)) }
            }
            // The + sits where the subtasks' checkboxes are centered (36dp in), and the text starts where their titles do (56dp).
            if (task.parentId == null && project?.archivedAt == null) Row(Modifier.fillMaxWidth().padding(start = 27.dp, end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Outlined.Add, null, Modifier.size(18.dp), tint = extra.accentText)
                Spacer(Modifier.width(11.dp))
                // Read like Quick Add, except for a project or section: a subtask stays with its parent.
                val subtaskContext = remember(s, today) { QuickAddContext(today = today, users = s.t.users.values.map { NamedRef(it.id, it.name) }) }
                val parsed = remember(newSubtask, subtaskContext) { parseQuickAdd(newSubtask, subtaskContext) }
                fun add(lines: List<String>) {
                    val all = lines.map { parseQuickAdd(it, subtaskContext) }.filter { it.title.isNotBlank() }
                    ui.edit {
                        for (p in all) actions.addTask(
                            p.title, task.projectId, task.sectionId, taskId,
                            buildJsonObject {
                                p.priority?.let { put("priority", it) }
                                if (p.labels.isNotEmpty()) put("labels", labelsJson(p.labels))
                                if (p.dueDate != null) { put("dueDate", p.dueDate); put("dueTime", p.dueTime); put("recurrence", recurrenceJson(p.recurrence)) }
                                p.deadline?.let { put("deadline", it) }
                                p.durationMin?.let { put("durationMin", it) }
                                p.assigneeId?.takeIf { id -> s.membersOf(task.projectId).any { it.userId == id } }?.let { put("assigneeId", it) }
                            },
                            p.reminders.map { it.at to it.minutesBefore },
                        )
                    }
                }
                fun add() {
                    if (parsed.title.isBlank()) return
                    add(listOf(newSubtask))
                    newSubtask = ""
                }
                Box(Modifier.weight(1f).padding(vertical = 12.dp)) {
                    if (newSubtask.isEmpty()) Text("Add subtask", style = MaterialTheme.typography.bodyMedium, color = extra.muted)
                    BasicTextField(
                        newSubtask,
                        {
                            // Pasting several lines adds one subtask per line.
                            val lines = if (it.contains('\n')) pastedLines(newSubtask, it) else null
                            when {
                                lines == null -> newSubtask = it
                                lines.isEmpty() -> add()
                                lines.size == 1 -> newSubtask = it.replace(Regex("\\s*\\n\\s*"), " ").trim()
                                else -> add(lines)
                            }
                        },
                        singleLine = true,
                        visualTransformation = extra.let { colors -> remember(parsed.spans, colors) { Highlighter(parsed.spans.toList(), colors) } },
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
            CommentBox(taskId) { text, file -> actions.addComment(taskId, text, file) }
            TaskHistory(taskId, s)
            if (task.createdAt > 0) Text(
                "Added ${formatMoment(task.createdAt)}", Modifier.padding(start = 20.dp, end = 20.dp, top = 4.dp),
                style = MaterialTheme.typography.bodySmall, color = extra.muted,
            )
        }
    }

    when (dialog) {
        "labels" -> LabelsDialog(s.labelNames, task.labels, { dialog = "" }) { ui.edit { actions.setLabels(taskId, it) } }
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

/** What happened to the task, folded away until asked for. The log is only on the server. */
@Composable
private fun TaskHistory(taskId: String, s: Snapshot) {
    val ui = LocalUi.current
    var open by remember(taskId) { mutableStateOf(false) }
    var entries by remember(taskId) { mutableStateOf<List<ActivityEntry>?>(null) }
    LaunchedEffect(taskId, open) {
        if (open) entries = try {
            ui.app.api.activity(null, taskId = taskId).first
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            emptyList()
        }
    }
    Row(
        Modifier.padding(start = 12.dp, top = 12.dp).clip(MaterialTheme.shapes.small).clickable { open = !open }.heightIn(min = 40.dp).padding(horizontal = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text("History", style = MaterialTheme.typography.bodyMedium, color = extra.muted)
        Icon(if (open) Icons.Outlined.ExpandLess else Icons.Outlined.ExpandMore, if (open) "Hide" else "Show", Modifier.padding(start = 4.dp).size(18.dp), tint = extra.muted)
    }
    if (open) Column(Modifier.fillMaxWidth().padding(start = 20.dp, end = 20.dp, bottom = 8.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        val list = entries
        if (list.isNullOrEmpty()) Text(
            if (list == null) "Loading…" else "Nothing recorded, or the server can't be reached.",
            style = MaterialTheme.typography.bodySmall, color = extra.muted,
        )
        for (e in list.orEmpty()) Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            val (who, did) = describeActivity(e, s)
            Text("$who $did", style = MaterialTheme.typography.bodySmall)
            Text(formatMoment(e.at), style = MaterialTheme.typography.bodySmall, color = extra.muted)
        }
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
