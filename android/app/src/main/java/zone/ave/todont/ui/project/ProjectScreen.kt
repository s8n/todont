package zone.ave.todont.ui.project

import zone.ave.todont.ui.common.itemMotion
import zone.ave.todont.ui.theme.LocalMotion
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.gestures.snapping.SnapPosition
import androidx.compose.foundation.gestures.snapping.rememberSnapFlingBehavior
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ViewList
import androidx.compose.material.icons.automirrored.outlined.Logout
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Archive
import androidx.compose.material.icons.outlined.CalendarMonth
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.ChevronLeft
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.History
import androidx.compose.material.icons.outlined.NotificationsNone
import androidx.compose.material.icons.outlined.Star
import androidx.compose.material.icons.outlined.StarBorder
import androidx.compose.material.icons.outlined.Group
import androidx.compose.material.icons.outlined.PersonAdd
import androidx.compose.material.icons.outlined.ViewKanban
import androidx.compose.material.icons.outlined.ChevronRight
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.withFrameNanos
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import kotlin.math.roundToInt
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import zone.ave.todont.data.Project
import zone.ave.todont.data.Section
import zone.ave.todont.data.Snapshot
import zone.ave.todont.data.Task
import zone.ave.todont.logic.addDays
import zone.ave.todont.logic.addMonths
import zone.ave.todont.logic.InsertRow
import zone.ave.todont.logic.InsertRowKind
import zone.ave.todont.logic.InsertTarget
import zone.ave.todont.logic.bySortOrder
import zone.ave.todont.logic.insertOrder
import zone.ave.todont.logic.insertTarget
import zone.ave.todont.logic.parts
import zone.ave.todont.logic.startOfWeek
import zone.ave.todont.logic.weekday
import zone.ave.todont.notify.ReminderMode
import zone.ave.todont.logic.orderBetween
import zone.ave.todont.ui.common.AddTaskRow
import zone.ave.todont.ui.common.AppMenu
import zone.ave.todont.ui.common.ConfirmDialog
import zone.ave.todont.ui.common.LEVEL_INDENT
import zone.ave.todont.ui.common.EmptyState
import zone.ave.todont.ui.common.GroupHeader
import zone.ave.todont.ui.common.MenuDivider
import zone.ave.todont.ui.common.MenuItem
import zone.ave.todont.ui.common.SheetTitle
import zone.ave.todont.ui.common.SwitchRow
import zone.ave.todont.ui.common.StruckTitle
import zone.ave.todont.ui.common.TaskCheckbox
import zone.ave.todont.ui.common.TaskMeta
import zone.ave.todont.ui.common.TaskRow
import zone.ave.todont.ui.common.inlineMarkdown
import zone.ave.todont.ui.main.LocalUi
import zone.ave.todont.ui.main.Sheet
import zone.ave.todont.ui.main.Ui
import zone.ave.todont.ui.theme.extra
import zone.ave.todont.ui.views.dayTitle
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.put
import sh.calvin.reorderable.ReorderableItem
import sh.calvin.reorderable.rememberReorderableLazyListState

/** One line of the project list. */
private sealed interface Line {
    val key: String

    data class Head(val section: Section, val count: Int) : Line {
        override val key get() = "s:" + section.id
    }
    data class Item(val task: Task, val depth: Int, val collapsed: Boolean?) : Line {
        override val key get() = task.id
    }
    data class Add(val sectionId: String?) : Line {
        override val key get() = "add:" + (sectionId ?: "")
    }
}

private fun visible(t: Task, showCompleted: Boolean, lingering: Set<String>) =
    t.completedAt == null || showCompleted || t.id in lingering

/** Flatten a project into lines: loose tasks first, then each section, subtasks under their parents, done tasks last. */
private fun buildLines(s: Snapshot, projectId: String, showCompleted: Boolean, lingering: Set<String>): List<Line> {
    val out = ArrayList<Line>()
    val all = s.tasksByProject[projectId].orEmpty()
    val top = all.filter { it.parentId == null }.groupBy { it.sectionId }

    fun addTree(t: Task, depth: Int) {
        val kids = s.children[t.id].orEmpty().filter { visible(it, showCompleted, lingering) }
        out.add(Line.Item(t, depth, if (kids.isEmpty()) null else t.collapsed))
        if (!t.collapsed) {
            // Open subtasks keep their order; finished ones sink to the end.
            for (k in kids.filter { it.completedAt == null || it.id in lingering }) addTree(k, depth + 1)
            for (k in kids.filter { it.completedAt != null && it.id !in lingering }) addTree(k, depth + 1)
        }
    }
    fun addGroup(sectionId: String?) {
        val list = top[sectionId].orEmpty().filter { visible(it, showCompleted, lingering) }.sortedWith(bySortOrder)
        for (t in list.filter { it.completedAt == null || it.id in lingering }) addTree(t, 0)
        for (t in list.filter { it.completedAt != null && it.id !in lingering }) addTree(t, 0)
    }

    addGroup(null)
    for (sec in s.sections(projectId)) {
        out.add(Line.Head(sec, all.count { it.sectionId == sec.id && it.completedAt == null }))
        if (!sec.collapsed) {
            addGroup(sec.id)
            out.add(Line.Add(sec.id))
        }
    }
    return out
}

