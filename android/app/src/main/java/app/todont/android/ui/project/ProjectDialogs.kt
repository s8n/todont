package app.todont.android.ui.project

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.background
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.DragHandle
import androidx.compose.material.icons.outlined.Group
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import app.todont.android.data.Project
import app.todont.android.data.Section
import app.todont.android.data.Snapshot
import app.todont.android.logic.formatDue
import app.todont.android.logic.localParts
import app.todont.android.logic.orderBetween
import app.todont.android.sync.ActivityEntry
import app.todont.android.ui.common.AccentButton
import app.todont.android.ui.common.ColorDot
import app.todont.android.ui.common.ColorPicker
import app.todont.android.ui.common.GroupHeader
import app.todont.android.ui.common.SheetTitle
import app.todont.android.ui.common.TextPrompt
import app.todont.android.ui.main.LocalUi
import app.todont.android.ui.main.Screen
import app.todont.android.ui.theme.extra
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.put
import sh.calvin.reorderable.ReorderableItem
import sh.calvin.reorderable.rememberReorderableLazyListState

@Composable
fun EditProjectDialog(project: Project?, onDismiss: () -> Unit) {
    val ui = LocalUi.current
    var name by remember { mutableStateOf(project?.name ?: "") }
    var color by remember { mutableStateOf(project?.color ?: "charcoal") }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(if (project == null) "Add project" else "Edit project") },
        confirmButton = {
            TextButton({
                val n = name.trim()
                ui.edit {
                    if (project == null) ui.openProject(ui.app.actions.addProject(n, color))
                    else ui.app.actions.updateProject(project.id) { put("name", n); put("color", color) }
                }
                onDismiss()
            }, enabled = name.isNotBlank()) { Text(if (project == null) "Add" else "Save") }
        },
        dismissButton = { TextButton(onDismiss) { Text("Cancel") } },
        text = {
            Column {
                OutlinedTextField(name, { name = it }, label = { Text("Name") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                Spacer(Modifier.height(16.dp))
                Text("Colour", style = MaterialTheme.typography.labelLarge, color = extra.muted)
                Spacer(Modifier.height(6.dp))
                ColorPicker(color) { color = it }
            }
        },
    )
}

@Composable
fun EditSectionDialog(projectId: String, section: Section?, onDismiss: () -> Unit) {
    val ui = LocalUi.current
    TextPrompt(
        title = if (section == null) "Add section" else "Rename section",
        initial = section?.name ?: "", placeholder = "Section name", confirm = if (section == null) "Add" else "Save",
        onDismiss = onDismiss,
    ) { name ->
        ui.edit {
            if (section == null) ui.app.actions.addSection(projectId, name)
            else ui.app.actions.updateSection(section.id) { put("name", name) }
        }
    }
}

/** Who a project is shared with. Adding and removing people needs the server, so it only works online. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MembersSheet(projectId: String, s: Snapshot, onDismiss: () -> Unit) {
    val ui = LocalUi.current
    val project = s.project(projectId) ?: return
    val owner = project.ownerId == s.userId
    var name by remember { mutableStateOf("") }
    ModalBottomSheet(onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.fillMaxWidth().navigationBarsPadding().imePadding().padding(bottom = 16.dp)) {
            SheetTitle("Members of ${project.name}")
            for (m in s.membersOf(projectId)) {
                val u = s.user(m.userId)
                Row(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    AvatarLetter(u?.name ?: "?")
                    Spacer(Modifier.width(12.dp))
                    Column(Modifier.weight(1f)) {
                        Text((u?.name ?: "Someone") + if (m.userId == s.userId) " (you)" else "", style = MaterialTheme.typography.bodyLarge)
                        if (m.role == "owner") Text("Owner", style = MaterialTheme.typography.bodySmall, color = extra.muted)
                    }
                    if (m.role != "owner" && (owner || m.userId == s.userId)) {
                        TextButton({
                            ui.online {
                                ui.app.api.removeMember(projectId, m.userId)
                                ui.app.sync.syncNow()
                                if (m.userId == s.userId) onDismiss()
                            }
                        }) { Text(if (m.userId == s.userId) "Leave" else "Remove", color = extra.danger) }
                    }
                }
            }
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                OutlinedTextField(
                    name, { name = it }, label = { Text("Account name") }, singleLine = true, modifier = Modifier.weight(1f),
                )
                Spacer(Modifier.width(8.dp))
                AccentButton("Add", {
                    val n = name.trim()
                    ui.online {
                        ui.app.api.addMember(projectId, n)
                        name = ""
                        ui.app.sync.syncNow()
                    }
                }, enabled = name.isNotBlank())
            }
            Text(
                "Add someone by the name of their account on this server.",
                style = MaterialTheme.typography.bodySmall, color = extra.muted, modifier = Modifier.padding(horizontal = 20.dp),
            )
        }
    }
}

private fun describe(e: ActivityEntry, s: Snapshot): String {
    val who = if (e.userId == s.userId) "You" else s.user(e.userId)?.name ?: "Someone"
    val what = when (e.kind) {
        "task.added" -> "added"
        "task.completed" -> "completed"
        "task.uncompleted" -> "reopened"
        "task.deleted" -> "deleted"
        "task.restored" -> "restored"
        "task.moved" -> "moved"
        "task.updated" -> "changed"
        "task.assigned" -> "assigned"
        "comment.added" -> "commented on"
        "section.added" -> "added section"
        "section.deleted" -> "deleted section"
        "project.added" -> "created project"
        "project.archived" -> "archived project"
        "project.unarchived" -> "unarchived project"
        "member.left" -> "left the project"
        else -> e.kind
    }
    return "$who $what ${e.title}".trim()
}

/** The project's activity log, fetched from the server page by page. */
@Composable
fun ActivityScreen(projectId: String?, s: Snapshot) {
    val ui = LocalUi.current
    var entries by remember { mutableStateOf<List<ActivityEntry>>(emptyList()) }
    var more by remember { mutableStateOf(false) }
    var state by remember { mutableStateOf("loading") }
    suspend fun load(before: Long?) {
        try {
            val (list, hasMore) = ui.app.api.activity(projectId, before)
            entries = if (before == null) list else entries + list
            more = hasMore
            state = "ok"
        } catch (e: Exception) {
            state = "error"
        }
    }
    LaunchedEffect(projectId) { load(null) }
    val today = s.today()
    when {
        state == "loading" -> EmptyState("Loading…", "")
        state == "error" && entries.isEmpty() -> EmptyState("Couldn't reach the server.", "The activity log is only kept there.")
        entries.isEmpty() -> EmptyState("Nothing has happened here yet.", "")
        else -> LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 32.dp)) {
            val groups = entries.groupBy { localParts(null, it.at).date }
            for ((day, list) in groups) {
                item(key = "d$day") { GroupHeader(formatDue(day, today)) }
                items(list, key = { it.id }) { e ->
                    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)) {
                        Text(localParts(null, e.at).time, style = MaterialTheme.typography.bodySmall, color = extra.muted, modifier = Modifier.width(48.dp).padding(top = 2.dp))
                        Column {
                            Text(describe(e, s), style = MaterialTheme.typography.bodyMedium)
                            if (projectId == null) s.project(e.projectId)?.let { Text(it.name, style = MaterialTheme.typography.bodySmall, color = extra.muted) }
                        }
                    }
                }
            }
            if (more) item(key = "more") {
                TextButton({ ui.online { load(entries.lastOrNull()?.id) } }, Modifier.padding(horizontal = 8.dp)) { Text("Show earlier") }
            }
        }
    }
}

