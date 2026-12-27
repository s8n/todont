package zone.ave.todont.ui.project

import androidx.compose.material.icons.outlined.ChatBubbleOutline
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.heightIn
import zone.ave.todont.ui.common.MarkdownText
import kotlinx.serialization.json.JsonNull
import androidx.compose.runtime.CompositionLocalProvider
import zone.ave.todont.ui.common.EdgeScroll
import zone.ave.todont.ui.common.LocalReadOnly
import zone.ave.todont.ui.common.itemMotion
import zone.ave.todont.ui.common.selectAction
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
import androidx.compose.material.icons.outlined.CheckBox
import androidx.compose.material.icons.outlined.CheckBoxOutlineBlank
import androidx.compose.material.icons.outlined.ChevronRight
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material.icons.outlined.VisibilityOff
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
import androidx.compose.runtime.key
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.mutableIntStateOf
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
import androidx.compose.foundation.gestures.detectDragGesturesAfterLongPress
import androidx.compose.foundation.lazy.LazyListItemInfo
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.input.pointer.PointerEvent
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerId
import androidx.compose.ui.input.pointer.PointerInputChange
import androidx.compose.ui.input.pointer.changedToDownIgnoreConsumed
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.PinnableContainer
import androidx.compose.ui.layout.LocalPinnableContainer
import androidx.compose.ui.layout.layout
import zone.ave.todont.logic.boardTarget
import zone.ave.todont.logic.moveTarget
import zone.ave.todont.logic.dropAllowed
import zone.ave.todont.logic.maxDropDepth
import zone.ave.todont.logic.nearestGap
import zone.ave.todont.logic.placeOrders
import zone.ave.todont.logic.sectionEnd
import zone.ave.todont.logic.sectionGaps
import zone.ave.todont.logic.sectionMove
import zone.ave.todont.logic.withoutSection
import androidx.compose.ui.draw.shadow
import zone.ave.todont.logic.startShift
import zone.ave.todont.logic.subtreeEnd
import zone.ave.todont.logic.withoutSubtree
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
import zone.ave.todont.logic.Sibling
import zone.ave.todont.logic.dropIndex
import zone.ave.todont.logic.dropOrder
import zone.ave.todont.logic.insertOrder
import zone.ave.todont.logic.insertTarget
import zone.ave.todont.logic.parts
import zone.ave.todont.logic.startOfWeek
import zone.ave.todont.logic.weekday
import zone.ave.todont.notify.ReminderMode
import zone.ave.todont.ui.common.AddTaskRow
import zone.ave.todont.ui.common.AppMenu
import zone.ave.todont.ui.common.ConfirmDialog
import zone.ave.todont.ui.common.LEVEL_INDENT
import zone.ave.todont.ui.common.ROW_GAP
import zone.ave.todont.ui.common.ROW_MARGIN
import zone.ave.todont.ui.common.TaskGroupHeader
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.ui.unit.Density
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

/** One line of the project list. */
private sealed interface Line {
    val key: String