@Composable
fun ProjectScreen(projectId: String, s: Snapshot, today: String) {
    val project = s.project(projectId) ?: return
    val ui = LocalUi.current
    val showCompleted = project.showCompleted
    if (project.view == "board") {
        BoardView(project, s, today, showCompleted)
        return
    }
    if (project.view == "calendar") {
        CalendarView(project, s, today, showCompleted)
        return
    }
    val lingering = ui.lingering.keys.toSet()
    val built = remember(s, projectId, showCompleted, lingering) { buildLines(s, projectId, showCompleted, lingering) }
    // While a row is being dragged the list on screen runs ahead of the data.
    var lines by remember(built) { mutableStateOf(built) }
    var dragStart by remember { mutableStateOf(-1) }
    val haptics = LocalHapticFeedback.current
    val listState = rememberLazyListState()
    val reorder = rememberReorderableLazyListState(listState) { from, to ->
        lines = lines.toMutableList().apply { add(to.index, removeAt(from.index)) }
    }

    if (built.isEmpty()) {
        EmptyState(if (project.isInbox) "Nothing in your inbox." else "No tasks here yet.", "Tap + to add one.")
        return
    }

    // The add button dragged into the list: a guide shows where the new task (or section) would go.
    val density = LocalDensity.current
    var origin by remember { mutableStateOf(Offset.Zero) }
    var extent by remember { mutableStateOf(IntSize.Zero) }
    val tracker = remember { DepthTracker() }
    val hold = remember { BoundaryHold() }
    val drag = ui.fabDrag
    val guide: InsertGuide? = if (drag == null || ui.fabOverCancel) null.also { hold.current = -1 } else with(density) {
        // The guide follows the finger itself; the button is drawn under it.
        val x = drag.x - origin.x
        val y = drag.y - origin.y
        val items = listState.layoutInfo.visibleItemsInfo
        if (items.isEmpty() || x < 0 || x > extent.width || y < 0 || y > extent.height) null
        else {
            // Hysteresis: the guide leaves its gap only once the finger is well past the middle of the
            // neighboring row, so it doesn't flick between two gaps while the finger hovers near one.
            val margin = 14.dp.toPx()
            var boundary = items.last().index + 1
            var at = items.last().offset + items.last().size
            for (item in items) {
                val mid = item.offset + item.size / 2f
                val threshold = if (hold.current >= 0 && item.index < hold.current) mid - margin else if (hold.current >= 0) mid + margin else mid
                if (y < threshold) { boundary = item.index; at = item.offset; break }
            }
            hold.current = boundary
            val pastEnd = boundary >= lines.size && y > at + 36.dp.toPx()
            // About 21dp of sideways travel per level: enough not to trigger by accident, short enough for a thumb.
            val step = LEVEL_INDENT.toPx() * 0.7f
            val shift = tracker.shift(boundary, x, step)
            val target = insertTarget(lines.map { it.toInsertRow() }, boundary, shift, pastEnd)
            if (target is InsertTarget.Task) (lines.getOrNull(boundary - 1) as? Line.Item)?.let { tracker.settle(target.depth - it.depth, x, step) }
            InsertGuide(target, if (pastEnd) at + 14.dp.toPx() else at.toFloat())
        }
    }
    val kind = when (val t = guide?.target) { null -> ""; is InsertTarget.Section -> "section"; is InsertTarget.Task -> if (t.asSubtask) "subtask" else "task" }
    LaunchedEffect(kind) { if (kind.isNotEmpty()) haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove) }
    val latestGuide by rememberUpdatedState(guide)
    val latest by rememberUpdatedState(s)
    DisposableEffect(projectId) {
        ui.fabDropHandler = {
            val s = latest
            when (val t = latestGuide?.target) {
                null -> {}
                is InsertTarget.Task -> {
                    val siblings = if (t.parentId != null) s.children[t.parentId].orEmpty() else s.topLevel(projectId, t.sectionId)
                    val order = insertOrder(siblings.firstOrNull { it.id == t.afterId }?.sortOrder, siblings.map { it.sortOrder })
                    ui.sheet = Sheet.QuickAdd(projectId, t.sectionId, t.parentId, sortOrder = order)
                }
                is InsertTarget.Section -> {
                    val sections = s.sections(projectId)
                    val after = sections.firstOrNull { it.id == t.afterId }?.sortOrder
                    // With no section to go after, the new one simply comes last.
                    ui.sheet = Sheet.EditSection(projectId, null, sortOrder = after?.let { insertOrder(it, sections.map { sec -> sec.sortOrder }) })
                }
            }
        }
        onDispose { ui.fabDropHandler = null }
    }
    // Near the top or bottom edge the list scrolls under the finger.
    LaunchedEffect(drag != null) {
        if (drag == null) return@LaunchedEffect
        val edge = with(density) { 88.dp.toPx() }
        val fastest = with(density) { 12.dp.toPx() }
        while (true) {
            withFrameNanos { }
            val y = (ui.fabDrag ?: break).y - origin.y
            if (y in 0f..edge) listState.scrollBy(-fastest * (1 - y / edge))
            else if (y in (extent.height - edge)..extent.height.toFloat()) listState.scrollBy(fastest * (1 - (extent.height - y) / edge))
        }
    }

    Box(Modifier.fillMaxSize().onGloballyPositioned { origin = it.positionInRoot(); extent = it.size }) {
    LazyColumn(Modifier.fillMaxSize(), state = listState, contentPadding = PaddingValues(bottom = 96.dp)) {
        items(lines, key = { it.key }) { line ->
            ReorderableItem(reorder, key = line.key, enabled = line is Line.Item, animateItemModifier = itemMotion()) { dragging ->
                when (line) {
                    is Line.Head -> SectionHeader(line.section, line.count)
                    is Line.Add -> AddTaskRow { ui.sheet = Sheet.QuickAdd(projectId, line.sectionId) }
                    is Line.Item -> TaskRow(
                        line.task, s, today,
                        modifier = Modifier
                            .then(if (dragging) Modifier.shadow(6.dp, RoundedCornerShape(10.dp)) else Modifier),
                        surface = if (dragging) extra.raised else androidx.compose.ui.graphics.Color.Transparent,
                        depth = line.depth,
                        collapsed = line.collapsed,
                        dragModifier = Modifier.longPressDraggableHandle(
                            enabled = !ui.selecting,
                            onDragStarted = {
                                haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                                dragStart = lines.indexOfFirst { it.key == line.key }
                            },
                            onDragStopped = {
                                val at = lines.indexOfFirst { it.key == line.key }
                                // Put down where it was picked up: that was a long press, which selects.
                                if (at == dragStart) ui.toggleSelect(line.task.id) else dropped(ui, lines, at)
                                dragStart = -1
                            },
                        ),
                    )
                }
            }
        }
    }
    if (guide != null) InsertGuideLine(guide)
    }
}

