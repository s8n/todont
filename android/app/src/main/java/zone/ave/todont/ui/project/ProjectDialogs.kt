package zone.ave.todont.ui.project

import androidx.compose.runtime.key
import zone.ave.todont.ui.task.CommentBox
import zone.ave.todont.ui.task.CommentRow
import androidx.compose.ui.text.input.KeyboardCapitalization
import zone.ave.todont.logic.plainText
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.outlined.ExpandLess
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.ui.draw.clip
import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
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
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import zone.ave.todont.data.Project
import zone.ave.todont.data.Section
import zone.ave.todont.data.Snapshot
import zone.ave.todont.logic.formatDue
import zone.ave.todont.logic.localParts
import zone.ave.todont.logic.placeOrders
import zone.ave.todont.sync.ActivityEntry
import zone.ave.todont.ui.common.AccentButton
import zone.ave.todont.ui.common.Avatar
import zone.ave.todont.ui.common.EmptyState
import zone.ave.todont.ui.common.ColorDot
import zone.ave.todont.ui.common.ColorPicker
import zone.ave.todont.ui.common.GroupHeader
import zone.ave.todont.ui.common.Segmented
import zone.ave.todont.ui.common.SheetTitle
import zone.ave.todont.ui.common.TextPrompt
import zone.ave.todont.ui.main.LocalUi
import zone.ave.todont.ui.main.Screen
import zone.ave.todont.ui.theme.extra
import kotlinx.coroutines.delay
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.put
import sh.calvin.reorderable.ReorderableItem
import sh.calvin.reorderable.rememberReorderableLazyListState

private val ACCESS_OPTIONS = listOf("none" to "No access", "ro" to "Read only", "rw" to "Read and write")

private val LAYOUT_OPTIONS = listOf("list" to "List", "board" to "Board", "calendar" to "Calendar")

