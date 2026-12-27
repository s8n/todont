package zone.ave.todont.ui.main

import zone.ave.todont.ui.project.ProjectCommentsSheet
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import zone.ave.todont.ui.theme.LocalMotion
import androidx.compose.animation.core.tween
import androidx.compose.animation.togetherWith
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.fadeOut
import androidx.compose.animation.fadeIn
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.AnimatedContent
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.DriveFileMove
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.CalendarMonth
import androidx.compose.material.icons.outlined.CalendarToday
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.CloudOff
import androidx.compose.material.icons.outlined.CloudUpload
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.CopyAll
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Flag
import androidx.compose.material.icons.outlined.PlaylistAdd
import androidx.compose.material.icons.outlined.Inbox
import androidx.compose.material.icons.outlined.Menu
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.Tag
import androidx.compose.material.icons.outlined.Today
import androidx.compose.material.icons.outlined.Tune
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import zone.ave.todont.ui.common.ConfirmDialog
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.toSize
import kotlin.math.roundToInt
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import zone.ave.todont.App
import zone.ave.todont.data.Snapshot
import zone.ave.todont.sync.SyncState
import zone.ave.todont.sync.SyncStatus
import zone.ave.todont.ui.common.AppMenu
import zone.ave.todont.ui.common.Avatar
import zone.ave.todont.ui.common.DateSheet
import zone.ave.todont.ui.common.MenuItem
import zone.ave.todont.ui.common.DueChoice
import zone.ave.todont.ui.common.PriorityDialog
import zone.ave.todont.ui.common.ProjectPickerSheet
import zone.ave.todont.ui.project.ActivityScreen
import zone.ave.todont.ui.project.EditProjectDialog
import zone.ave.todont.ui.project.EditSectionDialog
import zone.ave.todont.ui.project.LayoutSheet
import zone.ave.todont.ui.project.ProjectNotifySheet
import zone.ave.todont.ui.project.ManageProjectsScreen
import zone.ave.todont.ui.project.MembersSheet
import zone.ave.todont.ui.project.ProjectActions
import zone.ave.todont.ui.project.ProjectScreen
import zone.ave.todont.ui.quickadd.QuickAddSheet
import zone.ave.todont.ui.settings.PasskeysScreen
import zone.ave.todont.ui.settings.SettingsScreen
import zone.ave.todont.ui.task.TaskDetailSheet
import zone.ave.todont.ui.theme.extra
import zone.ave.todont.ui.theme.projectColor
import zone.ave.todont.ui.views.BrowseScreen
import zone.ave.todont.ui.views.EditFilterDialog
import zone.ave.todont.ui.views.EditLabelDialog
import zone.ave.todont.ui.views.FilterScreen
import zone.ave.todont.ui.views.FiltersScreen
import zone.ave.todont.ui.views.LabelScreen
import zone.ave.todont.ui.views.SearchScreen
import zone.ave.todont.ui.views.TodayScreen
import zone.ave.todont.ui.views.UpcomingScreen

private fun homeScreen(s: Snapshot): Screen = when (val h = s.home) {
    "inbox" -> s.inbox?.let { Screen.Project(it.id) } ?: Screen.Today
    "upcoming" -> Screen.Upcoming
    "today" -> Screen.Today
    else -> if (s.project(h) != null) Screen.Project(h) else Screen.Today
}

/** One tab of the bottom bar. `tint` is a project's own color; null follows the bar's. */
private class Tab(val screen: Screen, val label: String, val icon: ImageVector, val count: Int = 0, val alert: Boolean = false, val tint: Color? = null)