private class InsertGuide(val target: InsertTarget, val y: Float)

/** The gap the guide is in, remembered between frames for hysteresis; -1 while not dragging. */
private class BoundaryHold { var current = -1 }

/**
 * Turns sideways movement into levels. The count starts over at each new
 * place in the list, and never runs past what that place allows, so a small
 * move back the other way always takes effect at once.
 */
private class DepthTracker {
    private var boundary = -1
    private var anchor = 0f

    fun shift(at: Int, x: Float, step: Float): Int {
        if (at != boundary) { boundary = at; anchor = x }
        return ((x - anchor) / step).toInt()
    }

    /** `shift` is what the position allowed; anything the finger moved beyond it is forgotten. */
    fun settle(shift: Int, x: Float, step: Float) {
        if (((x - anchor) / step).toInt() != shift) anchor = x - shift * step
    }
}

private fun Line.toInsertRow(): InsertRow = when (this) {
    is Line.Head -> InsertRow(InsertRowKind.Section, section.id, collapsed = section.collapsed)
    is Line.Item -> InsertRow(InsertRowKind.Task, task.id, depth, task.sectionId)
    is Line.Add -> InsertRow(InsertRowKind.AddTask, sectionId = sectionId)
}

/**
 * The line that shows where the dragged add button would put something: thin
 * and indented to its depth for a task, thick, full-width and labelled for a
 * new section.
 */
@Composable
private fun InsertGuideLine(guide: InsertGuide) {
    val accent = extra.accent
    // The line glides to its new place instead of jumping, which also makes each change easy to follow.
    val motion = LocalMotion.current
    val spec = if (motion) spring<Float>(dampingRatio = 0.85f, stiffness = 900f) else snap()
    val y by animateFloatAsState(guide.y, spec, label = "guide y")
    val depth by animateFloatAsState(((guide.target as? InsertTarget.Task)?.depth ?: 0).toFloat(), spec, label = "guide depth")
    when (guide.target) {
        is InsertTarget.Task -> Box(
            Modifier.fillMaxSize().drawBehind {
                // Starts where a checkbox of that depth starts: for a subtask, under the title of the row above.
                val x = 16.dp.toPx() + LEVEL_INDENT.toPx() * depth
                drawCircle(accent, 4.dp.toPx(), Offset(x + 4.dp.toPx(), y))
                drawLine(accent, Offset(x + 4.dp.toPx(), y), Offset(size.width - 16.dp.toPx(), y), strokeWidth = 2.5.dp.toPx(), cap = StrokeCap.Round)
            },
        )
        is InsertTarget.Section -> Box(
            Modifier.fillMaxSize().drawBehind {
                drawLine(accent, Offset(16.dp.toPx(), y), Offset(size.width - 16.dp.toPx(), y), strokeWidth = 5.dp.toPx(), cap = StrokeCap.Round)
            },
        ) {
            Text(
                "Add section", style = MaterialTheme.typography.labelLarge, color = extra.onAccent,
                modifier = Modifier.align(Alignment.TopCenter)
                    .offset { IntOffset(0, (y - 14.dp.toPx()).roundToInt()) }
                    .height(28.dp).clip(RoundedCornerShape(14.dp)).background(accent).padding(horizontal = 12.dp).wrapContentHeight(),
            )
        }
    }
}