/** Add a project, or edit one: name, color and layout, as in the web app's "New project". */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun EditProjectDialog(project: Project?, onDismiss: () -> Unit) {
    val ui = LocalUi.current
    var name by remember { mutableStateOf(TextFieldValue(project?.name ?: "", TextRange((project?.name ?: "").length))) }
    var description by remember { mutableStateOf(project?.description ?: "") }
    var color by remember { mutableStateOf(project?.color ?: "charcoal") }
    var view by remember { mutableStateOf(project?.view ?: "list") }
    val access0 = project?.let { ui.app.repo.snapshot.myMembers[it.id]?.mcpAccess } ?: "rw"
    var access by remember { mutableStateOf(access0) }
    val inbox = project?.isInbox == true
    // Open from the start for the inbox, where it is all there is to set.
    var showAccess by remember { mutableStateOf(inbox) }
    val focus = remember { FocusRequester() }
    val keyboard = LocalSoftwareKeyboardController.current
    // The field is not there to take focus until the sheet has been laid out.
    LaunchedEffect(Unit) {
        repeat(10) {
            if (runCatching { focus.requestFocus() }.isSuccess) { keyboard?.show(); return@LaunchedEffect }
            delay(50)
        }
    }
    fun save() {
        val n = name.text.trim()
        if (n.isEmpty()) return
        ui.edit {
            val id = if (project == null) ui.app.actions.addProject(n, color, view).also {
                if (description.isNotBlank()) ui.app.actions.updateProject(it) { put("description", description.trim()) }
                ui.openProject(it)
            }
            else project.id.also {
                // The inbox keeps its name, color and layout here: only the assistants' access is its own to set.
                if (!inbox && (n != project.name || color != project.color || view != project.view || description.trim() != project.description)) ui.app.actions.updateProject(it) {
                    if (n != project.name) put("name", n)
                    if (color != project.color) put("color", color)
                    if (view != project.view) put("view", view)
                    if (description.trim() != project.description) put("description", description.trim())
                }
            }
            // The member's own row, so this changes nothing for anyone else in the project.
            if (access != access0) ui.app.actions.updateMembership(id) { put("mcpAccess", access) }
        }
        onDismiss()
    }
    @Composable
    fun label(text: String) =
        Text(text, style = MaterialTheme.typography.labelLarge, color = extra.muted, modifier = Modifier.padding(start = 4.dp, top = 18.dp, bottom = 6.dp))

    ModalBottomSheet(onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).navigationBarsPadding().imePadding().padding(start = 16.dp, end = 16.dp, bottom = 16.dp)) {
            Text(if (project == null) "New project" else "Edit project", style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(start = 4.dp, bottom = 12.dp))
            OutlinedTextField(
                name, { name = it }, label = { Text("Name") }, placeholder = { Text("shopping list") }, singleLine = true,
                enabled = project?.isInbox != true,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { save() }),
                modifier = Modifier.fillMaxWidth().focusRequester(focus),
            )
            if (!inbox) {
                OutlinedTextField(
                    description, { description = it }, label = { Text("Description") }, maxLines = 4,
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                    modifier = Modifier.fillMaxWidth().padding(top = 8.dp),
                )
                label("Color")
                ColorPicker(color) { color = it }
                label("Layout")
                Segmented(LAYOUT_OPTIONS, view) { view = it }
                if (project != null && ui.app.repo.snapshot.isShared(project.id)) {
                    Text(
                        "The layout is the same for every member.",
                        style = MaterialTheme.typography.bodySmall, color = extra.muted, modifier = Modifier.padding(start = 4.dp, top = 6.dp),
                    )
                }
            }
            // Folded away by default: most people never need it.
            Row(
                Modifier.fillMaxWidth().padding(top = 14.dp).clip(RoundedCornerShape(10.dp))
                    .clickable(onClickLabel = if (showAccess) "Hide" else "Show") { showAccess = !showAccess }
                    .padding(start = 4.dp, end = 4.dp).heightIn(min = 44.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text("AI assistants", style = MaterialTheme.typography.labelLarge, color = extra.muted, modifier = Modifier.weight(1f))
                Text(ACCESS_OPTIONS.first { it.first == access }.second, style = MaterialTheme.typography.bodyMedium, color = extra.muted)
                Icon(if (showAccess) Icons.Outlined.ExpandLess else Icons.Outlined.ExpandMore, null, Modifier.padding(start = 6.dp).size(20.dp), tint = extra.muted)
            }
            if (showAccess) {
                Segmented(ACCESS_OPTIONS, access) { access = it }
                Text(
                    "What AI assistants connected to your account (MCP) can do in this project. Only affects you.",
                    style = MaterialTheme.typography.bodySmall, color = extra.muted, modifier = Modifier.padding(start = 4.dp, top = 6.dp),
                )
            }
            Row(Modifier.fillMaxWidth().padding(top = 20.dp), horizontalArrangement = Arrangement.End, verticalAlignment = Alignment.CenterVertically) {
                TextButton(onDismiss) { Text("Cancel") }
                Spacer(Modifier.width(8.dp))
                AccentButton(if (project == null) "Add project" else "Save", { save() }, enabled = name.text.isNotBlank())
            }
        }
    }
}

