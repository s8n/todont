package app.todont.android.ui.project

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ViewList
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Group
import androidx.compose.material.icons.outlined.PersonAdd
import androidx.compose.material.icons.outlined.ViewKanban
import androidx.compose.material.icons.outlined.ChevronRight
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.todont.android.data.Project
import app.todont.android.data.Section
import app.todont.android.data.Snapshot
import app.todont.android.data.Task
import app.todont.android.logic.bySortOrder
import app.todont.android.logic.orderBetween
import app.todont.android.ui.common.ConfirmDialog
import app.todont.android.ui.common.StruckTitle
import app.todont.android.ui.common.TaskCheckbox
import app.todont.android.ui.common.TaskMeta
import app.todont.android.ui.common.TaskRow
import app.todont.android.ui.common.inlineMarkdown
import app.todont.android.ui.main.LocalUi
import app.todont.android.ui.main.Sheet
import app.todont.android.ui.main.Ui
import app.todont.android.ui.theme.extra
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
    val showCompleted = s.myMembers[projectId]?.showCompleted == true
    if (project.view == "board") {
        BoardView(project, s, today, showCompleted)
        return
    }
    // "calendar" has no layout of its own here yet and shows as a list.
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
    LazyColumn(Modifier.fillMaxSize(), state = listState, contentPadding = PaddingValues(bottom = 96.dp)) {
        items(lines, key = { it.key }) { line ->
            ReorderableItem(reorder, key = line.key, enabled = line is Line.Item) { dragging ->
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
}

/**
 * Work out what a drop means. A top-level task takes the section it was
 * dropped into and a position between its new neighbours; a subtask stays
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
fun EmptyState(title: String, hint: String) {
    Column(Modifier.fillMaxSize().padding(32.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Spacer(Modifier.size(64.dp))
        Text(title, style = MaterialTheme.typography.titleMedium)
        Spacer(Modifier.size(4.dp))
        Text(hint, style = MaterialTheme.typography.bodyMedium, color = extra.muted)
    }
}

@Composable
private fun AddTaskRow(onClick: () -> Unit) {
    Row(
        // The plus sits under the checkboxes and the words under the task titles.
        Modifier.fillMaxWidth().clickable(onClick = onClick).padding(start = 17.dp, top = 9.dp, bottom = 9.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.Outlined.Add, null, Modifier.size(18.dp), tint = extra.accentText)
        Spacer(Modifier.width(11.dp))
        Text("Add task", style = MaterialTheme.typography.bodyLarge, color = extra.muted)
    }
}

@Composable
private fun SectionMenu(section: Section, expanded: Boolean, onDismiss: () -> Unit) {
    val ui = LocalUi.current
    var confirm by remember { mutableStateOf(false) }
    DropdownMenu(expanded, onDismiss) {
        DropdownMenuItem({ Text("Add task") }, { onDismiss(); ui.sheet = Sheet.QuickAdd(section.projectId, section.id) })
        DropdownMenuItem({ Text("Rename") }, { onDismiss(); ui.sheet = Sheet.EditSection(section.projectId, section.id) })
        DropdownMenuItem({ Text("Delete", color = extra.danger) }, { onDismiss(); confirm = true })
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
        Column(Modifier.weight(1f).padding(top = 9.dp, bottom = 10.dp, end = 12.dp)) {
            StruckTitle(task.title, task.completedAt != null, MaterialTheme.typography.bodyLarge)
            if (task.description.isNotBlank()) {
                Text(
                    inlineMarkdown(task.description.lineSequence().first { it.isNotBlank() }, clickableLinks = false),
                    style = MaterialTheme.typography.bodyMedium, color = extra.muted, maxLines = 2, overflow = TextOverflow.Ellipsis,
                )
            }
            TaskMeta(task, s, today, showProject = false, Modifier.padding(top = 2.dp))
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
                            items(tasks, key = { it.id }) { t -> BoardCard(t, s, today) }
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

// ---- top bar actions -----------------------------------------------------------

@Composable
fun ProjectActions(project: Project, s: Snapshot) {
    val ui = LocalUi.current
    var menu by remember { mutableStateOf(false) }
    var confirmDelete by remember { mutableStateOf(false) }
    var confirmLeave by remember { mutableStateOf(false) }
    val member = s.myMembers[project.id]
    val owner = project.ownerId == s.userId
    if (!project.isInbox) {
        IconButton({ ui.sheet = Sheet.Members(project.id) }) {
            Icon(if (s.isShared(project.id)) Icons.Outlined.Group else Icons.Outlined.PersonAdd, if (s.isShared(project.id)) "Members" else "Share")
        }
    }
    IconButton({ ui.edit { ui.app.actions.updateProject(project.id) { put("view", if (project.view == "board") "list" else "board") } } }) {
        if (project.view == "board") Icon(Icons.AutoMirrored.Outlined.ViewList, "View as list") else Icon(Icons.Outlined.ViewKanban, "View as board")
    }
    Box {
        IconButton({ menu = true }) { Icon(Icons.Outlined.MoreVert, "Project actions") }
        DropdownMenu(menu, { menu = false }) {
            @Composable
            fun item(text: String, danger: Boolean = false, onClick: () -> Unit) =
                DropdownMenuItem({ Text(text, color = if (danger) extra.danger else MaterialTheme.colorScheme.onSurface) }, { menu = false; onClick() })

            item("Add section") { ui.sheet = Sheet.EditSection(project.id, null) }
            item(if (member?.showCompleted == true) "Hide completed tasks" else "Show completed tasks") {
                ui.edit { ui.app.actions.updateMembership(project.id) { put("showCompleted", member?.showCompleted != true) } }
            }
            HorizontalDivider()
            if (!project.isInbox) {
                item("Edit project") { ui.sheet = Sheet.EditProject(project.id) }
                item(if (member?.favorite == true) "Remove from favourites" else "Add to favourites") {
                    ui.edit { ui.app.actions.updateMembership(project.id) { put("favorite", member?.favorite != true) } }
                }
            }
            item("Activity") { ui.go(app.todont.android.ui.main.Screen.Activity(project.id)) }
            if (!project.isInbox) {
                HorizontalDivider()
                item("Archive") {
                    ui.edit {
                        ui.app.actions.updateProject(project.id) { put("archivedAt", JsonPrimitive(System.currentTimeMillis())) }
                        ui.say("\"${project.name}\" archived. Find it under Projects.")
                    }
                }
                if (owner) item("Delete project", danger = true) { confirmDelete = true }
                else item("Leave project", danger = true) { confirmLeave = true }
            }
        }
    }
    if (confirmDelete) {
        ConfirmDialog(
            "Delete \"${project.name}\"?",
            "All of its sections and tasks are deleted" + (if (s.isShared(project.id)) " for every member." else "."),
            "Delete", { confirmDelete = false },
        ) { ui.edit { ui.app.actions.deleteProject(project.id) } }
    }
    if (confirmLeave) {
        ConfirmDialog("Leave \"${project.name}\"?", "You will no longer see this project.", "Leave", { confirmLeave = false }) {
            ui.edit { ui.app.actions.leaveProject(project.id) }
        }
    }
}

@Composable
fun AvatarLetter(name: String, modifier: Modifier = Modifier) {
    Box(modifier.size(32.dp).clip(CircleShape).background(extra.raised), contentAlignment = Alignment.Center) {
        Text(name.take(1).uppercase(), style = MaterialTheme.typography.titleSmall)
    }
}