/**
 * Work out what a drop means. A top-level task takes the section it was
 * dropped into and a position between its new neighbors; a subtask stays
 * with its parent and only changes position among its siblings.
 */
private fun dropped(ui: Ui, lines: List<Line>, at: Int) {
    val task = (lines.getOrNull(at) as? Line.Item)?.task ?: return
    if (task.parentId == null) {
        var sectionId: String? = null
        var before: Double? = null
        for (i in at - 1 downTo 0) {
            val l = lines[i]
            if (l is Line.Head) { sectionId = l.section.id; break }
            if (l is Line.Item && l.depth == 0 && before == null) before = l.task.sortOrder
        }
        var after: Double? = null
        for (i in at + 1 until lines.size) {
            val l = lines[i]
            if (l is Line.Head) break
            if (l is Line.Item && l.depth == 0) { after = l.task.sortOrder; break }
        }
        val order = orderBetween(before, after)
        ui.act("Task moved") {
            ui.app.actions.update(task.id) {
                if (task.sectionId != sectionId) put("sectionId", sectionId)
                put("sortOrder", order)
            }
        }
    } else {
        val siblings = lines.withIndex().filter { (it.value as? Line.Item)?.task?.parentId == task.parentId && it.index != at }
        val before = siblings.lastOrNull { it.index < at }?.let { (it.value as Line.Item).task.sortOrder }
        val after = siblings.firstOrNull { it.index > at }?.let { (it.value as Line.Item).task.sortOrder }
        if (before == null && after == null) return
        ui.act("Subtask moved") { ui.app.actions.update(task.id) { put("sortOrder", orderBetween(before, after)) } }
    }
}

@Composable
private fun SectionMenu(section: Section, expanded: Boolean, onDismiss: () -> Unit) {
    val ui = LocalUi.current
    var confirm by remember { mutableStateOf(false) }
    AppMenu(expanded, onDismiss) {
        MenuItem("Add task", Icons.Outlined.Add) { onDismiss(); ui.sheet = Sheet.QuickAdd(section.projectId, section.id) }
        MenuItem("Rename", Icons.Outlined.Edit) { onDismiss(); ui.sheet = Sheet.EditSection(section.projectId, section.id) }
        MenuItem("Delete", Icons.Outlined.Delete, danger = true) { onDismiss(); confirm = true }
    }
    if (confirm) {
        ConfirmDialog("Delete \"${section.name}\"?", "Its tasks are deleted with it.", "Delete", { confirm = false }) {
            ui.edit { ui.app.actions.deleteSection(section.id) }
        }
    }
}

/** Name and open-task count on the left; collapse chevron and overflow menu on the right. */
@Composable
private fun SectionHeader(section: Section, count: Int) {
    val ui = LocalUi.current
    var menu by remember { mutableStateOf(false) }
    val toggle = { ui.edit { ui.app.actions.updateSection(section.id) { put("collapsed", !section.collapsed) } } }
    Column(Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.background).padding(top = 16.dp)) {
    Row(
        Modifier.fillMaxWidth()
            .clickable(onClickLabel = if (section.collapsed) "Expand section" else "Collapse section", onClick = toggle)
            .padding(start = 16.dp, end = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        // Name and count take what is left of the row, so the buttons sit at its right end.
        Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically) {
            Text(section.name, style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
            Spacer(Modifier.width(8.dp))
            Text("$count", style = MaterialTheme.typography.bodyMedium, color = extra.muted)
        }
        IconButton(toggle, Modifier.size(40.dp)) {
            Icon(if (section.collapsed) Icons.Outlined.ChevronRight else Icons.Outlined.ExpandMore, null, Modifier.size(20.dp), tint = extra.muted)
        }
        Box {
            IconButton({ menu = true }, Modifier.size(40.dp)) { Icon(Icons.Outlined.MoreVert, "Section actions", Modifier.size(18.dp), tint = extra.muted) }
            SectionMenu(section, menu) { menu = false }
        }
    }
    // The rule under a section's name, as on the web.
    HorizontalDivider(Modifier.padding(horizontal = 16.dp), color = MaterialTheme.colorScheme.outline)
    }
}

// ---- board -------------------------------------------------------------------