@Composable
fun EditSectionDialog(projectId: String, section: Section?, sortOrder: Double? = null, onDismiss: () -> Unit) {
    val ui = LocalUi.current
    TextPrompt(
        title = if (section == null) "Add section" else "Rename section",
        initial = section?.name ?: "", placeholder = "Section name", confirm = if (section == null) "Add" else "Save",
        onDismiss = onDismiss,
    ) { name ->
        ui.edit {
            if (section == null) ui.app.actions.addSection(projectId, name, sortOrder)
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
                    Avatar(u)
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

/** Notes about the whole project, seen by all its members. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ProjectCommentsSheet(projectId: String, s: Snapshot, today: String, onDismiss: () -> Unit) {
    val ui = LocalUi.current
    val project = s.project(projectId) ?: return
    val comments = s.projectComments(projectId)
    ModalBottomSheet(onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), containerColor = MaterialTheme.colorScheme.background) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).navigationBarsPadding().imePadding().padding(bottom = 24.dp)) {
            SheetTitle("Comments on ${project.name}")
            if (comments.isEmpty()) Text(
                "Notes about the whole project go here.",
                style = MaterialTheme.typography.bodyMedium, color = extra.muted, modifier = Modifier.padding(horizontal = 20.dp),
            )
            for (c in comments) key(c.id) { CommentRow(c, s, today) }
            CommentBox(projectId) { text, file -> ui.app.actions.addProjectComment(projectId, text, file) }
        }
    }
}

/** An entry in words: who, what they did, and to what. The same as on the web. */
internal fun describeActivity(e: ActivityEntry, s: Snapshot): Triple<String, String, String> {
    val who = if (e.userId == s.userId) "You" else s.user(e.userId)?.name ?: "Someone"
    val more = e.extra as? JsonObject
    fun name(key: String) = s.user((more?.get(key) as? JsonPrimitive)?.contentOrNull)?.name ?: "someone"
    val title = plainText(e.title)
    return when (e.kind) {
        "task.added" -> Triple(who, "added", title)
        "task.completed" -> Triple(who, "completed", title)
        "task.uncompleted" -> Triple(who, "reopened", title)
        "task.deleted" -> Triple(who, "deleted", title)
        "task.restored" -> Triple(who, "restored", title)
        "task.moved" -> Triple(who, "moved", title)
        "task.updated" -> Triple(who, if (more?.get("oldTitle") != null) "renamed" else if (more?.containsKey("dueDate") == true) "rescheduled" else "changed", title)
        "task.assigned" -> Triple(who, "assigned", "$title to ${name("assigneeId")}")
        "comment.added" -> Triple(who, "commented on", title)
        "section.added" -> Triple(who, "added the section", title)
        "section.deleted" -> Triple(who, "deleted the section", title)
        "section.restored" -> Triple(who, "brought back the section", title)
        "project.added" -> Triple(who, "created the project", title)
        "project.deleted" -> Triple(who, "deleted the project", title)
        "project.archived" -> Triple(who, "archived the project", title)
        "project.unarchived" -> Triple(who, "unarchived the project", title)
        "member.added" -> Triple(who, "added", "${name("userId")} to $title")
        "member.removed" -> Triple(who, "removed", "${name("userId")} from $title")
        "member.left" -> Triple(who, "left", "the project")
        else -> Triple(who, e.kind, title)
    }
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
                    val live = s.task(e.taskId)
                    Row(
                        Modifier.fillMaxWidth().then(if (live != null) Modifier.clickable { ui.openTask = live.id } else Modifier).padding(horizontal = 16.dp, vertical = 8.dp),
                    ) {
                        Text(localParts(null, e.at).time, style = MaterialTheme.typography.bodySmall, color = extra.muted, modifier = Modifier.width(52.dp).padding(top = 2.dp))
                        Column(Modifier.weight(1f)) {
                            Text(describeActivity(e, s).toList().joinToString(" ").trim(), style = MaterialTheme.typography.bodyMedium)
                            if (projectId == null) s.project(e.projectId)?.let { Text(it.name, style = MaterialTheme.typography.bodySmall, color = extra.muted) }
                        }
                        if (e.kind == "task.deleted" && e.taskId != null && e.taskDeletedAt != null && live == null) TextButton({
                            ui.edit {
                                val done = ui.app.actions.restore(e.taskId)
                                if (done.errors.isNotEmpty()) return@edit ui.say(done.errors.first())
                                entries = entries.map { if (it.taskId == e.taskId) it.copy(taskDeletedAt = null) else it }
                                ui.say("Restored \"${plainText(e.title)}\"")
                            }
                        }) { Text("Restore") }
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
                            if (base.indexOfFirst { it.id == p.id } != i) {
                                val others = list.filter { it.id != p.id }.map { it.id to (s.myMembers[it.id]?.sortOrder ?: 0.0) }
                                ui.edit { ui.app.actions.reorderProjects(placeOrders(others, p.id, i)) }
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
                Row(Modifier.fillMaxWidth().clickable { ui.openProject(p.id) }.padding(start = 20.dp, end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    ColorDot(p.color)
                    Spacer(Modifier.width(14.dp))
                    Text(p.name, Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge, color = extra.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    TextButton({ ui.edit { ui.app.actions.updateProject(p.id) { put("archivedAt", JsonNull) } } }) { Text("Unarchive") }
                }
            }
        }
    }
}
