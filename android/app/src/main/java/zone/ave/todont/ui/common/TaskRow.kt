package zone.ave.todont.ui.common

import android.content.ClipData
import android.content.ClipboardManager
import android.os.Build
import androidx.compose.material.icons.outlined.Link
import androidx.compose.ui.platform.LocalContext
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.DriveFileMove
import androidx.compose.material.icons.outlined.CalendarToday
import androidx.compose.material.icons.outlined.ChatBubbleOutline
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.CheckBox
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.ChevronRight
import androidx.compose.material.icons.outlined.CopyAll
import androidx.compose.material.icons.outlined.Flag
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material.icons.outlined.PlaylistAdd
import androidx.compose.material.icons.outlined.Repeat
import androidx.compose.material.icons.outlined.SubdirectoryArrowRight
import androidx.compose.material.icons.outlined.AccountTree
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.onLongClick
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import zone.ave.todont.data.Snapshot
import zone.ave.todont.data.Task
import zone.ave.todont.logic.formatDue
import zone.ave.todont.ui.main.LocalUi
import zone.ave.todont.ui.main.PickMode
import zone.ave.todont.ui.main.Sheet
import zone.ave.todont.ui.theme.LocalMotion
import zone.ave.todont.ui.theme.extra
import zone.ave.todont.ui.theme.projectColor

/** Space between the screen's sides and a block of task rows. */
val ROW_MARGIN = 12.dp

/** The strip of page between two rows of a block. */
val ROW_GAP = 3.dp

/** Rounded fully at the block's outer corners, slightly where it meets the next row. */
fun blockShape(first: Boolean, last: Boolean) = RoundedCornerShape(
    topStart = if (first) 12.dp else 4.dp, topEnd = if (first) 12.dp else 4.dp,
    bottomStart = if (last) 12.dp else 4.dp, bottomEnd = if (last) 12.dp else 4.dp,
)

/** How far one level of subtasks is indented: a checkbox plus its gap, so a subtask's box starts under its parent's title. */
val LEVEL_INDENT = 30.dp

/**
 * The rounded-square checkbox, colored by priority. The box is drawn 10dp in
 * and 20dp wide inside a 40dp touch target, so the text beside it starts
 * exactly one [LEVEL_INDENT] after the box does.
 */
@Composable
fun TaskCheckbox(done: Boolean, priority: Int, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val color = if (done) extra.muted else extra.priority(priority)
    Box(
        modifier
            .size(40.dp)
            .clip(RoundedCornerShape(10.dp))
            .clickable(role = Role.Checkbox, onClickLabel = if (done) "Mark as not done" else "Complete", onClick = onClick),
        contentAlignment = Alignment.CenterStart,
    ) {
        Box(
            Modifier
                .padding(start = 10.dp)
                .size(20.dp)
                .clip(RoundedCornerShape(6.dp))
                .background(if (done) color else if (priority < 4) color.copy(alpha = 0.14f) else Color.Transparent)
                .border(2.dp, color, RoundedCornerShape(6.dp)),
            contentAlignment = Alignment.Center,
        ) {
            if (done) Icon(Icons.Outlined.Check, null, Modifier.size(14.dp), tint = MaterialTheme.colorScheme.background)
        }
    }
}

/**
 * A task title with inline markdown. Completing draws a line across it, left
 * to right, one text line after another: the app's one flourish.
 */