/** Reorder projects by dragging, and bring archived ones back. */
@Composable
fun ManageProjectsScreen(s: Snapshot) {
    val ui = LocalUi.current
    val base = remember(s) { s.projects.filter { !it.isInbox } }
    var list by remember(base) { mutableStateOf(base) }
    val listState = rememberLazyListState()
    val reorder = rememberReorderableLazyListState(listState) { from, to ->
        // The header sits at index 0, so project rows start at 1.
        val a = from.index - 1
        val b = to.index - 1
        if (a in list.indices && b in list.indices) list = list.toMutableList().apply { add(b, removeAt(a)) }
    }
    LazyColumn(Modifier.fillMaxSize(), state = listState, contentPadding = PaddingValues(bottom = 32.dp)) {
        item(key = "head") {
            Text(
                "Hold a project and drag it to change the order in the menu.",
                style = MaterialTheme.typography.bodySmall, color = extra.muted, modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
            )
        }
        items(list, key = { it.id }) { p ->
            ReorderableItem(reorder, key = p.id) { dragging ->
                Row(
                    Modifier.fillMaxWidth()
                        .then(if (dragging) Modifier.shadow(6.dp).background(extra.raised) else Modifier)
                        .clickable { ui.openProject(p.id) }
                        .longPressDraggableHandle(onDragStopped = {
                            val i = list.indexOfFirst { it.id == p.id }
                            val before = list.getOrNull(i - 1)?.let { s.myMembers[it.id]?.sortOrder }
                            val after = list.getOrNull(i + 1)?.let { s.myMembers[it.id]?.sortOrder }
                            if (base.indexOfFirst { it.id == p.id } != i) {
                                ui.edit { ui.app.actions.updateMembership(p.id) { put("sortOrder", orderBetween(before, after)) } }
                            }
                        })
                        .padding(horizontal = 20.dp, vertical = 14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    ColorDot(p.color)
                    Spacer(Modifier.width(14.dp))
                    Text(p.name, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    if (s.isShared(p.id)) Icon(Icons.Outlined.Group, "Shared", Modifier.size(16.dp), tint = extra.muted)
                    Spacer(Modifier.width(12.dp))
                    Icon(Icons.Outlined.DragHandle, null, Modifier.size(18.dp), tint = extra.muted)
                }
            }
        }
        if (s.archivedProjects.isNotEmpty()) {
            item(key = "arch") { GroupHeader("Archived") }
            items(s.archivedProjects, key = { "a" + it.id }) { p ->
                Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    ColorDot(p.color)
                    Spacer(Modifier.width(14.dp))
                    Text(p.name, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge, color = extra.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    TextButton({ ui.edit { ui.app.actions.updateProject(p.id) { put("archivedAt", JsonNull) } } }) { Text("Unarchive") }
                }
            }
        }
    }
}
