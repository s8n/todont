package zone.ave.todont.ui.views

import androidx.compose.foundation.background
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.ui.draw.shadow
import sh.calvin.reorderable.ReorderableItem
import sh.calvin.reorderable.rememberReorderableLazyListState
import zone.ave.todont.logic.placeOrders
import zone.ave.todont.ui.common.itemMotion
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Inbox
import androidx.compose.material.icons.outlined.Star
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import zone.ave.todont.data.Filter
import zone.ave.todont.data.Label
import zone.ave.todont.data.Snapshot
import zone.ave.todont.data.Task
import zone.ave.todont.logic.FilterError
import zone.ave.todont.logic.addDays
import zone.ave.todont.logic.dayLong
import zone.ave.todont.logic.filterError
import zone.ave.todont.logic.formatDue
import zone.ave.todont.logic.monthShort
import zone.ave.todont.logic.parseFilter
import zone.ave.todont.logic.parts
import zone.ave.todont.logic.plainText
import zone.ave.todont.logic.weekday
import zone.ave.todont.ui.common.ColorDot
import zone.ave.todont.ui.common.ColorPicker
import zone.ave.todont.ui.common.ConfirmDialog
import zone.ave.todont.ui.common.GroupHeader
import zone.ave.todont.ui.common.TaskRow
import zone.ave.todont.ui.main.LocalUi
import zone.ave.todont.ui.main.Screen
import zone.ave.todont.ui.main.Sheet
import zone.ave.todont.ui.common.AddTaskRow
import zone.ave.todont.ui.common.TaskGroupHeader
import androidx.compose.foundation.lazy.itemsIndexed
import zone.ave.todont.ui.common.EmptyState
import zone.ave.todont.ui.theme.extra
import kotlinx.serialization.json.put

/** By time of day (untimed last), then priority, then the order they have in their project. */
private val byDay: Comparator<Task> =
    compareBy<Task> { it.dueDate }.thenBy { it.dueTime ?: "99:99" }.thenBy { it.priority }.thenBy { it.sortOrder }

private fun LazyListScope.tasks(list: List<Task>, s: Snapshot, today: String, prefix: String = "") {
    itemsIndexed(list, key = { _, t -> prefix + t.id }) { i, t ->
        TaskRow(t, s, today, modifier = itemMotion(), showProject = true, first = i == 0, last = i == list.lastIndex)
    }
}

/** Tasks to show in a cross-project view: open ones, plus any just completed so their strike-through can be seen. */
@Composable
private fun shown(s: Snapshot): List<Task> {
    val lingering = LocalUi.current.lingering.keys.toSet()
    return remember(s, lingering) { s.liveTasks.filter { it.completedAt == null || it.id in lingering } }
}

@Composable
fun TodayScreen(s: Snapshot, today: String) {
    val ui = LocalUi.current
    val all = shown(s)
    val overdue = remember(all, today) { all.filter { it.dueDate != null && it.dueDate < today }.sortedWith(byDay) }
    val due = remember(all, today) { all.filter { it.dueDate == today }.sortedWith(byDay) }
    if (overdue.isEmpty() && due.isEmpty()) {
        EmptyState("Nothing due today.", "Tap + to add a task.")
        return
    }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 96.dp)) {
        if (overdue.isNotEmpty()) {
            item(key = "h-overdue") {
                TaskGroupHeader("Overdue", count = overdue.size) {
                    TextButton({
                        // Recurring tasks keep their rule; only the day moves.
                        val ids = overdue.filter { it.completedAt == null }.map { it.id }.toSet()
                        ui.act("Overdue tasks moved to today", clearSelection = false) {
                            ui.app.actions.updateAll(ids) { put("dueDate", today) }
                        }
                    }) { Text("Move to today", style = MaterialTheme.typography.bodyLarge, color = extra.muted) }
                }
            }
            tasks(overdue, s, today)
        }
        if (due.isNotEmpty()) {
            item(key = "h-today") { TaskGroupHeader(dayTitle(today, today), count = due.size) }
            tasks(due, s, today)
        }
    }
}

fun dayTitle(date: String, today: String): String {
    val p = parts(date)
    val day = "${p.d} ${monthShort(p.m)}"
    return when (date) {
        today -> "$day, today"
        addDays(today, 1) -> "$day, tomorrow"
        else -> "$day, ${dayLong(weekday(date))}"
    }
}