@Composable
fun StruckTitle(text: String, done: Boolean, style: TextStyle, modifier: Modifier = Modifier, maxLines: Int = Int.MAX_VALUE) {
    val progress by animateFloatAsState(if (done) 1f else 0f, if (LocalMotion.current) tween(if (done) 320 else 120) else snap(), label = "strike")
    var layout by remember { mutableStateOf<TextLayoutResult?>(null) }
    val color = if (done) extra.muted else MaterialTheme.colorScheme.onSurface
    val line = extra.muted
    Text(
        inlineMarkdown(text),
        style = style,
        color = color,
        maxLines = maxLines,
        overflow = TextOverflow.Ellipsis,
        onTextLayout = { layout = it },
        modifier = modifier.drawWithContent {
            drawContent()
            val l = layout ?: return@drawWithContent
            if (progress <= 0f) return@drawWithContent
            val widths = (0 until l.lineCount).map { l.getLineRight(it) - l.getLineLeft(it) }
            var remaining = widths.sum() * progress
            for (i in 0 until l.lineCount) {
                if (remaining <= 0f) break
                val w = minOf(widths[i], remaining)
                val y = (l.getLineTop(i) + l.getLineBottom(i)) / 2f + 1.dp.toPx()
                drawLine(line, Offset(l.getLineLeft(i), y), Offset(l.getLineLeft(i) + w, y), strokeWidth = 1.dp.toPx())
                remaining -= w
            }
        },
    )
}

@Composable
fun MetaItem(icon: ImageVector?, text: String, color: Color = extra.muted) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        if (icon != null) {
            Icon(icon, null, Modifier.size(14.dp), tint = color)
            Spacer(Modifier.width(4.dp))
        }
        Text(text, style = MaterialTheme.typography.bodySmall, color = color, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
fun dueColor(task: Task, today: String): Color = when {
    task.completedAt != null -> extra.muted
    task.dueDate != null && task.dueDate < today -> extra.danger
    task.dueDate == today -> extra.done
    else -> extra.muted
}

/** The line under a title: priority (where no checkbox shows it), due date, labels, subtask progress, comments, assignee, and where it lives. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun TaskMeta(task: Task, s: Snapshot, today: String, showProject: Boolean, modifier: Modifier = Modifier, showPriority: Boolean = false) {
    val kids = s.children[task.id].orEmpty()
    val comments = s.commentCounts[task.id] ?: 0
    val assignee = task.assigneeId?.let { s.user(it) }
    val project = if (showProject) s.project(task.projectId) else null
    val priority = task.priority.takeIf { showPriority && it < 4 }
    if (priority == null && task.dueDate == null && task.deadline == null && task.labels.isEmpty() && kids.isEmpty() && comments == 0 && assignee == null && project == null) return
    FlowRow(modifier, horizontalArrangement = Arrangement.spacedBy(12.dp), verticalArrangement = Arrangement.spacedBy(2.dp), itemVerticalAlignment = Alignment.CenterVertically) {
        if (priority != null) MetaItem(Icons.Outlined.Flag, "P$priority", extra.priority(priority))
        if (kids.isNotEmpty()) MetaItem(Icons.Outlined.AccountTree, "${kids.count { it.completedAt != null }}/${kids.size}")
        task.dueDate?.let {
            MetaItem(if (task.recurrence != null) Icons.Outlined.Repeat else Icons.Outlined.CalendarToday, formatDue(it, today, task.dueTime), dueColor(task, today))
        }
        task.deadline?.let { MetaItem(Icons.Outlined.Flag, formatDue(it, today), if (it < today && task.completedAt == null) extra.danger else extra.muted) }
        for (l in task.labels) {
            val color = s.labels.firstOrNull { it.name == l }?.let { projectColor(it.color) } ?: extra.muted
            MetaItem(null, "@$l", color)
        }
        if (comments > 0) MetaItem(Icons.Outlined.ChatBubbleOutline, "$comments")
        if (assignee != null) Avatar(assignee, size = 18.dp)
        if (project != null) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.size(7.dp).clip(CircleShape).background(projectColor(project.color)))
                Spacer(Modifier.width(4.dp))
                Text(
                    project.name + (task.sectionId?.let { id -> s.t.sections[id]?.name }?.let { " / $it" } ?: ""),
                    style = MaterialTheme.typography.bodySmall, color = extra.muted, maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

/** Everything that can be done to one task. Duplicate and its relatives sit at the top on purpose. */
@Composable
fun TaskMenu(task: Task, s: Snapshot, expanded: Boolean, onDismiss: () -> Unit) {
    val ui = LocalUi.current
    val ids = setOf(task.id)
    @Composable
    fun item(text: String, icon: ImageVector, danger: Boolean = false, onClick: () -> Unit) =
        MenuItem(text, icon, danger) { onDismiss(); onClick() }
    AppMenu(expanded, onDismiss) {
        item("Duplicate", Icons.Outlined.ContentCopy) { ui.duplicateInPlace(ids) }
        item("Duplicate to…", Icons.Outlined.CopyAll) { ui.sheet = Sheet.PickProject(ids, PickMode.Duplicate) }
        if (s.children[task.id].orEmpty().isNotEmpty()) {
            item("Copy subtasks to…", Icons.Outlined.PlaylistAdd) { ui.sheet = Sheet.PickProject(ids, PickMode.CopySubtasks) }
        }
        item("Move to…", Icons.AutoMirrored.Outlined.DriveFileMove) { ui.sheet = Sheet.PickProject(ids, PickMode.Move) }
        MenuDivider()
        // Subtasks go one level deep.
        if (task.parentId == null && s.project(task.projectId)?.archivedAt == null) item("Add subtask", Icons.Outlined.SubdirectoryArrowRight) { ui.sheet = Sheet.QuickAdd(task.projectId, task.sectionId, task.id) }
        item("Set date…", Icons.Outlined.CalendarToday) { ui.sheet = Sheet.Date(ids) }
        item("Set priority…", Icons.Outlined.Flag) { ui.sheet = Sheet.Priority(ids) }
        val context = LocalContext.current
        item("Copy link to task", Icons.Outlined.Link) {
            val url = "${ui.app.prefs.serverUrl?.trimEnd('/')}/project/${task.projectId}?task=${task.id}"
            context.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("Task", url))
            // From Android 13 the system says so itself.
            if (Build.VERSION.SDK_INT < 33) ui.say("Link copied")
        }
        item("Select", Icons.Outlined.CheckBox) { ui.toggleSelect(task.id) }
        MenuDivider()
        item("Delete", Icons.Outlined.Delete, danger = true) { ui.delete(ids) }
    }
}