/** The tabs chosen in settings, then Browse. */
private fun tabsOf(s: Snapshot, today: String): List<Tab> = s.tabs.mapNotNull { key ->
    when (key) {
        "inbox" -> s.inbox?.let { Tab(Screen.Project(it.id), "Inbox", Icons.Outlined.Inbox, s.openCounts[it.id] ?: 0) }
        "today" -> {
            val due = s.openTasks.filter { it.dueDate != null && it.dueDate <= today }
            Tab(Screen.Today, "Today", Icons.Outlined.Today, due.size, alert = due.any { it.dueDate!! < today })
        }
        "upcoming" -> Tab(Screen.Upcoming, "Upcoming", Icons.Outlined.CalendarMonth)
        else -> s.project(key)?.let { Tab(Screen.Project(key), it.name, Icons.Outlined.Tag, s.openCounts[key] ?: 0, tint = projectColor(it.color)) }
    }
} + Tab(Screen.Browse, "Browse", Icons.Outlined.Menu)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MainScreen(app: App, openTaskRequest: String?, openProjectRequest: String?, onRequestHandled: () -> Unit) {
    val s by app.repo.state.collectAsStateWithLifecycle()
    val status by app.sync.status.collectAsStateWithLifecycle()
    val pending by app.repo.pending.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    val snackbar = remember { SnackbarHostState() }
    val ui = remember { Ui(app, scope, snackbar) }
    var savedStack by rememberSaveable { mutableStateOf(listOf<String>()) }
    val today = remember(s) { s.today() }

    // The start screen comes from settings, which exist only once the database is loaded.
    val loaded = s.userId.isNotEmpty()
    LaunchedEffect(loaded) {
        if (loaded && ui.stack.isEmpty()) {
            if (savedStack.isNotEmpty()) ui.stack.addAll(savedStack.map { Screen.decode(it) })
            else when (val home = homeScreen(s)) {
                is Screen.Project -> ui.openProject(home.id)
                else -> ui.stack.add(home)
            }
        }
    }
    LaunchedEffect(Unit) { snapshotFlow { ui.stack.toList() }.collect { st -> savedStack = st.map { it.encode() } } }
    // A tapped notification: the task it is about, or for an event without one, its project.
    LaunchedEffect(openTaskRequest, openProjectRequest, loaded) {
        if ((openTaskRequest != null || openProjectRequest != null) && loaded) {
            if (s.task(openTaskRequest) != null) ui.openTask = openTaskRequest
            else if (s.project(openProjectRequest) != null) ui.openProject(openProjectRequest!!)
            onRequestHandled()
        }
    }
    LaunchedEffect(Unit) { app.repo.refused.collect { ui.say("The server refused a change: $it") } }
    // A screen whose subject has gone (project deleted elsewhere) falls back to the previous one.
    val screen = ui.screen
    LaunchedEffect(screen, s) {
        val gone = when (screen) {
            is Screen.Project -> loaded && s.project(screen.id) == null
            is Screen.FilterView -> loaded && s.filters.none { it.id == screen.id }
            else -> false
        }
        if (gone) { if (!ui.back()) ui.go(Screen.Browse, root = true) }
    }

    BackHandler(enabled = ui.selecting || ui.stack.size > 1) { ui.back() }

    CompositionLocalProvider(LocalUi provides ui) {
        Scaffold(
            topBar = {
                if (ui.selecting) SelectionBar(s)
                else TopAppBar(
                    // Always the name of what is on screen; on Browse that is the account.
                    title = {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            if (screen == Screen.Browse) {
                                Avatar(s.me, size = 30.dp)
                                Spacer(Modifier.width(10.dp))
                            }
                            Text(titleOf(screen, s), maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                    },
                    navigationIcon = {
                        if (ui.stack.size > 1) IconButton({ ui.back() }) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, "Back") }
                    },
                    actions = {
                        SyncBadge(status, pending)
                        when (screen) {
                            Screen.Browse -> IconButton({ ui.go(Screen.Settings) }) { Icon(Icons.Outlined.Settings, "Settings") }
                            is Screen.Project -> s.project(screen.id)?.let { ProjectActions(it, s) }
                            is Screen.FilterView -> IconButton({ ui.sheet = Sheet.EditFilter(screen.id) }) { Icon(Icons.Outlined.Tune, "Edit filter") }
                            is Screen.LabelView -> IconButton({
                                val l = s.labels.firstOrNull { it.name == screen.name }
                                if (l != null) ui.sheet = Sheet.EditLabel(l.id)
                                // Only on tasks so far: it gets its row now.
                                else ui.edit {
                                    ui.app.actions.saveLabel(null, screen.name, "charcoal")
                                    ui.sheet = ui.app.repo.snapshot.labels.firstOrNull { it.name == screen.name }?.let { Sheet.EditLabel(it.id) }
                                }
                            }) { Icon(Icons.Outlined.Tune, "Edit label") }
                            else -> {}
                        }
                    },
                    // As tall as the web app's phone header, with its quieter action icons.
                    expandedHeight = 56.dp,
                    colors = TopAppBarDefaults.topAppBarColors(containerColor = MaterialTheme.colorScheme.background, actionIconContentColor = extra.muted),
                )
            },
            bottomBar = {
                val tabs = remember(s, today) { tabsOf(s, today) }
                // Whatever has no tab of its own, or was opened from Browse, keeps Browse lit.
                val current = tabs.firstOrNull { it.screen == ui.stack.firstOrNull() } ?: tabs.last()
                NavigationBar(containerColor = MaterialTheme.colorScheme.surfaceContainer) {
                    for (tab in tabs) {
                        NavigationBarItem(
                            selected = tab == current,
                            onClick = { ui.go(tab.screen, root = true) },
                            icon = {
                                BadgedBox(badge = {
                                    // A plain number beside the icon; red only when something is overdue.
                                    if (tab.count > 0) Badge(
                                        modifier = Modifier.offset(x = 8.dp, y = (-3).dp),
                                        containerColor = Color.Transparent,
                                        // Red when something is overdue; otherwise the same color as the tab's label.
                                        contentColor = if (tab.alert) extra.danger else if (tab == current) extra.accentText else extra.muted,
                                    ) { Text("${tab.count}") }
                                }) { Icon(tab.icon, null, tint = tab.tint ?: LocalContentColor.current) }
                            },
                            label = { Text(tab.label, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                            colors = NavigationBarItemDefaults.colors(
                                selectedIconColor = extra.accentText, indicatorColor = extra.accent.copy(alpha = 0.16f),
                                selectedTextColor = extra.accentText,
                                unselectedIconColor = extra.muted, unselectedTextColor = extra.muted,
                            ),
                        )
                    }
                }
            },
            snackbarHost = { SnackbarHost(snackbar) },
            floatingActionButton = {
                // A board has "Add task" at the foot of every column, where the button would sit on top of it.
                val board = screen is Screen.Project && s.project(screen.id)?.view == "board"
                // An archived project is read-only, so there is nothing to add to it.
                val archived = screen is Screen.Project && s.project(screen.id)?.archivedAt != null
                if (!ui.selecting && !board && !archived && screen != Screen.Settings && screen != Screen.Passkeys && screen !is Screen.Activity && screen != Screen.Projects) {
                    // Where a list takes it, the button can also be dragged into the list to say where the new task goes.
                    val dropHandler = ui.fabDropHandler
                    var rest by remember { mutableStateOf(Rect.Zero) }
                    val density = androidx.compose.ui.platform.LocalDensity.current
                    var dragged by remember { mutableStateOf(Offset.Zero) }
                    Box {
                    // While the button is out in the list, its resting place shows a cross: dropping it back there cancels.
                    if (ui.fabDrag != null) {
                        val over = ui.fabOverCancel
                        Box(
                            Modifier.matchParentSize().clip(RoundedCornerShape(16.dp))
                                .background(if (over) extra.danger.copy(alpha = 0.18f) else extra.raised)
                                .border(1.5.dp, if (over) extra.danger else extra.muted.copy(alpha = 0.5f), RoundedCornerShape(16.dp)),
                            contentAlignment = Alignment.Center,
                        ) { Icon(Icons.Outlined.Close, "Drop here to cancel", tint = if (over) extra.danger else extra.muted) }
                    }
                    FloatingActionButton(
                        onClick = {
                            // The task goes where it will show on this page.
                            ui.sheet = Sheet.QuickAdd(
                                (screen as? Screen.Project)?.id,
                                dueDate = if (screen == Screen.Today) today else null,
                                label = (screen as? Screen.LabelView)?.name,
                            )
                        },
                        containerColor = extra.accent, contentColor = extra.onAccent,
                        modifier = Modifier
                            // Measured before the offset, so this stays the place the button rests at.
                            .onGloballyPositioned {
                                rest = Rect(it.positionInRoot(), it.size.toSize())
                                // Generous, and open toward the screen's corner: a thumb carried back roughly there means "never mind".
                                val pad = with(density) { 40.dp.toPx() }
                                ui.fabCancelZone = Rect(rest.left - pad, rest.top - pad, Float.POSITIVE_INFINITY, Float.POSITIVE_INFINITY)
                            }
                            .offset { IntOffset(dragged.x.roundToInt(), dragged.y.roundToInt()) }
                            .pointerInput(dropHandler != null) {
                                if (dropHandler == null) return@pointerInput
                                // Where the finger went down, in root coordinates; the finger is there plus everything dragged since.
                                var start = Offset.Zero
                                detectDragGestures(
                                    onDragStart = { start = rest.topLeft + it },
                                    onDragEnd = {
                                        // Let go back on its resting place: nothing happens.
                                        if (ui.fabDrag != null && !ui.fabOverCancel) ui.fabDropHandler?.invoke()
                                        ui.fabDrag = null
                                        dragged = Offset.Zero
                                    },
                                    onDragCancel = { ui.fabDrag = null; dragged = Offset.Zero },
                                ) { change, amount ->
                                    change.consume()
                                    dragged += amount
                                    ui.fabDrag = start + dragged
                                }
                            },
                    ) {
                        // Over its own corner the button shows a cross: letting go there cancels.
                        Icon(if (ui.fabOverCancel) Icons.Outlined.Close else Icons.Outlined.Add, if (ui.fabOverCancel) "Cancel" else "Add task")
                    }
                    }
                }
            },
        ) { padding ->
            Box(Modifier.fillMaxSize().padding(padding)) {
                if (!loaded) return@Box
                val motion = LocalMotion.current
                // Going deeper slides in from the right, going back the other way, and switching tabs fades.
                AnimatedContent(
                    targetState = Nav(screen, ui.stack.size),
                    contentKey = { it.screen },
                    transitionSpec = {
                        val dir = targetState.depth.compareTo(initialState.depth)
                        when {
                            !motion -> EnterTransition.None togetherWith ExitTransition.None
                            dir == 0 -> fadeIn(tween(160, delayMillis = 60)) togetherWith fadeOut(tween(100))
                            else -> (slideInHorizontally(tween(240)) { it / 6 * dir } + fadeIn(tween(200))) togetherWith
                                (slideOutHorizontally(tween(240)) { -it / 10 * dir } + fadeOut(tween(160)))
                        }
                    },
                    label = "screen",
                ) { nav ->
                when (val screen = nav.screen) {
                    Screen.Today -> TodayScreen(s, today)
                    Screen.Upcoming -> UpcomingScreen(s, today)
                    Screen.Search -> SearchScreen(s, today)
                    Screen.Browse -> BrowseScreen(s)
                    Screen.Filters -> FiltersScreen(s)
                    Screen.Settings -> SettingsScreen(s)
                    Screen.Passkeys -> PasskeysScreen()
                    Screen.Projects -> ManageProjectsScreen(s)
                    is Screen.Project -> ProjectScreen(screen.id, s, today)
                    is Screen.FilterView -> FilterScreen(screen.id, s, today)
                    is Screen.LabelView -> LabelScreen(screen.name, s, today)
                    is Screen.Activity -> ActivityScreen(screen.projectId, s)
                }
                }
            }
        }

        ui.openTask?.let { id -> TaskDetailSheet(id, s, today) }
        when (val sh = ui.sheet) {
            null -> {}
            is Sheet.PickProject -> ProjectPickerSheet(
                title = when (sh.mode) { PickMode.Move -> "Move to…"; PickMode.Duplicate -> "Duplicate to…"; PickMode.CopySubtasks -> "Copy subtasks to…" },
                s = s, onDismiss = { ui.sheet = null },
            ) { p, sec -> ui.sheet = null; ui.picked(sh.ids, sh.mode, p, sec) }
            is Sheet.Date -> {
                val one = sh.ids.singleOrNull()?.let { s.task(it) }
                DateSheet(DueChoice(one?.dueDate, one?.dueTime, one?.recurrence), today, { ui.sheet = null }, several = one == null) { c ->
                    ui.setDue(sh.ids, c)
                }
            }
            is Sheet.Priority -> PriorityDialog(sh.ids.singleOrNull()?.let { s.task(it)?.priority }, { ui.sheet = null }) { ui.setPriority(sh.ids, it) }
            is Sheet.QuickAdd -> QuickAddSheet(s, today, sh) { ui.sheet = null }
            is Sheet.Layout -> LayoutSheet(sh.projectId, s) { ui.sheet = null }
            is Sheet.ProjectNotify -> ProjectNotifySheet(sh.projectId, s) { ui.sheet = null }
            is Sheet.EditProject -> EditProjectDialog(sh.id?.let { s.project(it) }) { ui.sheet = null }
            is Sheet.EditSection -> EditSectionDialog(sh.projectId, sh.id?.let { s.t.sections[it] }, sh.sortOrder) { ui.sheet = null }
            is Sheet.Members -> MembersSheet(sh.projectId, s) { ui.sheet = null }
            is Sheet.ProjectComments -> ProjectCommentsSheet(sh.projectId, s, today) { ui.sheet = null }
            is Sheet.EditFilter -> EditFilterDialog(sh.id?.let { id -> s.filters.firstOrNull { it.id == id } }) { ui.sheet = null }
            is Sheet.EditLabel -> EditLabelDialog(sh.id?.let { id -> s.labels.firstOrNull { it.id == id } }) { ui.sheet = null }
        }
        ui.confirmDelete?.let { ids -> DeleteTasksDialog(ids, s) { ui.confirmDelete = null } }
    }
}

/** The one dialog every way of deleting tasks goes through. Worded as on the web. */
@Composable
private fun DeleteTasksDialog(ids: Set<String>, s: Snapshot, onDismiss: () -> Unit) {
    val ui = LocalUi.current
    // A selected subtask of a selected task goes with its parent.
    val tasks = ids.mapNotNull { s.task(it) }
    val roots = tasks.filter { t -> generateSequence(t.parentId?.let { s.task(it) }) { p -> p.parentId?.let { s.task(it) } }.take(100).none { it.id in ids } }
    if (roots.isEmpty()) { onDismiss(); return }
    val subtasks = roots.sumOf { s.descendantsOf(it.id).size }
    val one = roots.size == 1
    val title = if (one) "Delete \"${shortTitle(roots[0].title)}\"?" else "Delete ${roots.size} tasks?"
    val body = (if (subtasks > 0) "${if (one) "Its" else "Their"} $subtasks subtask${if (subtasks == 1) "" else "s"} and comments go with ${if (one) "it" else "them"}. " else "") +
        "You can undo this right afterwards, or restore ${if (one) "it" else "them"} from Activity later."
    ConfirmDialog(title, body, if (one) "Delete task" else "Delete tasks", onDismiss) { ui.deleteConfirmed(roots.map { it.id }.toSet()) }
}

private fun shortTitle(title: String): String {
    val t = zone.ave.todont.logic.plainText(title)
    return if (t.length > 40) t.take(38) + "…" else t
}

private fun titleOf(screen: Screen, s: Snapshot): String = when (screen) {
    Screen.Today -> "Today"
    Screen.Upcoming -> "Upcoming"
    Screen.Search -> "Search"
    Screen.Browse -> s.me?.name ?: "Browse"
    Screen.Filters -> "Filters & Labels"
    Screen.Settings -> "Settings"
    Screen.Passkeys -> "Passkeys"
    Screen.Projects -> "Projects"
    is Screen.Project -> s.project(screen.id)?.name ?: ""
    is Screen.FilterView -> s.filters.firstOrNull { it.id == screen.id }?.name ?: "Filter"
    is Screen.LabelView -> "@${screen.name}"
    is Screen.Activity -> "Activity"
}

/** Says nothing while all is well; shows a small mark when changes are waiting or the server is out of reach. */
@Composable
private fun SyncBadge(status: SyncStatus, pending: Int) {
    val ui = LocalUi.current
    val offline = status.state == SyncState.Offline || status.state == SyncState.Failed
    if (!offline && pending == 0) return
    Row(
        Modifier.clip(MaterialTheme.shapes.small).clickable {
            ui.say(
                when {
                    status.state == SyncState.Failed -> "Sync failed: ${status.message ?: "unknown error"}"
                    offline -> "Couldn't reach the server. Your changes are saved on this phone."
                    else -> if (pending == 1) "1 change is waiting to sync" else "$pending changes are waiting to sync"
                },
            )
            ui.app.sync.request()
        }.padding(horizontal = 8.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(
            if (offline) Icons.Outlined.CloudOff else Icons.Outlined.CloudUpload,
            if (offline) "Offline" else "Changes waiting to sync", Modifier.size(18.dp), tint = extra.muted,
        )
        if (pending > 0) {
            Spacer(Modifier.width(4.dp))
            Text("$pending", style = MaterialTheme.typography.labelMedium, color = extra.muted)
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun SelectionBar(s: Snapshot) {
    val ui = LocalUi.current
    val ids = ui.selection
    var more by remember { mutableStateOf(false) }
    // Where a section hides its checkboxes, completing isn't the usual thing to do with a task: it moves into the menu.
    val completeInMenu = ids.all { id -> s.task(id)?.let(s::hidesCheck) == true }
    TopAppBar(
        title = { Text("${ids.size}") },
        navigationIcon = { IconButton({ ui.selection = emptySet() }) { Icon(Icons.Outlined.Close, "Stop selecting") } },
        actions = {
            if (!completeInMenu) IconButton({ ui.complete(ids) }) { Icon(Icons.Outlined.Check, "Complete") }
            IconButton({ ui.sheet = Sheet.Date(ids) }) { Icon(Icons.Outlined.CalendarToday, "Set date") }
            IconButton({ ui.sheet = Sheet.PickProject(ids, PickMode.Duplicate) }) { Icon(Icons.Outlined.CopyAll, "Duplicate to…") }
            IconButton({ ui.sheet = Sheet.PickProject(ids, PickMode.Move) }) { Icon(Icons.AutoMirrored.Outlined.DriveFileMove, "Move to…") }
            Box {
                IconButton({ more = true }) { Icon(Icons.Outlined.MoreVert, "More actions") }
                AppMenu(more, { more = false }) {
                    if (completeInMenu) MenuItem("Complete", Icons.Outlined.Check) { more = false; ui.complete(ids) }
                    MenuItem("Duplicate", Icons.Outlined.ContentCopy) { more = false; ui.duplicateInPlace(ids) }
                    if (ids.any { s.children[it].orEmpty().isNotEmpty() }) {
                        MenuItem("Copy subtasks to…", Icons.Outlined.PlaylistAdd) { more = false; ui.sheet = Sheet.PickProject(ids, PickMode.CopySubtasks) }
                    }
                    MenuItem("Set priority…", Icons.Outlined.Flag) { more = false; ui.sheet = Sheet.Priority(ids) }
                    MenuItem("Delete", Icons.Outlined.Delete, danger = true) { more = false; ui.delete(ids) }
                }
            }
        },
        colors = TopAppBarDefaults.topAppBarColors(containerColor = extra.raised),
    )
}

/** The screen shown and how deep in the back stack it is, which says which way a transition runs. */
private data class Nav(val screen: Screen, val depth: Int)