@Composable
fun UpcomingScreen(s: Snapshot, today: String) {
    val ui = LocalUi.current
    val all = shown(s)
    val overdue = remember(all, today) { all.filter { it.dueDate != null && it.dueDate < today }.sortedWith(byDay) }
    val byDate = remember(all, today) { all.filter { it.dueDate != null && it.dueDate >= today }.groupBy { it.dueDate!! } }
    // The next two weeks day by day, empty days included, then whatever lies further out.
    val days = remember(byDate, today) {
        val near = (0 until 14).map { addDays(today, it) }
        near + byDate.keys.filter { it > near.last() }.sorted()
    }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 96.dp)) {
        if (overdue.isNotEmpty()) {
            item(key = "h-overdue") { TaskGroupHeader("Overdue", count = overdue.size) }
            tasks(overdue, s, today, "o")
        }
        for (day in days) {
            val list = byDate[day].orEmpty().sortedWith(byDay)
            item(key = "h$day") { TaskGroupHeader(dayTitle(day, today), count = list.size.takeIf { it > 0 }) }
            tasks(list, s, today)
            item(key = "a$day") { AddTaskRow { ui.sheet = Sheet.QuickAdd(null, dueDate = day) } }
        }
    }
}

@Composable
fun SearchScreen(s: Snapshot, today: String) {
    val ui = LocalUi.current
    var query by rememberSaveable { mutableStateOf("") }
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }
    val q = query.trim().lowercase()
    val projects = remember(s, q) { if (q.isEmpty()) emptyList() else (s.projects + s.archivedProjects).filter { it.name.lowercase().contains(q) } }
    val labels = remember(s, q) { if (q.isEmpty()) emptyList() else s.labelNames.filter { it.lowercase().contains(q.removePrefix("@")) } }
    val found = remember(s, q) {
        if (q.isEmpty()) emptyList()
        else s.allTasks.filter {
            plainText(it.title).lowercase().contains(q) || it.title.lowercase().contains(q) || it.description.lowercase().contains(q) ||
                it.labels.any { l -> l.lowercase().contains(q.removePrefix("@")) }
        }.sortedWith(compareBy<Task> { it.completedAt != null }.thenBy { it.dueDate ?: "9999" }).take(200)
    }
    Column(Modifier.fillMaxSize()) {
        OutlinedTextField(
            query, { query = it }, placeholder = { Text("Tasks, descriptions, projects, labels") }, singleLine = true,
            modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp).focusRequester(focus),
        )
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 96.dp)) {
            if (projects.isNotEmpty()) {
                item(key = "hp") { GroupHeader("Projects") }
                items(projects, key = { "p" + it.id }) { p ->
                    NameRow(p.name, { ui.go(Screen.Project(p.id)) }, trailing = if (p.archivedAt != null) "Archived" else null) {
                        if (p.isInbox) Icon(Icons.Outlined.Inbox, null, Modifier.size(16.dp), tint = extra.muted) else ColorDot(p.color)
                    }
                }
            }
            if (labels.isNotEmpty()) {
                item(key = "hl") { GroupHeader("Labels") }
                items(labels, key = { "l$it" }) { l ->
                    NameRow("@$l", { ui.go(Screen.LabelView(l)) }) { ColorDot(s.labels.firstOrNull { it.name == l }?.color) }
                }
            }
            if (found.isNotEmpty()) {
                item(key = "ht") { TaskGroupHeader("Tasks", count = found.size) }
                tasks(found, s, today)
            } else if (q.isNotEmpty() && projects.isEmpty() && labels.isEmpty()) {
                item { EmptyState("Nothing matches \"$query\".", "") }
            }
        }
    }
}