/**
 * One task in a list. Rows that belong together (a section's tasks and their
 * subtasks) read as one block: each row has the container color, a 3dp gap
 * of page shows between rows, and only the block's outer corners are fully
 * rounded. `first` and `last` say where in its block the row is.
 *
 * Subtasks are indented inside the block so their checkbox starts under the
 * parent's title.
 * A task with subtasks has its collapse chevron at the right end; a task
 * without has none and keeps no room for one.
 *
 * Tap opens the task; long press starts multi-select, where the action bar
 * offers Duplicate to…, Move to… and the rest (or, where a list passes
 * `dragModifier`, picks the row up to move it, and selects it only if it is
 * let go without moving). In multi-select a tap toggles.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun TaskRow(
    task: Task,
    s: Snapshot,
    today: String,
    modifier: Modifier = Modifier,
    depth: Int = 0,
    showProject: Boolean = false,
    /** Non-null for a task with subtasks in a tree: whether they are folded away. */
    collapsed: Boolean? = null,
    dragModifier: Modifier? = null,
    /** Picked up to be dragged: raised and shadowed, to stand out over the list. */
    lifted: Boolean = false,
    first: Boolean = true,
    last: Boolean = true,
    /** Leave out the checkbox; the title starts where it would have. */
    hideCheck: Boolean = false,
) {
    val ui = LocalUi.current
    val selected = task.id in ui.selection
    val done = task.completedAt != null
    val press = if (ui.selecting) {
        Modifier.clickable { ui.toggleSelect(task.id) }
    } else if (dragModifier != null) {
        Modifier.clickable { ui.openTask = task.id }.then(dragModifier)
    } else {
        Modifier.combinedClickable(onClick = { ui.openTask = task.id }, onLongClick = { ui.toggleSelect(task.id) }, onLongClickLabel = "Select")
    }
    val indent = LEVEL_INDENT * depth
    val shape = blockShape(first, last)
    Row(
        modifier
            .fillMaxWidth()
            .padding(start = ROW_MARGIN, end = ROW_MARGIN, bottom = if (last) 0.dp else ROW_GAP)
            .then(if (lifted) Modifier.shadow(6.dp, shape) else Modifier)
            .clip(shape)
            .background(if (lifted) extra.raised else MaterialTheme.colorScheme.surfaceContainer)
            .background(if (selected) extra.accent.copy(alpha = 0.14f) else Color.Transparent)
            .then(press)
            // 4 + the checkbox's own 10 puts the box 14dp in from the row's edge.
            .padding(start = 4.dp + indent, end = 4.dp, top = 3.5.dp, bottom = 3.5.dp),
        verticalAlignment = Alignment.Top,
    ) {
        if (hideCheck) Spacer(Modifier.width(10.dp)) else TaskCheckbox(done, task.priority, { ui.toggleComplete(task) })
        // 8.5 above a 23sp line puts the first line's middle on the checkbox's.
        Column(Modifier.weight(1f).padding(top = 8.5.dp, bottom = 10.5.dp, end = if (collapsed == null) 10.dp else 0.dp)) {
            StruckTitle(task.title, done, MaterialTheme.typography.bodyLarge)
            if (task.description.isNotBlank()) {
                Text(
                    inlineMarkdown(task.description.lineSequence().first { it.isNotBlank() }, clickableLinks = false),
                    style = MaterialTheme.typography.bodyMedium, color = extra.muted, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.padding(top = 1.dp),
                )
            }
            TaskMeta(task, s, today, showProject, Modifier.padding(top = 3.dp), showPriority = hideCheck)
        }
        if (collapsed != null) {
            Box(
                Modifier.size(40.dp).clip(CircleShape).clickable(onClickLabel = if (collapsed) "Show subtasks" else "Hide subtasks") {
                    ui.edit { ui.app.actions.update(task.id) { put("collapsed", kotlinx.serialization.json.JsonPrimitive(!collapsed)) } }
                },
                contentAlignment = Alignment.Center,
            ) {
                Icon(if (collapsed) Icons.Outlined.ChevronRight else Icons.Outlined.ExpandMore, null, Modifier.size(20.dp), tint = extra.muted)
            }
        }
    }
}