/** A task on the board: a full-width rounded card. Tap opens it, long press selects. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun BoardCard(task: Task, s: Snapshot, today: String) {
    val ui = LocalUi.current
    val selected = task.id in ui.selection
    Row(
        Modifier.fillMaxWidth().padding(vertical = 4.dp)
            .clip(RoundedCornerShape(10.dp))
            .background(MaterialTheme.colorScheme.surfaceContainer)
            .border(1.dp, extra.lineSoft, RoundedCornerShape(10.dp))
            .background(if (selected) extra.accent.copy(alpha = 0.14f) else androidx.compose.ui.graphics.Color.Transparent)
            .combinedClickable(
                onClick = { if (ui.selecting) ui.toggleSelect(task.id) else ui.openTask = task.id },
                onLongClick = { ui.toggleSelect(task.id) },
                onLongClickLabel = "Select",
            ),
    ) {
        TaskCheckbox(task.completedAt != null, task.priority, { ui.toggleComplete(task) })
        Column(Modifier.weight(1f).padding(top = 8.5.dp, bottom = 10.5.dp, end = 12.dp)) {
            StruckTitle(task.title, task.completedAt != null, MaterialTheme.typography.bodyLarge)
            if (task.description.isNotBlank()) {
                Text(
                    inlineMarkdown(task.description.lineSequence().first { it.isNotBlank() }, clickableLinks = false),
                    style = MaterialTheme.typography.bodyMedium, color = extra.muted, maxLines = 2, overflow = TextOverflow.Ellipsis,
                )
            }
            TaskMeta(task, s, today, showProject = false, Modifier.padding(top = 3.dp))
        }
    }
}

/**
 * Sections as columns. On a phone one column fills the width and the next
 * peeks in at the right edge; swiping snaps from column to column, and the
 * dots underneath say where you are. On a wide screen columns are capped so
 * two or more show at once. Each column scrolls on its own, with "Add task"
 * fixed at its foot.
 */
@Composable
private fun BoardView(project: Project, s: Snapshot, today: String, showCompleted: Boolean) {
    val ui = LocalUi.current
    val scope = rememberCoroutineScope()
    val lingering = ui.lingering.keys.toSet()
    val sections = s.sections(project.id)
    val loose = remember(s, project.id, showCompleted, lingering) { s.topLevel(project.id, null).filter { visible(it, showCompleted, lingering) } }
    // Loose tasks get a first column of their own, but only when there are any (or nothing else to show).
    val columns: List<Section?> = if (loose.isNotEmpty() || sections.isEmpty()) listOf<Section?>(null) + sections else sections
    val rowState = rememberLazyListState()
    val current by remember { derivedStateOf { rowState.firstVisibleItemIndex + if (rowState.firstVisibleItemScrollOffset > 200) 1 else 0 } }

    Column(Modifier.fillMaxSize()) {
        BoxWithConstraints(Modifier.weight(1f).fillMaxWidth()) {
            val peek = 44.dp
            val columnWidth = minOf(maxWidth - peek, 360.dp)
            LazyRow(
                Modifier.fillMaxSize(),
                state = rowState,
                flingBehavior = rememberSnapFlingBehavior(rowState, SnapPosition.Start),
                // Room at the end so the last column can snap to the left edge like the others.
                contentPadding = PaddingValues(start = 10.dp, end = maxOf(10.dp, maxWidth - columnWidth - 10.dp)),
            ) {
                items(columns, key = { it?.id ?: "none" }) { sec ->
                    val tasks = remember(s, sec?.id, showCompleted, lingering) {
                        val all = s.topLevel(project.id, sec?.id).filter { visible(it, showCompleted, lingering) }
                        all.filter { it.completedAt == null || it.id in lingering } + all.filter { it.completedAt != null && it.id !in lingering }
                    }
                    var menu by remember { mutableStateOf(false) }
                    Column(
                        Modifier.width(columnWidth).fillMaxHeight().padding(horizontal = 6.dp),
                    ) {
                        Row(Modifier.fillMaxWidth().padding(start = 2.dp), verticalAlignment = Alignment.CenterVertically) {
                            Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically) {
                                Text(sec?.name ?: "No section", style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                                Spacer(Modifier.width(8.dp))
                                Text("${tasks.count { it.completedAt == null }}", style = MaterialTheme.typography.bodyMedium, color = extra.muted)
                            }
                            if (sec != null) Box {
                                IconButton({ menu = true }, Modifier.size(44.dp)) { Icon(Icons.Outlined.MoreVert, "Section actions", Modifier.size(18.dp), tint = extra.muted) }
                                SectionMenu(sec, menu) { menu = false }
                            } else Spacer(Modifier.size(44.dp))
                        }
                        // A short column keeps "Add task" right under its cards; a long one scrolls and pins it at the foot.
                        LazyColumn(Modifier.weight(1f, fill = false).fillMaxWidth(), contentPadding = PaddingValues(bottom = 4.dp)) {
                            items(tasks, key = { it.id }) { t -> Box(itemMotion()) { BoardCard(t, s, today) } }
                        }
                        Row(
                            Modifier.fillMaxWidth().padding(top = 4.dp, bottom = 8.dp).clip(RoundedCornerShape(10.dp))
                                .background(extra.raised)
                                .clickable { ui.sheet = Sheet.QuickAdd(project.id, sec?.id) }
                                .padding(vertical = 11.dp),
                            horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Icon(Icons.Outlined.Add, null, Modifier.size(18.dp), tint = extra.accentText)
                            Spacer(Modifier.width(8.dp))
                            Text("Add task", style = MaterialTheme.typography.bodyLarge)
                        }
                    }
                }
            }
        }
        // One dot per column, and a plus to add a section.
        Row(Modifier.fillMaxWidth().padding(bottom = 4.dp), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
            columns.forEachIndexed { i, sec ->
                Box(
                    Modifier.size(28.dp).clip(CircleShape).clickable(onClickLabel = "Go to ${sec?.name ?: "No section"}") { scope.launch { rowState.animateScrollToItem(i) } },
                    contentAlignment = Alignment.Center,
                ) {
                    Box(Modifier.size(if (i == current) 9.dp else 7.dp).clip(CircleShape).background(if (i == current) extra.accentText else MaterialTheme.colorScheme.outline))
                }
            }
            IconButton({ ui.sheet = Sheet.EditSection(project.id, null) }, Modifier.size(36.dp)) {
                Icon(Icons.Outlined.Add, "Add section", Modifier.size(18.dp), tint = extra.muted)
            }
        }
    }
}