@Composable
private fun NameRow(name: String, onClick: () -> Unit, trailing: String? = null, starred: Boolean = false, modifier: Modifier = Modifier, leading: @Composable () -> Unit) {
    Row(modifier.fillMaxWidth().heightIn(min = 50.dp).clickable(onClick = onClick).padding(horizontal = 20.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        leading()
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            Text(name, style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (trailing != null) Text(trailing, style = MaterialTheme.typography.bodySmall, color = extra.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        if (starred) Icon(Icons.Outlined.Star, "Favorite", Modifier.size(16.dp), tint = extra.accentText)
    }
}

/** Filters & Labels: both lists, each with an add button. */
@Composable
fun FiltersScreen(s: Snapshot) {
    val ui = LocalUi.current
    var filters by remember(s.filters) { mutableStateOf(s.filters) }
    var labels by remember(s.labels) { mutableStateOf(s.labels) }
    val listState = rememberLazyListState()
    // Hold and drag, as with projects. Each list keeps to itself; labels without a row have no place of their own yet.
    val reorder = rememberReorderableLazyListState(listState) { from, to ->
        val a = from.key.toString()
        val b = to.key.toString()
        val f = filters.indexOfFirst { "f" + it.id == a } to filters.indexOfFirst { "f" + it.id == b }
        val l = labels.indexOfFirst { "l" + it.name == a } to labels.indexOfFirst { "l" + it.name == b }
        if (f.first >= 0 && f.second >= 0) filters = filters.toMutableList().apply { add(f.second, removeAt(f.first)) }
        if (l.first >= 0 && l.second >= 0) labels = labels.toMutableList().apply { add(l.second, removeAt(l.first)) }
    }
    LazyColumn(Modifier.fillMaxSize(), state = listState, contentPadding = PaddingValues(bottom = 96.dp)) {
        item(key = "hf") {
            GroupHeader("Filters") { IconButton({ ui.sheet = Sheet.EditFilter(null) }) { Icon(Icons.Outlined.Add, "Add filter", tint = extra.muted) } }
        }
        if (s.filters.isEmpty()) item(key = "nf") {
            Text(
                "A filter is a saved search, for example \"p1 & today\" or \"@waiting & #work\".",
                style = MaterialTheme.typography.bodySmall, color = extra.muted, modifier = Modifier.padding(horizontal = 20.dp, vertical = 4.dp),
            )
        }
        items(filters, key = { "f" + it.id }) { f ->
            ReorderableItem(reorder, key = "f" + f.id) { dragging ->
                val drag = Modifier.longPressDraggableHandle(onDragStopped = {
                    val i = filters.indexOfFirst { it.id == f.id }
                    if (i != s.filters.indexOfFirst { it.id == f.id }) {
                        val others = filters.filter { it.id != f.id }.map { it.id to it.sortOrder }
                        ui.edit { ui.app.actions.reorderOwned("filters", placeOrders(others, f.id, i)) }
                    }
                })
                NameRow(f.name, { ui.go(Screen.FilterView(f.id)) }, trailing = f.query, starred = f.favorite, modifier = drag.then(lifted(dragging))) { ColorDot(f.color) }
            }
        }
        item(key = "hl") {
            GroupHeader("Labels") { IconButton({ ui.sheet = Sheet.EditLabel(null) }) { Icon(Icons.Outlined.Add, "Add label", tint = extra.muted) } }
        }
        if (s.labelNames.isEmpty()) item(key = "nl") {
            Text(
                "Labels are added to tasks with @name.",
                style = MaterialTheme.typography.bodySmall, color = extra.muted, modifier = Modifier.padding(horizontal = 20.dp, vertical = 4.dp),
            )
        }
        items(labels, key = { "l" + it.name }) { l ->
            ReorderableItem(reorder, key = "l" + l.name) { dragging ->
                val drag = Modifier.longPressDraggableHandle(onDragStopped = {
                    val i = labels.indexOfFirst { it.id == l.id }
                    if (i != s.labels.indexOfFirst { it.id == l.id }) {
                        val others = labels.filter { it.id != l.id }.map { it.id to it.sortOrder }
                        ui.edit { ui.app.actions.reorderOwned("labels", placeOrders(others, l.id, i)) }
                    }
                })
                LabelRow(l.name, l, s, drag.then(lifted(dragging)))
            }
        }
        items(s.labelNames.filter { n -> s.labels.none { it.name == n } }, key = { "l$it" }) { LabelRow(it, null, s) }
    }
}

@Composable
private fun lifted(dragging: Boolean): Modifier = if (dragging) Modifier.shadow(6.dp).background(extra.raised) else Modifier

@Composable
private fun LabelRow(name: String, row: Label?, s: Snapshot, modifier: Modifier = Modifier) {
    val ui = LocalUi.current
    val n = s.openTasks.count { name in it.labels }
    NameRow("@$name", { ui.go(Screen.LabelView(name)) }, trailing = if (n == 1) "1 task" else "$n tasks", starred = row?.favorite == true, modifier = modifier) { ColorDot(row?.color) }
}

/** A saved filter's results. Each comma-separated part of the query is its own section. */
@Composable
fun FilterScreen(filterId: String, s: Snapshot, today: String) {
    val filter = s.filters.firstOrNull { it.id == filterId } ?: return
    val all = shown(s)
    val result = remember(filter.query, all, today) {
        try {
            val ctx = s.filterContext(today)
            Result.success(parseFilter(filter.query).map { g -> g.text to all.filter { g.test(it, ctx) }.sortedWith(byDay) })
        } catch (e: FilterError) {
            Result.failure(e)
        }
    }
    val groups = result.getOrNull()
    if (groups == null) {
        EmptyState("This filter does not work.", result.exceptionOrNull()?.message ?: "")
        return
    }
    if (groups.all { it.second.isEmpty() }) {
        EmptyState("No tasks match.", filter.query)
        return
    }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 96.dp)) {
        groups.forEachIndexed { i, (text, list) ->
            if (groups.size > 1) item(key = "h$i") { TaskGroupHeader(text, count = list.size) }
            // A task can match several groups, so keys carry the group.
            tasks(list, s, today, "$i:")
        }
    }
}

@Composable
fun LabelScreen(name: String, s: Snapshot, today: String) {
    val all = shown(s)
    val list = remember(all, name) { all.filter { name in it.labels }.sortedWith(byDay) }
    if (list.isEmpty()) {
        EmptyState("No open tasks with @$name.", "")
        return
    }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 96.dp)) { tasks(list, s, today) }
}