/** Offers "Select" to TalkBack and other accessibility services, for rows where a hold also starts a drag. */
fun Modifier.selectAction(select: () -> Unit): Modifier = semantics { onLongClick("Select") { select(); true } }

@Composable
fun GroupHeader(title: String, modifier: Modifier = Modifier, count: Int? = null, inset: Dp = 16.dp, action: (@Composable () -> Unit)? = null) {
    Column(modifier.fillMaxWidth().padding(top = 14.dp)) {
        Row(
            // Every header is as tall as one that carries a button, so groups are evenly spaced.
            Modifier.fillMaxWidth().padding(start = inset, end = 6.dp).heightIn(min = 40.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(title, style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.onSurface)
            if (count != null) {
                Spacer(Modifier.width(8.dp))
                Text("$count", style = MaterialTheme.typography.bodyMedium, color = extra.muted)
            }
            Spacer(Modifier.weight(1f))
            action?.invoke()
        }
        // A little room below the rule, so the first row of the block below does not touch it.
        HorizontalDivider(Modifier.padding(start = inset, end = inset, bottom = 4.dp), color = MaterialTheme.colorScheme.outline)
    }
}

/** A header over a block of task rows: its text and rule line up with the block's edge. */
@Composable
fun TaskGroupHeader(title: String, modifier: Modifier = Modifier, count: Int? = null, action: (@Composable () -> Unit)? = null) =
    GroupHeader(title, modifier.padding(bottom = 6.dp), count, ROW_MARGIN, action)