// ---- calendar ----------------------------------------------------------------

private val MONTHS = listOf("January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December")
private val DOW = listOf("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")

/**
 * A month of the project's dated tasks. Each day shows a dot per task (up to
 * three); tapping a day lists its tasks underneath, with "Add task" for that
 * day. Tasks without a date follow, so nothing in the project is out of reach.
 */
@Composable
private fun CalendarView(project: Project, s: Snapshot, today: String, showCompleted: Boolean) {
    val ui = LocalUi.current
    var month by rememberSaveable(project.id) { mutableStateOf(today.substring(0, 7) + "-01") }
    var selected by rememberSaveable(project.id) { mutableStateOf(today) }
    val lingering = ui.lingering.keys.toSet()
    val all = remember(s, project.id, showCompleted, lingering) { s.tasksByProject[project.id].orEmpty().filter { visible(it, showCompleted, lingering) } }
    val byDay = remember(all) { all.filter { it.dueDate != null }.groupBy { it.dueDate!! } }
    val undated = remember(all) { all.filter { it.dueDate == null && it.parentId == null }.sortedWith(bySortOrder) }
    val weekStart = s.weekStart.coerceIn(0, 6)
    val cells = remember(month, weekStart) {
        var start = startOfWeek(month)
        if (weekStart > 0) start = addDays(start, weekStart - if (weekday(month) < weekStart) 7 else 0)
        val days = (0 until 42).map { addDays(start, it) }
        // Drop the sixth week when the month fits in five.
        if (days[35].startsWith(month.substring(0, 7))) days else days.take(35)
    }
    val p = parts(month)
    val dayTasks = byDay[selected].orEmpty().sortedWith(compareBy<Task> { it.completedAt != null }.thenBy { it.dueTime ?: "99:99" }.thenBy { it.priority }.thenBy { it.sortOrder })

    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 96.dp)) {
        item(key = "head") {
            Row(Modifier.fillMaxWidth().padding(start = 16.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("${MONTHS[p.m - 1]} ${p.y}", Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
                TextButton({ month = today.substring(0, 7) + "-01"; selected = today }) { Text("Today", style = MaterialTheme.typography.bodyLarge, color = extra.muted) }
                IconButton({ month = addMonths(month, -1) }) { Icon(Icons.Outlined.ChevronLeft, "Previous month", tint = extra.muted) }
                IconButton({ month = addMonths(month, 1) }) { Icon(Icons.Outlined.ChevronRight, "Next month", tint = extra.muted) }
            }
        }
        item(key = "grid") {
            Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp)) {
                Row(Modifier.fillMaxWidth().padding(bottom = 2.dp)) {
                    for (i in 0 until 7) {
                        Text(
                            DOW[(i + weekStart) % 7], Modifier.weight(1f), style = MaterialTheme.typography.labelSmall,
                            color = extra.muted, textAlign = TextAlign.Center,
                        )
                    }
                }
                for (week in cells.chunked(7)) {
                    Row(Modifier.fillMaxWidth()) {
                        for (day in week) {
                            val list = byDay[day].orEmpty()
                            val inMonth = day.startsWith(month.substring(0, 7))
                            val isSelected = day == selected
                            Column(
                                Modifier.weight(1f).height(50.dp).padding(2.dp).clip(RoundedCornerShape(10.dp))
                                    .background(if (isSelected) extra.raised else Color.Transparent)
                                    .then(if (day == today) Modifier.border(1.dp, extra.accentText, RoundedCornerShape(10.dp)) else Modifier)
                                    .clickable(onClickLabel = "Show this day") { selected = day; if (!inMonth) month = day.substring(0, 7) + "-01" },
                                horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center,
                            ) {
                                Text(
                                    "${parts(day).d}",
                                    style = MaterialTheme.typography.bodyMedium.copy(fontWeight = if (day == today) FontWeight(700) else FontWeight(400)),
                                    color = if (day == today) extra.accentText else if (inMonth) MaterialTheme.colorScheme.onSurface else extra.muted.copy(alpha = 0.55f),
                                )
                                Row(Modifier.height(7.dp).padding(top = 2.dp), horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                                    for (t in list.take(3)) {
                                        Box(Modifier.size(5.dp).clip(CircleShape).background(if (t.completedAt != null) extra.p4 else if (t.priority < 4) extra.priority(t.priority) else extra.muted))
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
        item(key = "day") { GroupHeader(dayTitle(selected, today), count = dayTasks.size.takeIf { it > 0 }) }
        items(dayTasks, key = { it.id }) { TaskRow(it, s, today, modifier = itemMotion()) }
        item(key = "add") { AddTaskRow { ui.sheet = Sheet.QuickAdd(project.id, dueDate = selected) } }
        if (undated.isNotEmpty()) {
            item(key = "nodate") { GroupHeader("No date", count = undated.count { it.completedAt == null }) }
            items(undated, key = { "u" + it.id }) { TaskRow(it, s, today, modifier = itemMotion()) }
        }
    }
}

// ---- top bar actions -----------------------------------------------------------

private class LayoutChoice(val view: String, val label: String, val icon: ImageVector)

private val LAYOUTS = listOf(
    LayoutChoice("list", "List", Icons.AutoMirrored.Outlined.ViewList),
    LayoutChoice("board", "Board", Icons.Outlined.ViewKanban),
    LayoutChoice("calendar", "Calendar", Icons.Outlined.CalendarMonth),
)

/** The dialogs that stand between "Delete project" or "Leave project" and the deed. `ask` is "delete", "leave" or "". */
@Composable
private fun ProjectConfirm(project: Project, s: Snapshot, ask: String, onDismiss: () -> Unit) {
    val ui = LocalUi.current
    when (ask) {
        // A shared list is only deleted once nobody else is in it, so one slip can't take it from everyone.
        "delete" -> if (s.isShared(project.id)) ConfirmDialog(
            "\"${project.name}\" is shared", "Remove everyone it is shared with before deleting it.", "Open members", onDismiss, danger = false,
        ) { ui.sheet = Sheet.Members(project.id) }
        else ConfirmDialog("Delete \"${project.name}\"?", "This cannot be reversed.", "Delete", onDismiss) {
            ui.edit { ui.app.actions.deleteProject(project.id) }
        }
        "leave" -> ConfirmDialog("Leave \"${project.name}\"?", "You will no longer see this project.", "Leave", onDismiss) {
            ui.edit { ui.app.actions.leaveProject(project.id) }
        }
    }
}

private fun archive(ui: Ui, project: Project) = ui.edit {
    ui.app.actions.updateProject(project.id) { put("archivedAt", JsonPrimitive(System.currentTimeMillis())) }
    ui.say("\"${project.name}\" archived. Find it under Projects.")
}

private fun duplicateProject(ui: Ui, project: Project) = ui.edit {
    ui.app.actions.duplicateProject(project.id)?.let { ui.openProject(it) }
}

/** What can be done to a project from its row in Browse (long press). */
@Composable
fun ProjectRowMenu(project: Project, s: Snapshot, expanded: Boolean, onDismiss: () -> Unit) {
    val ui = LocalUi.current
    var ask by remember { mutableStateOf("") }
    val favorite = s.myMembers[project.id]?.favorite == true
    val shared = s.isShared(project.id)
    AppMenu(expanded, onDismiss) {
        @Composable
        fun item(text: String, icon: ImageVector, danger: Boolean = false, onClick: () -> Unit) =
            MenuItem(text, icon, danger) { onDismiss(); onClick() }

        item(if (favorite) "Remove from favorites" else "Add to favorites", if (favorite) Icons.Outlined.Star else Icons.Outlined.StarBorder) {
            ui.edit { ui.app.actions.updateMembership(project.id) { put("favorite", !favorite) } }
        }
        item("Edit", Icons.Outlined.Edit) { ui.sheet = Sheet.EditProject(project.id) }
        item(if (shared) "Members" else "Share", if (shared) Icons.Outlined.Group else Icons.Outlined.PersonAdd) { ui.sheet = Sheet.Members(project.id) }
        if (shared) item("Notifications…", Icons.Outlined.NotificationsNone) { ui.sheet = Sheet.ProjectNotify(project.id) }
        item("Duplicate project", Icons.Outlined.ContentCopy) { duplicateProject(ui, project) }
        MenuDivider()
        item("Archive", Icons.Outlined.Archive) { archive(ui, project) }
        if (project.ownerId == s.userId) item("Delete", Icons.Outlined.Delete, danger = true) { ask = "delete" }
        else item("Leave", Icons.AutoMirrored.Outlined.Logout, danger = true) { ask = "leave" }
    }
    ProjectConfirm(project, s, ask) { ask = "" }
}

@Composable
fun ProjectActions(project: Project, s: Snapshot) {
    val ui = LocalUi.current
    var menu by remember { mutableStateOf(false) }
    var ask by remember { mutableStateOf("") }
    val member = s.myMembers[project.id]
    val owner = project.ownerId == s.userId
    if (!project.isInbox) {
        IconButton({ ui.sheet = Sheet.Members(project.id) }) {
            Icon(if (s.isShared(project.id)) Icons.Outlined.Group else Icons.Outlined.PersonAdd, if (s.isShared(project.id)) "Members" else "Share")
        }
    }
    val layout = LAYOUTS.firstOrNull { it.view == project.view } ?: LAYOUTS[0]
    IconButton({ ui.sheet = Sheet.Layout(project.id) }) { Icon(layout.icon, "Layout: ${layout.label}") }
    Box {
        IconButton({ menu = true }) { Icon(Icons.Outlined.MoreVert, "Project actions") }
        AppMenu(menu, { menu = false }) {
            @Composable
            fun item(text: String, icon: ImageVector, danger: Boolean = false, onClick: () -> Unit) =
                MenuItem(text, icon, danger) { menu = false; onClick() }

            item("Add section", Icons.Outlined.Add) { ui.sheet = Sheet.EditSection(project.id, null) }
            if (!project.isInbox) {
                item("Edit project", Icons.Outlined.Edit) { ui.sheet = Sheet.EditProject(project.id) }
                item(if (member?.favorite == true) "Remove from favorites" else "Add to favorites", if (member?.favorite == true) Icons.Outlined.Star else Icons.Outlined.StarBorder) {
                    ui.edit { ui.app.actions.updateMembership(project.id) { put("favorite", member?.favorite != true) } }
                }
                item("Duplicate project", Icons.Outlined.ContentCopy) { duplicateProject(ui, project) }
            }
            MenuDivider()
            item("Notifications…", Icons.Outlined.NotificationsNone) { ui.sheet = Sheet.ProjectNotify(project.id) }
            item("Activity", Icons.Outlined.History) { ui.go(zone.ave.todont.ui.main.Screen.Activity(project.id)) }
            if (!project.isInbox) {
                MenuDivider()
                item("Archive", Icons.Outlined.Archive) { archive(ui, project) }
                if (owner) item("Delete project", Icons.Outlined.Delete, danger = true) { ask = "delete" }
                else item("Leave project", Icons.AutoMirrored.Outlined.Logout, danger = true) { ask = "leave" }
            }
        }
    }
    ProjectConfirm(project, s, ask) { ask = "" }
}

/**
 * How a project is shown: its layout, and whether completed tasks are
 * listed. Both are fields of the project, so they change for every member.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun LayoutSheet(projectId: String, s: Snapshot, onDismiss: () -> Unit) {
    val ui = LocalUi.current
    val project = s.project(projectId) ?: return
    ModalBottomSheet(onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.fillMaxWidth().navigationBarsPadding().padding(bottom = 16.dp)) {
            SheetTitle("Layout")
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                for (l in LAYOUTS) {
                    val on = project.view == l.view || (l.view == "list" && LAYOUTS.none { it.view == project.view })
                    val shape = RoundedCornerShape(12.dp)
                    Column(
                        Modifier.weight(1f).height(76.dp).clip(shape)
                            .background(if (on) extra.raised else Color.Transparent)
                            .border(if (on) 1.5.dp else 1.dp, if (on) extra.accentText else MaterialTheme.colorScheme.outline, shape)
                            .selectable(on, role = Role.RadioButton) { ui.edit { ui.app.actions.updateProject(projectId) { put("view", l.view) } } },
                        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center,
                    ) {
                        Icon(l.icon, null, Modifier.size(22.dp), tint = if (on) extra.accentText else extra.muted)
                        Spacer(Modifier.height(6.dp))
                        Text(l.label, style = MaterialTheme.typography.bodyMedium, color = if (on) MaterialTheme.colorScheme.onSurface else extra.muted)
                    }
                }
            }
            Spacer(Modifier.height(8.dp))
            SwitchRow("Show completed tasks", "", project.showCompleted) { v ->
                ui.edit { ui.app.actions.updateProject(projectId) { put("showCompleted", v) } }
            }
            if (s.isShared(projectId)) {
                Text(
                    "Both belong to the project: changing them changes it for every member.",
                    style = MaterialTheme.typography.bodySmall, color = extra.muted, modifier = Modifier.padding(horizontal = 20.dp, vertical = 4.dp),
                )
            }
        }
    }
}

/** The two notifications a member can ask for per project. They are that member's own choice. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ProjectNotifySheet(projectId: String, s: Snapshot, onDismiss: () -> Unit) {
    val ui = LocalUi.current
    val project = s.project(projectId) ?: return
    val member = s.myMembers[projectId]
    ModalBottomSheet(onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.fillMaxWidth().navigationBarsPadding().padding(bottom = 16.dp)) {
            SheetTitle("Notifications for ${project.name}")
            Text("Notify me when, in this project:", style = MaterialTheme.typography.bodyMedium, color = extra.muted, modifier = Modifier.padding(horizontal = 20.dp).padding(bottom = 4.dp))
            SwitchRow("A task is added", "", member?.notifyAdded == true) { v ->
                ui.edit { ui.app.actions.updateMembership(projectId) { put("notifyAdded", v) } }
            }
            SwitchRow("A task is completed", "", member?.notifyCompleted == true) { v ->
                ui.edit { ui.app.actions.updateMembership(projectId) { put("notifyCompleted", v) } }
            }
            Text(
                "You are not told about what you do yourself. " +
                    if (ui.app.reminders.mode == ReminderMode.UnifiedPush) "These arrive through UnifiedPush."
                    else "These are sent as push messages, which this phone only receives with UnifiedPush (Settings, Reminders).",
                style = MaterialTheme.typography.bodySmall, color = extra.muted, modifier = Modifier.padding(horizontal = 20.dp, vertical = 4.dp),
            )
        }
    }
}