@Composable
fun EditFilterDialog(filter: Filter?, onDismiss: () -> Unit) {
    val ui = LocalUi.current
    var name by remember { mutableStateOf(filter?.name ?: "") }
    var query by remember { mutableStateOf(filter?.query ?: "") }
    var color by remember { mutableStateOf(filter?.color ?: "charcoal") }
    var favorite by remember { mutableStateOf(filter?.favorite ?: false) }
    var deleting by remember { mutableStateOf(false) }
    if (deleting && filter != null) {
        ConfirmDialog("Delete \"${filter.name}\"?", "It will be permanently deleted. Tasks are not affected.", "Delete filter", { deleting = false }) {
            ui.edit { ui.app.actions.deleteFilter(filter.id) }
            onDismiss()
        }
    }
    val error = remember(query) { if (query.isBlank()) null else filterError(query) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(if (filter == null) "Add filter" else "Edit filter") },
        confirmButton = {
            TextButton({
                ui.edit {
                    ui.app.actions.saveFilter(filter?.id, name.trim(), query.trim(), color)
                    if (filter != null && favorite != filter.favorite) {
                        ui.app.repo.submit(listOf(zone.ave.todont.data.Op("put", "filters", filter.id, kotlinx.serialization.json.buildJsonObject { put("favorite", favorite) })))
                    }
                }
                onDismiss()
            }, enabled = name.isNotBlank() && query.isNotBlank() && error == null) { Text("Save") }
        },
        dismissButton = {
            Row {
                if (filter != null) TextButton({ deleting = true }) { Text("Delete", color = extra.danger) }
                TextButton(onDismiss) { Text("Cancel") }
            }
        },
        text = {
            Column {
                OutlinedTextField(name, { name = it }, label = { Text("Name") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                Spacer(Modifier.height(8.dp))
                OutlinedTextField(
                    query, { query = it }, label = { Text("Query") }, isError = error != null,
                    supportingText = { Text(error ?: "For example: p1 & today, (@waiting | @next) & #work, overdue, no date") },
                    modifier = Modifier.fillMaxWidth(),
                )
                Spacer(Modifier.height(8.dp))
                ColorPicker(color) { color = it }
                if (filter != null) Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.clickable { favorite = !favorite }) {
                    Checkbox(favorite, { favorite = it })
                    Text("Show in favorites")
                }
            }
        },
    )
}

@Composable
fun EditLabelDialog(label: Label?, onDismiss: () -> Unit) {
    val ui = LocalUi.current
    var name by remember { mutableStateOf(label?.name ?: "") }
    var color by remember { mutableStateOf(label?.color ?: "charcoal") }
    var favorite by remember { mutableStateOf(label?.favorite ?: false) }
    var deleting by remember { mutableStateOf(false) }
    if (deleting && label != null) {
        ConfirmDialog("Delete \"@${label.name}\"?", "It will be permanently deleted and taken off every task that has it.", "Delete label", { deleting = false }) {
            ui.edit { ui.app.actions.deleteLabel(label.id) }
            ui.back()
            onDismiss()
        }
    }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(if (label == null) "Add label" else "Edit label") },
        confirmButton = {
            TextButton({
                ui.edit {
                    ui.app.actions.saveLabel(label?.id, name.trim().removePrefix("@"), color)
                    if (label != null && favorite != label.favorite) {
                        ui.app.repo.submit(listOf(zone.ave.todont.data.Op("put", "labels", label.id, kotlinx.serialization.json.buildJsonObject { put("favorite", favorite) })))
                    }
                }
                onDismiss()
            }, enabled = name.isNotBlank()) { Text("Save") }
        },
        dismissButton = {
            Row {
                if (label != null) TextButton({ deleting = true }) { Text("Delete", color = extra.danger) }
                TextButton(onDismiss) { Text("Cancel") }
            }
        },
        text = {
            Column {
                OutlinedTextField(
                    name, { name = it }, label = { Text("Name") }, singleLine = true, modifier = Modifier.fillMaxWidth(),
                    supportingText = { if (label != null) Text("Renaming changes it on every task.") },
                )
                Spacer(Modifier.height(8.dp))
                ColorPicker(color) { color = it }
                if (label != null) Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.clickable { favorite = !favorite }) {
                    Checkbox(favorite, { favorite = it })
                    Text("Show in favorites")
                }
            }
        },
    )
}