    data class Head(val section: Section, val count: Int, val collapsed: Boolean) : Line {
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

/**
 * Flatten a project into lines: loose tasks first, then each section, subtasks under their parents, done tasks last.
 * `folded` are the sections collapsed on this phone.
 */
private fun buildLines(s: Snapshot, projectId: String, showCompleted: Boolean, lingering: Set<String>, folded: Set<String>): List<Line> {
    val out = ArrayList<Line>()
    val all = s.tasksByProject[projectId].orEmpty()
    val top = all.filter { it.parentId == null }.groupBy { it.sectionId }

    fun addTree(t: Task, depth: Int, showCompleted: Boolean) {
        val kids = s.children[t.id].orEmpty().filter { visible(it, showCompleted, lingering) }
        out.add(Line.Item(t, depth, if (kids.isEmpty()) null else t.collapsed))
        if (!t.collapsed) {
            // Open subtasks keep their order; finished ones sink to the end.
            for (k in kids.filter { it.completedAt == null || it.id in lingering }) addTree(k, depth + 1, showCompleted)
            for (k in kids.filter { it.completedAt != null && it.id !in lingering }) addTree(k, depth + 1, showCompleted)
        }
    }
    fun addGroup(sectionId: String?, showCompleted: Boolean) {
        val list = top[sectionId].orEmpty().filter { visible(it, showCompleted, lingering) }.sortedWith(bySortOrder)
        for (t in list.filter { it.completedAt == null || it.id in lingering }) addTree(t, 0, showCompleted)
        for (t in list.filter { it.completedAt != null && it.id !in lingering }) addTree(t, 0, showCompleted)
    }

    addGroup(null, showCompleted)
    for (sec in s.sections(projectId)) {
        val collapsed = sec.id in folded
        out.add(Line.Head(sec, all.count { it.sectionId == sec.id && it.completedAt == null }, collapsed))
        if (!collapsed) {
            addGroup(sec.id, showCompleted || sec.showCompleted)
            out.add(Line.Add(sec.id))
        }
    }
    return out
}

@Composable
fun ProjectScreen(projectId: String, s: Snapshot, today: String) {
    val project = s.project(projectId) ?: return
    if (project.archivedAt == null) return Column(Modifier.fillMaxSize()) {
        ProjectDescription(project)
        Box(Modifier.weight(1f)) { ProjectBody(projectId, s, today) }
    }
    // Archived: readable, but nothing can be added or rearranged until it comes back.
    val ui = LocalUi.current
    Column(Modifier.fillMaxSize()) {
        Row(
            Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, top = 8.dp, bottom = 4.dp).clip(RoundedCornerShape(12.dp))
                .background(MaterialTheme.colorScheme.surfaceContainer).padding(start = 14.dp, end = 6.dp, top = 6.dp, bottom = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(Icons.Outlined.Archive, null, Modifier.size(20.dp), tint = extra.muted)
            Spacer(Modifier.width(12.dp))
            Text("This project is archived. Unarchive it to add tasks to it.", Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium, color = extra.muted)
            TextButton({ ui.edit { ui.app.actions.updateProject(project.id) { put("archivedAt", JsonNull) } } }) { Text("Unarchive") }
        }
        ProjectDescription(project)
        Box(Modifier.weight(1f)) {
            CompositionLocalProvider(LocalReadOnly provides true) { ProjectBody(projectId, s, today) }
        }
    }
}

/** Two lines above the tasks, where the web app has it; a tap shows the rest. */
@Composable
private fun ProjectDescription(project: Project) {
    if (project.description.isBlank()) return
    var open by remember(project.id) { mutableStateOf(false) }
    val style = MaterialTheme.typography.bodyMedium.copy(color = extra.muted)
    Box(Modifier.fillMaxWidth().clickable(onClickLabel = if (open) "Show less" else "Show all") { open = !open }.padding(horizontal = 16.dp, vertical = 6.dp)) {
        // Open, a long one scrolls and leaves the tasks most of the screen.
        if (open) MarkdownText(project.description, style, Modifier.heightIn(max = 220.dp).verticalScroll(rememberScrollState()))
        else Text(inlineMarkdown(project.description, clickableLinks = false), style = style, maxLines = 2, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
private fun ProjectBody(projectId: String, s: Snapshot, today: String) {
    val project = s.project(projectId) ?: return
    val ui = LocalUi.current
    val readOnly = LocalReadOnly.current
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
    val foldedSections = ui.collapsedSections.toSet()
    val lines = remember(s, projectId, showCompleted, lingering, foldedSections) { buildLines(s, projectId, showCompleted, lingering, foldedSections) }
    val rows = remember(lines) { lines.map { it.toInsertRow() } }
    val haptics = LocalHapticFeedback.current
    val listState = rememberLazyListState()

    if (lines.isEmpty()) {
        EmptyState(if (project.isInbox) "Nothing in your inbox." else "No tasks here yet.", if (readOnly) "" else "Tap + to add one.")
        return
    }

    val density = LocalDensity.current
    var origin by remember { mutableStateOf(Offset.Zero) }
    var extent by remember { mutableStateOf(IntSize.Zero) }
    // About 21dp of sideways travel per level: enough not to trigger by accident, short enough for a thumb.
    val step = with(density) { LEVEL_INDENT.toPx() * 0.7f }

    // The add button dragged into the list: a guide shows where the new task (or section) would go.
    val tracker = remember { DepthTracker() }
    val hold = remember { BoundaryHold() }
    val drag = ui.fabDrag
    val guide: InsertGuide? = if (drag == null || ui.fabOverCancel) null.also { hold.current = -1 } else with(density) {
        // The guide follows the finger itself; the button is drawn under it.
        val x = drag.x - origin.x
        val y = drag.y - origin.y
        val items = listState.layoutInfo.visibleItemsInfo.filter { it.index < lines.size }
        if (items.isEmpty() || x < 0 || x > extent.width || y < 0 || y > extent.height) null
        else {
            val gap = gapAt(items, listState.layoutInfo.beforeContentPadding, y, hold, 14.dp.toPx())
            val pastEnd = gap.index >= lines.size && y > gap.y + 36.dp.toPx()
            val shift = tracker.shift(gap.index, x, step)
            // A new task can go under a top-level task, no deeper (subtasks go one level deep).
            val target = insertTarget(rows, gap.index, shift, pastEnd, maxDropDepth(0, false))
                .takeUnless { it is InsertTarget.Task && !dropAllowed(it, null, false) }
            if (target is InsertTarget.Task) (lines.getOrNull(gap.index - 1) as? Line.Item)?.let { tracker.settle(target.depth - it.depth, x, step) }
            if (target == null) null else InsertGuide(target, if (pastEnd) gap.y + 14.dp.toPx() else gap.y - between(lines, gap.index))
        }
    }
    val kind = when (val t = guide?.target) { null -> ""; is InsertTarget.Section -> "section"; is InsertTarget.Task -> if (t.asSubtask) "subtask" else "task" }
    LaunchedEffect(kind) { if (kind.isNotEmpty()) haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove) }
    val latestGuide by rememberUpdatedState(guide)
    val latest by rememberUpdatedState(s)
    val latestLingering by rememberUpdatedState(lingering)
    DisposableEffect(projectId, readOnly) {
        if (readOnly) return@DisposableEffect onDispose {}
        ui.fabDropHandler = {
            val s = latest
            when (val t = latestGuide?.target) {
                null -> {}
                is InsertTarget.Task -> {
                    val siblings = if (t.parentId != null) s.children[t.parentId].orEmpty() else s.topLevel(projectId, t.sectionId)
                    val order = dropOrder(t, siblings.map { it.asSibling(latestLingering) })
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

    // A task held and dragged: the same guide, now for where the task (with its subtasks) moves to.
    var moving by remember { mutableStateOf<TaskDrag?>(null) }
    var movingSection by remember { mutableStateOf<TaskDrag?>(null) }
    val pointer = remember { PointerSpot() }
    val moveTracker = remember { DepthTracker() }
    val moveHold = remember { BoundaryHold() }
    val m = moving
    val from = if (m == null) -1 else lines.indexOfFirst { it.key == m.id }
    val end = if (from < 0) -1 else subtreeEnd(rows, from)
    val moveGuide: InsertGuide? = if (m == null || from < 0 || !m.travelled) null else with(density) {
        val x = m.finger.x
        val y = m.finger.y
        // The dragged rows are folded away; the gaps are counted as if they were gone.
        val items = listState.layoutInfo.visibleItemsInfo.filter { it.index !in from until end && it.index < lines.size }
        if (items.isEmpty()) null
        else {
            val gap = gapAt(items, listState.layoutInfo.beforeContentPadding, y, moveHold, 14.dp.toPx()) { if (it >= end) it - (end - from) else it }
            val shift = moveTracker.shift(gap.index, x, step)
            val limits = moveLimits(lines, s, from)
            moveTarget(rows, from, gap.index, shift, limits.maxDepth)?.takeIf { limits.allows(it) }?.let { target ->
                (withoutSubtree(rows, from).getOrNull(gap.index - 1))?.takeIf { it.kind == InsertRowKind.Task }?.let { moveTracker.settle(target.depth - it.depth, x, step) }
                InsertGuide(target, gap.y - between(lines.subList(0, from) + lines.subList(end, lines.size), gap.index))
            }
        }
    }
    LaunchedEffect(moveGuide?.target) { if (moveGuide != null) haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove) }
    val latestMove by rememberUpdatedState(moveGuide)
    // The height of the rows folded away by a drag, kept as blank space at the list's end. Without it
    // the list gets shorter as they fold, and when scrolled near the bottom it jumps to stay in bounds,
    // moving every row out from under the finger.
    var reserve by remember { mutableIntStateOf(0) }
    fun foldedHeight(range: IntRange): Int {
        val seen = listState.layoutInfo.visibleItemsInfo.filter { it.index in range }
        if (seen.isEmpty()) return 0
        return seen.sumOf { it.size } + (range.count() - seen.size) * (seen.sumOf { it.size } / seen.size)
    }
    // Rows just dropped stay folded until the list has them in their new place.
    var settling by remember(lines) { mutableStateOf(emptySet<String>()) }
    val hooks = remember { DragHooks() }
    hooks.start = start@{ id ->
        if (moving != null || movingSection != null) return@start
        val at = lines.indexOfFirst { it.key == id }
        val item = listState.layoutInfo.visibleItemsInfo.firstOrNull { it.key == id } ?: return@start
        if (at < 0) return@start
        haptics.performHapticFeedback(HapticFeedbackType.LongPress)
        val p = pointer.at
        moveHold.current = at
        moveTracker.start(at, p.x, startShift(rows, at), step)
        reserve = foldedHeight(at until subtreeEnd(rows, at))
        moving = TaskDrag(id, p, p.y - item.offset)
    }
    hooks.stop = stop@{ cancelled ->
        val d = moving ?: return@stop
        moving = null
        d.pin?.release()
        if (cancelled) return@stop
        val at = lines.indexOfFirst { it.key == d.id }
        val task = (lines.getOrNull(at) as? Line.Item)?.task ?: return@stop
        // Held without moving: that was a long press, which selects. Any drag, even back to where it began, does not.
        if (!d.travelled) { ui.toggleSelect(task.id); return@stop }
        val target = latestMove?.target as? InsertTarget.Task ?: return@stop
        // Put back in its own place: nothing to do.
        if (target == moveTarget(rows, at, at, startShift(rows, at), moveLimits(lines, s, at).maxDepth)) return@stop
        settling = lines.subList(at, subtreeEnd(rows, at)).map { it.key }.toSet()
        moved(ui, s, task, target, lingering)
    }

    // A section header held and dragged: its tasks fold away, and it lands only between sections.
    val sectionHold = remember { BoundaryHold() }
    val ms = movingSection
    val sFrom = if (ms == null) -1 else lines.indexOfFirst { it.key == ms.id }
    val sEnd = if (sFrom < 0) -1 else sectionEnd(rows, sFrom)
    val sectionGuide: SectionGuide? = if (ms == null || sFrom < 0 || !ms.travelled) null else with(density) {
        val gaps = sectionGaps(withoutSection(rows, sFrom))
        val top = listState.layoutInfo.beforeContentPadding
        // Visible rows outside the held section, as (index once it is taken out, top, bottom).
        val seen = listState.layoutInfo.visibleItemsInfo.filter { it.index !in sFrom until sEnd && it.index < lines.size }
            .map { Triple(if (it.index >= sEnd) it.index - (sEnd - sFrom) else it.index, (top + it.offset).toFloat(), (top + it.offset + it.size).toFloat()) }
        if (seen.isEmpty()) null
        else {
            // Gaps scrolled out of sight get a y estimated from the average row, so the nearest one is still found.
            val avg = (seen.last().third - seen.first().second) / seen.size
            val ys = gaps.map { b ->
                seen.firstOrNull { it.first == b }?.second
                    ?: seen.firstOrNull { it.first == b - 1 }?.third
                    ?: if (b < seen.first().first) seen.first().second - (seen.first().first - b) * avg
                    else seen.last().third + (b - seen.last().first - 1) * avg
            }
            val k = nearestGap(ys, ms.finger.y, sectionHold.current, 14.dp.toPx())
            sectionHold.current = k
            // In the room above the next header rather than on the edge of the card before it.
            SectionGuide(k, ys[k] + 8.dp.toPx())
        }
    }
    LaunchedEffect(sectionGuide?.gap) { if (sectionGuide != null) haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove) }
    val latestSection by rememberUpdatedState(sectionGuide)
    hooks.sectionStart = start@{ key ->
        if (moving != null || movingSection != null) return@start
        val at = lines.indexOfFirst { it.key == key }
        val item = listState.layoutInfo.visibleItemsInfo.firstOrNull { it.key == key } ?: return@start
        if (at < 0) return@start
        haptics.performHapticFeedback(HapticFeedbackType.LongPress)
        val p = pointer.at
        // It starts in its own gap: as many sections above it as there are.
        sectionHold.current = lines.subList(0, at).count { it is Line.Head }
        reserve = foldedHeight(at until sectionEnd(rows, at))
        movingSection = TaskDrag(key, p, p.y - item.offset)
    }
    hooks.sectionStop = stop@{ cancelled ->
        val d = movingSection ?: return@stop
        movingSection = null
        d.pin?.release()
        // A long press without a drag leaves the section as it was.
        if (cancelled || !d.travelled) return@stop
        val gap = latestSection?.gap ?: return@stop
        val at = lines.indexOfFirst { it.key == d.id }
        val section = (lines.getOrNull(at) as? Line.Head)?.section ?: return@stop
        val orders = sectionMove(s.sections(projectId).map { it.id to it.sortOrder }, section.id, gap)
        if (orders.isEmpty()) return@stop
        settling = lines.subList(at, sectionEnd(rows, at)).map { it.key }.toSet()
        ui.act("Section moved") { ui.app.actions.reorderSections(orders) }
    }

    // Near the top or bottom edge the list scrolls under the finger.
    val scrolling = drag != null || m?.travelled == true || ms?.travelled == true
    LaunchedEffect(scrolling) {
        if (!scrolling) return@LaunchedEffect
        val edges = EdgeScroll(density)
        // A held task or section hangs below the finger; going down, its lower edge is what meets the bottom.
        val below = with(density) { 40.dp.toPx() }
        while (true) {
            val now = withFrameNanos { it }
            val y = ui.fabDrag?.let { it.y - origin.y } ?: moving?.finger?.y ?: movingSection?.finger?.y ?: break
            val low = if (ui.fabDrag != null) y else y + below
            val by = edges.step(now, y, low, extent.height.toFloat())
            if (by != 0f) listState.scrollBy(by)
        }
    }

    val folded = settling +
        (if (m?.travelled == true && from >= 0) lines.subList(from, end).map { it.key } else emptyList()) +
        (if (ms?.travelled == true && sFrom >= 0) lines.subList(sFrom, sEnd).map { it.key } else emptyList())
    Box(
        Modifier.fillMaxSize()
            .onGloballyPositioned { origin = it.positionInRoot(); extent = it.size }
            // Watches the finger before the rows see it. Once a held row is dragged, this takes the gesture
            // over and ends it when the finger lifts: the row's own handler is lost when the list scrolls it
            // far enough out of sight, and the list would then start scrolling with the finger instead.
            .pointerInput(Unit) {
                val slop = 8.dp.toPx()
                awaitPointerEventScope {
                    while (true) {
                        val e = awaitPointerEvent(PointerEventPass.Initial)
                        val c = pointer.follow(e, held = moving != null || movingSection != null)
                        val d = moving ?: movingSection ?: continue
                        val isSection = moving == null
                        // The finger is gone while a drag is still open: the gesture was interrupted without a lift.
                        if (c == null || c.changedToDownIgnoreConsumed()) {
                            if (isSection) hooks.sectionStop(true) else hooks.stop(true)
                            continue
                        }
                        val p = c.position
                        d.finger = p
                        if (!d.travelled && (p - d.start).getDistance() > slop) d.travelled = true
                        if (!c.pressed) {
                            // A release that comes already consumed is the system taking the touch away (a call, a screenshot gesture): nothing was dropped.
                            if (isSection) hooks.sectionStop(c.isConsumed) else hooks.stop(c.isConsumed)
                            continue
                        }
                        // Every finger's: another one must not scroll the list meanwhile.
                        if (d.travelled) e.changes.forEach { it.consume() }
                    }
                }
            },
    ) {
    LazyColumn(Modifier.fillMaxSize(), state = listState, contentPadding = PaddingValues(top = 6.dp, bottom = 96.dp)) {
        itemsIndexed(lines, key = { _, line -> line.key }) { index, line ->
            val fold by animateFloatAsState(if (line.key in folded) 0f else 1f, if (LocalMotion.current) spring(stiffness = 900f) else snap(), label = "fold")
            Box(itemMotion().then(if (fold < 1f) Modifier.foldHeight(fold) else Modifier)) {
                when (line) {
                    is Line.Head -> {
                        val pinnable = LocalPinnableContainer.current
                        SectionHeader(
                            line.section, line.count, line.collapsed,
                            lifted = ms != null && !ms.travelled && ms.id == line.key,
                            dragModifier = Modifier.pointerInput(line.key, ui.selecting, readOnly) {
                                if (ui.selecting || readOnly) return@pointerInput
                                detectDragGesturesAfterLongPress(
                                    onDragStart = {
                                        hooks.sectionStart(line.key)
                                        movingSection?.takeIf { it.id == line.key }?.pin = pinnable?.pin()
                                    },
                                    onDragEnd = { if (movingSection?.id == line.key) hooks.sectionStop(false) },
                                    onDragCancel = { if (!pointer.down && movingSection?.id == line.key) hooks.sectionStop(true) },
                                    onDrag = { change, _ -> change.consume() },
                                )
                            },
                        )
                    }
                    is Line.Add -> AddTaskRow { ui.sheet = Sheet.QuickAdd(projectId, line.sectionId) }
                    is Line.Item -> {
                        val lifted = m != null && !m.travelled && m.id == line.key
                        val done = line.task.completedAt != null && line.task.id !in lingering
                        val pinnable = LocalPinnableContainer.current
                        TaskRow(
                            line.task, s, today,
                            lifted = lifted,
                            first = lines.getOrNull(index - 1) !is Line.Item,
                            last = lines.getOrNull(index + 1) !is Line.Item,
                            depth = line.depth,
                            collapsed = line.collapsed,
                            hideCheck = s.hidesCheck(line.task),
                            // A completed task always sinks below the open ones, so moving it would show no change:
                            // holding it only selects it, as a long press on any task does.
                            dragModifier = Modifier.selectAction { ui.toggleSelect(line.task.id) }.pointerInput(line.key, ui.selecting, readOnly, done) {
                                if (ui.selecting || readOnly) return@pointerInput
                                detectDragGesturesAfterLongPress(
                                    onDragStart = {
                                        if (done) {
                                            haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                                            ui.toggleSelect(line.task.id)
                                            return@detectDragGesturesAfterLongPress
                                        }
                                        hooks.start(line.key)
                                        // Keeps the row alive while it is scrolled out of sight, or the drag would end there.
                                        moving?.takeIf { it.id == line.key }?.pin = pinnable?.pin()
                                    },
                                    onDragEnd = { if (moving?.id == line.key) hooks.stop(false) },
                                    onDragCancel = { if (!pointer.down && moving?.id == line.key) hooks.stop(true) },
                                    onDrag = { change, _ -> change.consume() },
                                )
                            },
                        )
                    }
                }
            }
        }
        if (folded.isNotEmpty() && reserve > 0) item(key = "drag-reserve") {
            Spacer(Modifier.height(with(density) { reserve.toDp() }))
        }
    }
    // A held task or section is drawn as a narrower card with its top-left corner at the finger, so the
    // rows around the finger stay visible and the guide line alone shows where it will land.
    val cardWidth = with(density) { (extent.width * 0.72f).toDp() }
    fun Density.cardAt(finger: Offset): IntOffset {
        // The row draws its own 12dp side margin; the card's visible corner sits just left of the finger.
        val left = (finger.x - (ROW_MARGIN + 12.dp).toPx()).coerceIn(0f, (extent.width - cardWidth.toPx()).coerceAtLeast(0f))
        return IntOffset(left.roundToInt(), (finger.y + 4.dp.toPx()).roundToInt())
    }
    if (m != null && m.travelled && from >= 0) {
        val item = lines[from] as Line.Item
        TaskRow(
            item.task, s, today,
            modifier = Modifier.offset { cardAt(m.finger) }.width(cardWidth),
            lifted = true,
            collapsed = item.collapsed,
            hideCheck = s.hidesCheck(item.task),
        )
    }
    if (ms != null && ms.travelled && sFrom >= 0) {
        val head = lines[sFrom] as Line.Head
        SectionTitle(
            head.section, head.count, collapsed = true, lifted = true,
            modifier = Modifier.offset { cardAt(ms.finger) }.width(cardWidth),
        )
    }
    val shown = moveGuide ?: guide
    if (shown != null) InsertGuideLine(shown)
    if (sectionGuide != null) InsertGuideLine(InsertGuide(InsertTarget.Section(null, null), sectionGuide.y), label = null)
    }
}

/** Where the finger is in the list's box, kept outside of state so moving it recomposes nothing. */
private class PointerSpot {
    var at = Offset.Zero
    var down = false
    private var id: PointerId? = null

    /**
     * The change of the finger being followed: the last one put down, and while something is `held`
     * the one holding it, so a thumb resting on the screen doesn't count. Null when it isn't there.
     */
    fun follow(e: PointerEvent, held: Boolean): PointerInputChange? {
        if (!held) e.changes.lastOrNull { it.changedToDownIgnoreConsumed() }?.let { id = it.id }
        val c = e.changes.firstOrNull { it.id == id }
        if (c != null) at = c.position
        down = c?.pressed == true
        return c
    }
}

/** A task being held: `grab` is how far below the row's top the finger took it. */
private class TaskDrag(val id: String, val start: Offset, val grab: Float) {
    var finger by mutableStateOf(start)
    /** Moved further than a wobble: a drag, not a long press. */
    var travelled by mutableStateOf(false)
    var pin: PinnableContainer.PinnedHandle? = null
}

/** The row's gesture outlives a composition; these always point at the current one's handlers. */
private class DragHooks {
    var start: (String) -> Unit = {}
    var stop: (cancelled: Boolean) -> Unit = {}
    var sectionStart: (String) -> Unit = {}
    var sectionStop: (cancelled: Boolean) -> Unit = {}
}

/** Lays a row out at a fraction of its height, clipped: how dragged rows fold away and come back. */
private fun Modifier.foldHeight(fraction: Float) = clipToBounds().alpha(fraction).layout { measurable, constraints ->
    val p = measurable.measure(constraints)
    layout(p.width, (p.height * fraction).roundToInt()) { p.place(0, 0) }
}

private class Gap(val index: Int, val y: Int)

/** Between two rows of one block the gap is the strip of page under the upper row: the guide goes in its middle. */
private fun Density.between(lines: List<Line>, gap: Int): Float =
    if (lines.getOrNull(gap - 1) is Line.Item && lines.getOrNull(gap) is Line.Item) (ROW_GAP / 2).toPx() else 0f

/**
 * The gap between two rows the finger at `y` is closest to, with hysteresis:
 * the guide leaves its gap only once the finger is well past the middle of
 * the neighboring row, so it doesn't flick between two gaps while the finger
 * hovers near one. `index` maps a list index to the one the gap is counted in.
 */
private fun gapAt(items: List<LazyListItemInfo>, top: Int, y: Float, hold: BoundaryHold, margin: Float, index: (Int) -> Int = { it }): Gap {
    for (item in items) {
        val i = index(item.index)
        val mid = top + item.offset + item.size / 2f
        val threshold = if (hold.current >= 0 && i < hold.current) mid - margin else if (hold.current >= 0) mid + margin else mid
        if (y < threshold) return Gap(i, top + item.offset).also { hold.current = i }
    }
    val last = items.last()
    return Gap(index(last.index) + 1, top + last.offset + last.size).also { hold.current = it.index }
}

/** Where the task at `lines[at]` may be dragged: subtasks go one level deep. */
private class MoveLimits(val parentId: String?, val hasSubtasks: Boolean, val maxDepth: Int) {
    fun allows(t: InsertTarget.Task) = dropAllowed(t, parentId, hasSubtasks)
}

private fun moveLimits(lines: List<Line>, s: Snapshot, at: Int): MoveLimits {
    val line = lines.getOrNull(at) as? Line.Item ?: return MoveLimits(null, false, Int.MAX_VALUE)
    val has = s.children[line.task.id].orEmpty().isNotEmpty()
    return MoveLimits(line.task.parentId, has, maxDropDepth(line.depth, has))
}

/** A just-completed task still shown in place counts as open. */
private fun Task.asSibling(lingering: Set<String>) = Sibling(id, sortOrder, completedAt == null || id in lingering)

/** Put a dragged task where the guide showed: under a new parent, in a new section, between new neighbors. */
private fun moved(ui: Ui, s: Snapshot, task: Task, t: InsertTarget.Task, lingering: Set<String>) {
    val siblings = (if (t.parentId != null) s.children[t.parentId].orEmpty() else s.topLevel(task.projectId, t.sectionId)).filter { it.id != task.id }
    val orders = placeOrders(siblings.map { it.id to it.sortOrder }, task.id, dropIndex(t, siblings.map { it.asSibling(lingering) }))
    ui.act(if (task.parentId == null && t.parentId != null) "Made a subtask" else "Task moved") {
        ui.app.actions.place(task.id, orders) {
            if (t.parentId != task.parentId) put("parentId", t.parentId)
            if (t.sectionId != task.sectionId) put("sectionId", t.sectionId)
        }
    }
}

private class InsertGuide(val target: InsertTarget, val y: Float)

/** Where a dragged section would land: `gap` as in [sectionGaps], `y` in the list's box. */
private class SectionGuide(val gap: Int, val y: Float)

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

    /** Begin at gap `at` already `shift` levels over, as a picked-up task is at its own depth. */
    fun start(at: Int, x: Float, shift: Int, step: Float) {
        boundary = at
        anchor = x - shift * step
    }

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
    is Line.Head -> InsertRow(InsertRowKind.Section, section.id, collapsed = collapsed)
    is Line.Item -> InsertRow(InsertRowKind.Task, task.id, depth, task.sectionId)
    is Line.Add -> InsertRow(InsertRowKind.AddTask, sectionId = sectionId)
}

/**
 * The line that shows where the dragged add button would put something: thin
 * and indented to its depth for a task, thick, full-width and labelled for a
 * new section. A section being moved gets the thick line with no label.
 */
@Composable
private fun InsertGuideLine(guide: InsertGuide, label: String? = "Add section") {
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
                val x = (ROW_MARGIN + 14.dp).toPx() + LEVEL_INDENT.toPx() * depth
                drawCircle(accent, 4.dp.toPx(), Offset(x + 4.dp.toPx(), y))
                drawLine(accent, Offset(x + 4.dp.toPx(), y), Offset(size.width - ROW_MARGIN.toPx(), y), strokeWidth = 2.5.dp.toPx(), cap = StrokeCap.Round)
            },
        )
        is InsertTarget.Section -> Box(
            Modifier.fillMaxSize().drawBehind {
                drawLine(accent, Offset(ROW_MARGIN.toPx(), y), Offset(size.width - ROW_MARGIN.toPx(), y), strokeWidth = 5.dp.toPx(), cap = StrokeCap.Round)
            },
        ) {
            if (label != null) Text(
                label, style = MaterialTheme.typography.labelLarge, color = extra.onAccent,
                modifier = Modifier.align(Alignment.TopCenter)
                    .offset { IntOffset(0, (y - 14.dp.toPx()).roundToInt()) }
                    .height(28.dp).clip(RoundedCornerShape(14.dp)).background(accent).padding(horizontal = 12.dp).wrapContentHeight(),
            )
        }
    }
}

/** The first sentence of a delete dialog for something that holds tasks. */
private fun goesWith(tasks: Int) = when (tasks) { 0 -> ""; 1 -> "Its 1 task goes with it. "; else -> "Its $tasks tasks go with it. " }

@Composable
private fun SectionMenu(section: Section, expanded: Boolean, onDismiss: () -> Unit) {
    val ui = LocalUi.current
    var confirm by remember { mutableStateOf(false) }
    AppMenu(expanded, onDismiss) {
        MenuItem("Add task", Icons.Outlined.Add) { onDismiss(); ui.sheet = Sheet.QuickAdd(section.projectId, section.id) }
        MenuItem("Rename", Icons.Outlined.Edit) { onDismiss(); ui.sheet = Sheet.EditSection(section.projectId, section.id) }
        // When the whole project shows completed tasks, a section has nothing to add.
        if (ui.app.repo.snapshot.project(section.projectId)?.showCompleted != true) {
            val shown = section.showCompleted
            MenuItem(if (shown) "Hide completed tasks" else "Show completed tasks", if (shown) Icons.Outlined.VisibilityOff else Icons.Outlined.Visibility) {
                onDismiss()
                ui.edit { ui.app.actions.updateSection(section.id) { put("showCompleted", !shown) } }
            }
        }
        val hidden = section.hideChecks
        MenuItem(if (hidden) "Show checkboxes" else "Hide checkboxes", if (hidden) Icons.Outlined.CheckBox else Icons.Outlined.CheckBoxOutlineBlank) {
            onDismiss()
            ui.edit { ui.app.actions.updateSection(section.id) { put("hideChecks", !hidden) } }
        }
        MenuItem("Delete", Icons.Outlined.Delete, danger = true) { onDismiss(); confirm = true }
    }
    if (confirm) {
        val n = ui.app.repo.snapshot.tasksByProject[section.projectId].orEmpty().count { it.sectionId == section.id }
        ConfirmDialog("Delete \"${section.name}\"?", goesWith(n) + "It will be permanently deleted.", "Delete section", { confirm = false }) {
            ui.edit { ui.app.actions.deleteSection(section.id) }
        }
    }
}

/**
 * Name and open-task count on the left; collapse chevron and overflow menu on
 * the right. Folding is this phone's own, not synced. Long press and drag
 * moves the section (`dragModifier`).
 */
@Composable
private fun SectionHeader(section: Section, count: Int, collapsed: Boolean, lifted: Boolean, dragModifier: Modifier) {
    Column(Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.background).padding(top = 16.dp, bottom = 6.dp)) {
        SectionTitle(section, count, collapsed, lifted, dragModifier = dragModifier)
        // The rule under a section's name, as on the web.
        HorizontalDivider(Modifier.padding(start = ROW_MARGIN, end = ROW_MARGIN, bottom = 4.dp), color = MaterialTheme.colorScheme.outline)
    }
}

/** The header's row. `lifted` raises it onto a shadowed card, as when it is picked up to be moved. */
@Composable
private fun SectionTitle(section: Section, count: Int, collapsed: Boolean, lifted: Boolean, modifier: Modifier = Modifier, dragModifier: Modifier = Modifier) {
    val ui = LocalUi.current
    var menu by remember { mutableStateOf(false) }
    val toggle = { ui.toggleSection(section.id) }
    val shape = RoundedCornerShape(12.dp)
    Row(
        modifier.fillMaxWidth()
            // Lifted, it is a card as wide as a task's, its name set in a little from the card's edge.
            .then(if (lifted) Modifier.padding(horizontal = ROW_MARGIN).shadow(6.dp, shape).clip(shape).background(extra.raised) else Modifier)
            .clickable(onClickLabel = if (collapsed) "Expand section" else "Collapse section", onClick = toggle)
            .then(dragModifier)
            .padding(start = if (lifted) 16.dp else ROW_MARGIN, end = if (lifted) 0.dp else 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        // Name and count take what is left of the row, so the buttons sit at its right end.
        Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically) {
            Text(section.name, style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
            Spacer(Modifier.width(8.dp))
            Text("$count", style = MaterialTheme.typography.bodyMedium, color = extra.muted)
        }
        IconButton(toggle, Modifier.size(40.dp)) {
            Icon(if (collapsed) Icons.Outlined.ChevronRight else Icons.Outlined.ExpandMore, null, Modifier.size(20.dp), tint = extra.muted)
        }
        if (!LocalReadOnly.current) Box {
            IconButton({ menu = true }, Modifier.size(40.dp)) { Icon(Icons.Outlined.MoreVert, "Section actions", Modifier.size(18.dp), tint = extra.muted) }
            SectionMenu(section, menu) { menu = false }
        }
    }
}

// ---- board -------------------------------------------------------------------

/** A task on the board: a full-width rounded card. Tap opens it, long press selects, and `dragModifier` lets it be held and dragged. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun BoardCard(task: Task, s: Snapshot, today: String, modifier: Modifier = Modifier, lifted: Boolean = false, dragModifier: Modifier? = null) {
    val ui = LocalUi.current
    val selected = task.id in ui.selection
    val hideCheck = s.hidesCheck(task)
    val shape = RoundedCornerShape(12.dp)
    Row(
        modifier.fillMaxWidth().padding(vertical = 4.dp)
            .then(if (lifted) Modifier.shadow(6.dp, shape) else Modifier)
            .clip(shape)
            .background(if (lifted) extra.raised else MaterialTheme.colorScheme.surfaceContainer)
            .background(if (selected) extra.accent.copy(alpha = 0.14f) else androidx.compose.ui.graphics.Color.Transparent)
            .then(
                if (dragModifier != null && !ui.selecting) Modifier.clickable { ui.openTask = task.id }.then(dragModifier).selectAction { ui.toggleSelect(task.id) }
                else Modifier.combinedClickable(
                    onClick = { if (ui.selecting) ui.toggleSelect(task.id) else ui.openTask = task.id },
                    onLongClick = { ui.toggleSelect(task.id) },
                    onLongClickLabel = "Select",
                ),
            ),
    ) {
        if (hideCheck) Spacer(Modifier.width(12.dp)) else TaskCheckbox(task.completedAt != null, task.priority, { ui.toggleComplete(task) })
        Column(Modifier.weight(1f).padding(top = 8.5.dp, bottom = 10.5.dp, end = 12.dp)) {
            StruckTitle(task.title, task.completedAt != null, MaterialTheme.typography.bodyLarge)
            if (task.description.isNotBlank()) {
                Text(
                    inlineMarkdown(task.description.lineSequence().first { it.isNotBlank() }, clickableLinks = false),
                    style = MaterialTheme.typography.bodyMedium, color = extra.muted, maxLines = 2, overflow = TextOverflow.Ellipsis,
                )
            }
            TaskMeta(task, s, today, showProject = false, Modifier.padding(top = 3.dp), showPriority = hideCheck)
        }
    }
}

/**
 * Sections as columns. On a phone one column fills the width and the next
 * peeks in at the right edge; swiping snaps from column to column, and the
 * dots underneath say where you are. On a wide screen columns are capped so
 * two or more show at once. Each column scrolls on its own, with "Add task"
 * fixed at its foot.
 *
 * A card held and dragged goes anywhere in its own column or another one; at
 * the board's sides the next column comes in after a moment.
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
    val readOnly = LocalReadOnly.current
    val haptics = LocalHapticFeedback.current
    val density = LocalDensity.current
    val cards = remember(s, project.id, showCompleted, lingering) {
        columns.associate { sec ->
            val shown = showCompleted || sec?.showCompleted == true
            val (open, done) = s.topLevel(project.id, sec?.id).filter { visible(it, shown, lingering) }.partition { it.completedAt == null || it.id in lingering }
            columnKey(sec) to ColumnCards(sec?.id, open, done)
        }
    }
    val spots = remember(project.id) { mutableMapOf<String, ColumnSpot>() }
    var origin by remember { mutableStateOf(Offset.Zero) }
    var extent by remember { mutableStateOf(IntSize.Zero) }
    val pointer = remember { PointerSpot() }
    val hold = remember { BoundaryHold() }
    val holdColumn = remember { arrayOf("") }
    var moving by remember { mutableStateOf<TaskDrag?>(null) }
    val m = moving
    val held = if (m == null) null else cards.values.firstNotNullOfOrNull { c -> c.open.firstOrNull { it.id == m.id } }

    /** The column on screen the finger is over, or the nearest one. */
    fun columnUnder(x: Float): ColumnSpot? = rowState.layoutInfo.visibleItemsInfo.mapNotNull { spots[it.key] }.minByOrNull {
        val left = it.at.x - origin.x
        maxOf(left - x, x - (left + it.size.width), 0f)
    }
    val guide: BoardGuide? = if (m == null || held == null || !m.travelled) null else columnUnder(m.finger.x)?.let { spot ->
        val col = cards[spot.key] ?: return@let null
        if (holdColumn[0] != spot.key) { holdColumn[0] = spot.key; hold.current = -1 }
        val top = spot.at.y - origin.y
        val items = spot.list.layoutInfo.visibleItemsInfo.filter { it.index < col.open.size }
        // With no open card in sight the card goes above the completed ones, or first in an empty column.
        val gap = if (items.isEmpty()) Gap(col.open.size, 0) else gapAt(items, spot.list.layoutInfo.beforeContentPadding, m.finger.y - top, hold, with(density) { 14.dp.toPx() })
        boardTarget(col.open.map { it.id }, m.id, gap.index, col.sectionId)
            // Under a card partly scrolled out of sight, the line stays at the list's edge.
            ?.let { BoardGuide(it, spot.at.x - origin.x, spot.size.width.toFloat(), top + gap.y.coerceIn(0, spot.size.height)) }
    }
    LaunchedEffect(guide?.target) { if (guide != null) haptics.performHapticFeedback(HapticFeedbackType.TextHandleMove) }
    val latestGuide by rememberUpdatedState(guide)
    val hooks = remember { DragHooks() }
    hooks.start = start@{ id ->
        if (moving != null) return@start
        haptics.performHapticFeedback(HapticFeedbackType.LongPress)
        holdColumn[0] = ""
        moving = TaskDrag(id, pointer.at, 0f)
    }
    hooks.stop = stop@{ cancelled ->
        val d = moving ?: return@stop
        moving = null
        d.pin?.release()
        if (cancelled) return@stop
        // Held without moving: that was a long press, which selects.
        if (!d.travelled) { ui.toggleSelect(d.id); return@stop }
        val task = cards.values.firstNotNullOfOrNull { c -> c.open.firstOrNull { it.id == d.id } } ?: return@stop
        val target = latestGuide?.target ?: return@stop
        moved(ui, s, task, target, lingering)
    }

    LaunchedEffect(m?.travelled == true) {
        if (moving?.travelled != true) return@LaunchedEffect
        val side = with(density) { 40.dp.toPx() }
        val edges = EdgeScroll(density)
        val below = with(density) { 40.dp.toPx() }
        // As at the top and bottom: a side acts only once the finger has been away from it during this drag.
        var leftArmed = false
        var rightArmed = false
        var since = 0L
        // The first column comes in soon; the one after it only if the finger stays, so there is time to move off the edge.
        var wait = 450_000_000L
        while (true) {
            val now = withFrameNanos { it }
            val finger = moving?.finger ?: break
            if (finger.x >= side) leftArmed = true
            if (finger.x <= extent.width - side) rightArmed = true
            val dir = if (leftArmed && finger.x < side && rowState.canScrollBackward) -1 else if (rightArmed && finger.x > extent.width - side && rowState.canScrollForward) 1 else 0
            if (dir == 0) { since = 0L; wait = 450_000_000L }
            else if (since == 0L) since = now
            else if (now - since > wait) {
                // Outside this effect, which ends with the drag: a card let go meanwhile doesn't leave the board between two columns.
                scope.launch { rowState.animateScrollToItem((current + dir).coerceIn(0, columns.size - 1)) }.join()
                since = 0L
                wait = 1_100_000_000L
                continue
            }
            val spot = columnUnder(finger.x) ?: continue
            val y = finger.y - (spot.at.y - origin.y)
            val by = edges.step(now, y, y + below, spot.size.height.toFloat())
            if (by != 0f) spot.list.scrollBy(by)
        }
    }

    Column(Modifier.fillMaxSize()) {
        BoxWithConstraints(
            Modifier.weight(1f).fillMaxWidth()
                .onGloballyPositioned { origin = it.positionInRoot(); extent = it.size }
                // Watches the finger before the cards and the scrolling see it, as in the list: the held
                // card's own handler doesn't outlive its column being scrolled away.
                .pointerInput(Unit) {
                    val slop = 8.dp.toPx()
                    awaitPointerEventScope {
                        while (true) {
                            val e = awaitPointerEvent(PointerEventPass.Initial)
                            val c = pointer.follow(e, held = moving != null)
                            val d = moving ?: continue
                            if (c == null || c.changedToDownIgnoreConsumed()) { hooks.stop(true); continue }
                            d.finger = c.position
                            if (!d.travelled && (c.position - d.start).getDistance() > slop) d.travelled = true
                            // Already consumed: the system took the touch away, so nothing was dropped.
                            if (!c.pressed) { hooks.stop(c.isConsumed); continue }
                            if (d.travelled) e.changes.forEach { it.consume() }
                        }
                    }
                },
        ) {
            val peek = 44.dp
            val columnWidth = minOf(maxWidth - peek, 360.dp)
            LazyRow(
                Modifier.fillMaxSize(),
                state = rowState,
                flingBehavior = rememberSnapFlingBehavior(rowState, SnapPosition.Start),
                // Room at the end so the last column can snap to the left edge like the others.
                contentPadding = PaddingValues(start = 10.dp, end = maxOf(10.dp, maxWidth - columnWidth - 10.dp)),
            ) {
                items(columns, key = { columnKey(it) }) { sec ->
                    val col = cards.getValue(columnKey(sec))
                    val tasks = remember(col) { col.open + col.done }
                    val list = rememberLazyListState()
                    val spot = remember(list) { ColumnSpot(columnKey(sec), list) }
                    DisposableEffect(spot) {
                        spots[spot.key] = spot
                        onDispose { if (spots[spot.key] === spot) spots.remove(spot.key) }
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
                            if (sec != null && !readOnly) Box {
                                IconButton({ menu = true }, Modifier.size(44.dp)) { Icon(Icons.Outlined.MoreVert, "Section actions", Modifier.size(18.dp), tint = extra.muted) }
                                SectionMenu(sec, menu) { menu = false }
                            } else Spacer(Modifier.size(44.dp))
                        }
                        // A short column keeps "Add task" right under its cards; a long one scrolls and pins it at the foot.
                        LazyColumn(
                            Modifier.weight(1f, fill = false).fillMaxWidth().onGloballyPositioned { spot.at = it.positionInRoot(); spot.size = it.size },
                            state = list, contentPadding = PaddingValues(bottom = 4.dp),
                        ) {
                            items(tasks, key = { it.id }) { t ->
                                val pinnable = LocalPinnableContainer.current
                                val mine = m?.id == t.id
                                // A completed card always sinks below the open ones, so holding it only selects it.
                                val draggable = !readOnly && (t.completedAt == null || t.id in lingering)
                                Box(itemMotion()) {
                                    BoardCard(
                                        t, s, today,
                                        // Dragged, the card stays in its place, faded, so nothing moves under the finger.
                                        modifier = if (mine && m.travelled) Modifier.alpha(0.35f) else Modifier,
                                        lifted = mine && !m.travelled,
                                        dragModifier = if (!draggable) null else Modifier.pointerInput(t.id) {
                                            detectDragGesturesAfterLongPress(
                                                onDragStart = {
                                                    hooks.start(t.id)
                                                    moving?.takeIf { it.id == t.id }?.pin = pinnable?.pin()
                                                },
                                                onDragEnd = { if (moving?.id == t.id) hooks.stop(false) },
                                                onDragCancel = { if (!pointer.down && moving?.id == t.id) hooks.stop(true) },
                                                onDrag = { change, _ -> change.consume() },
                                            )
                                        },
                                    )
                                }
                            }
                        }
                        if (!readOnly) Row(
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
            if (guide != null) BoardGuideLine(guide)
            if (m != null && m.travelled && held != null) {
                // Narrower than a column and hanging from the finger, so the cards around it and the line stay visible.
                val cardWidth = columnWidth * 0.72f
                BoardCard(
                    held, s, today, lifted = true,
                    modifier = Modifier.offset {
                        val left = (m.finger.x - 24.dp.toPx()).coerceIn(0f, (extent.width - cardWidth.toPx()).coerceAtLeast(0f))
                        IntOffset(left.roundToInt(), (m.finger.y + 4.dp.toPx()).roundToInt())
                    }.width(cardWidth),
                )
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
            if (!readOnly) IconButton({ ui.sheet = Sheet.EditSection(project.id, null) }, Modifier.size(36.dp)) {
                Icon(Icons.Outlined.Add, "Add section", Modifier.size(18.dp), tint = extra.muted)
            }
        }
    }
}

private fun columnKey(section: Section?): String = section?.id ?: "none"

/** A column's cards as listed: the open ones, then the completed ones. */
private class ColumnCards(val sectionId: String?, val open: List<Task>, val done: List<Task>)

/** Where a column's list of cards is on screen. */
private class ColumnSpot(val key: String, val list: LazyListState) {
    var at by mutableStateOf(Offset.Zero)
    var size by mutableStateOf(IntSize.Zero)
}

/** Where a dragged card would land, and its line in the board's box. */
private class BoardGuide(val target: InsertTarget.Task, val x: Float, val width: Float, val y: Float)

/** The line between two cards; it glides within a column and jumps to another. */
@Composable
private fun BoardGuideLine(guide: BoardGuide) {
    val accent = extra.accent
    val spec = if (LocalMotion.current) spring<Float>(dampingRatio = 0.85f, stiffness = 900f) else snap()
    key(guide.target.sectionId) {
        val y by animateFloatAsState(guide.y, spec, label = "board guide y")
        Box(
            Modifier.fillMaxSize().drawBehind {
                val r = 4.dp.toPx()
                // Above the first card there is no room between the cards: keep the whole line inside the board.
                val at = Offset(guide.x + r, y.coerceAtLeast(r))
                drawCircle(accent, r, at)
                drawLine(accent, at, Offset(guide.x + guide.width - 2.dp.toPx(), at.y), strokeWidth = 2.5.dp.toPx(), cap = StrokeCap.Round)
            },
        )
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
        item(key = "day") { TaskGroupHeader(dayTitle(selected, today), count = dayTasks.size.takeIf { it > 0 }) }
        itemsIndexed(dayTasks, key = { _, t -> t.id }) { i, t -> TaskRow(t, s, today, modifier = itemMotion(), first = i == 0, last = i == dayTasks.lastIndex) }
        item(key = "add") { AddTaskRow { ui.sheet = Sheet.QuickAdd(project.id, dueDate = selected) } }
        if (undated.isNotEmpty()) {
            item(key = "nodate") { TaskGroupHeader("No date", count = undated.count { it.completedAt == null }) }
            itemsIndexed(undated, key = { _, t -> "u" + t.id }) { i, t -> TaskRow(t, s, today, modifier = itemMotion(), first = i == 0, last = i == undated.lastIndex) }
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
        else ConfirmDialog(
            "Delete \"${project.name}\"?", goesWith(s.tasksByProject[project.id].orEmpty().size) + "It will be permanently deleted.", "Delete project", onDismiss,
        ) {
            ui.edit { ui.app.actions.deleteProject(project.id) }
        }
        "leave" -> ConfirmDialog("Leave \"${project.name}\"?", "You will no longer see this project.", "Leave", onDismiss) {
            ui.edit { ui.app.actions.leaveProject(project.id) }
        }
    }
}

private fun archive(ui: Ui, project: Project) = ui.edit {
    if (project.archivedAt != null) {
        ui.app.actions.updateProject(project.id) { put("archivedAt", JsonNull) }
        return@edit ui.say("\"${project.name}\" is back.")
    }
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
        item("Comments", Icons.Outlined.ChatBubbleOutline) { ui.sheet = Sheet.ProjectComments(project.id) }
        item("Activity", Icons.Outlined.History) { ui.go(zone.ave.todont.ui.main.Screen.Activity(project.id)) }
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

            if (project.archivedAt == null) item("Add section", Icons.Outlined.Add) { ui.sheet = Sheet.EditSection(project.id, null) }
            // For the inbox the sheet offers only the AI assistants' access.
            item(if (project.isInbox) "AI assistants…" else "Edit project", Icons.Outlined.Edit) { ui.sheet = Sheet.EditProject(project.id) }
            if (!project.isInbox) {
                item(if (member?.favorite == true) "Remove from favorites" else "Add to favorites", if (member?.favorite == true) Icons.Outlined.Star else Icons.Outlined.StarBorder) {
                    ui.edit { ui.app.actions.updateMembership(project.id) { put("favorite", member?.favorite != true) } }
                }
                item("Duplicate project", Icons.Outlined.ContentCopy) { duplicateProject(ui, project) }
            }
            MenuDivider()
            item("Notifications…", Icons.Outlined.NotificationsNone) { ui.sheet = Sheet.ProjectNotify(project.id) }
            val notes = s.projectComments(project.id).size
            item(if (notes > 0) "Comments ($notes)" else "Comments", Icons.Outlined.ChatBubbleOutline) { ui.sheet = Sheet.ProjectComments(project.id) }
            item("Activity", Icons.Outlined.History) { ui.go(zone.ave.todont.ui.main.Screen.Activity(project.id)) }
            if (!project.isInbox) {
                MenuDivider()
                item(if (project.archivedAt != null) "Unarchive" else "Archive", Icons.Outlined.Archive) { archive(ui, project) }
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
                    "This setting is synced to everyone on this project.",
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
