package app.todont.android.ui.main

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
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
import androidx.compose.material.icons.outlined.CopyAll
import androidx.compose.material.icons.outlined.Inbox
import androidx.compose.material.icons.outlined.Menu
import androidx.compose.material.icons.outlined.MoreVert
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.Today
import androidx.compose.material.icons.outlined.Tune
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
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
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.todont.android.App
import app.todont.android.data.Snapshot
import app.todont.android.sync.SyncState
import app.todont.android.sync.SyncStatus
import app.todont.android.ui.common.DateSheet
import app.todont.android.ui.common.DueChoice
import app.todont.android.ui.common.PriorityDialog
import app.todont.android.ui.common.ProjectPickerSheet
import app.todont.android.ui.project.ActivityScreen
import app.todont.android.ui.project.EditProjectDialog
import app.todont.android.ui.project.EditSectionDialog
import app.todont.android.ui.project.ManageProjectsScreen
import app.todont.android.ui.project.MembersSheet
import app.todont.android.ui.project.ProjectActions
import app.todont.android.ui.project.ProjectScreen
import app.todont.android.ui.quickadd.QuickAddSheet
import app.todont.android.ui.settings.SettingsScreen
import app.todont.android.ui.task.TaskDetailSheet
import app.todont.android.ui.theme.extra
import app.todont.android.ui.views.BrowseScreen
import app.todont.android.ui.views.EditFilterDialog
import app.todont.android.ui.views.EditLabelDialog
import app.todont.android.ui.views.FilterScreen
import app.todont.android.ui.views.FiltersScreen
import app.todont.android.ui.views.LabelScreen
import app.todont.android.ui.views.SearchScreen
import app.todont.android.ui.views.TodayScreen
import app.todont.android.ui.views.UpcomingScreen

private fun homeScreen(s: Snapshot): Screen = when (val h = s.home) {
    "inbox" -> s.inbox?.let { Screen.Project(it.id) } ?: Screen.Today
    "upcoming" -> Screen.Upcoming
    "today" -> Screen.Today
    else -> if (s.project(h) != null) Screen.Project(h) else Screen.Today
}

/** The four tabs of the bottom bar. A screen opened from Browse keeps Browse lit. */
private enum class Tab(val label: String, val icon: ImageVector) {
    Inbox("Inbox", Icons.Outlined.Inbox),
    Today("Today", Icons.Outlined.Today),
    Upcoming("Upcoming", Icons.Outlined.CalendarMonth),
    Browse("Browse", Icons.Outlined.Menu),
}

private fun tabOf(root: Screen?, s: Snapshot): Tab = when {
    root is Screen.Project && root.id == s.inbox?.id -> Tab.Inbox
    root == Screen.Today -> Tab.Today
    root == Screen.Upcoming -> Tab.Upcoming
    else -> Tab.Browse
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MainScreen(app: App, openTaskRequest: String?, onTaskRequestHandled: () -> Unit) {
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
    LaunchedEffect(openTaskRequest, loaded) {
        if (openTaskRequest != null && loaded) {
            if (s.task(openTaskRequest) != null) ui.openTask = openTaskRequest
            onTaskRequestHandled()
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
                    title = { Text(titleOf(screen, s), maxLines = 1, overflow = TextOverflow.Ellipsis) },
                    navigationIcon = {
                        if (ui.stack.size > 1) IconButton({ ui.back() }) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, "Back") }
                    },
                    actions = {
                        SyncBadge(status, pending)
                        when (screen) {
                            Screen.Browse -> IconButton({ ui.go(Screen.Settings) }) { Icon(Icons.Outlined.Settings, "Settings") }
                            is Screen.Project -> s.project(screen.id)?.let { ProjectActions(it, s) }
                            is Screen.FilterView -> IconButton({ ui.sheet = Sheet.EditFilter(screen.id) }) { Icon(Icons.Outlined.Tune, "Edit filter") }
                            is Screen.LabelView -> s.labels.firstOrNull { it.name == screen.name }?.let { l ->
                                IconButton({ ui.sheet = Sheet.EditLabel(l.id) }) { Icon(Icons.Outlined.Tune, "Edit label") }
                            }
                            else -> {}
                        }
                    },
                    // As tall as the web app's phone header, with its quieter action icons.
                    expandedHeight = 56.dp,
                    colors = TopAppBarDefaults.topAppBarColors(containerColor = MaterialTheme.colorScheme.background, actionIconContentColor = extra.muted),
                )
            },
            bottomBar = {
                val current = tabOf(ui.stack.firstOrNull(), s)
                val dueCount = remember(s, today) { s.openTasks.count { it.dueDate != null && it.dueDate <= today } }
                val overdue = remember(s, today) { s.openTasks.any { it.dueDate != null && it.dueDate < today } }
                NavigationBar(containerColor = MaterialTheme.colorScheme.surfaceContainer) {
                    for (tab in Tab.entries) {
                        val count = when (tab) { Tab.Inbox -> s.inbox?.let { s.openCounts[it.id] } ?: 0; Tab.Today -> dueCount; else -> 0 }
                        NavigationBarItem(
                            selected = tab == current,
                            onClick = {
                                when (tab) {
                                    Tab.Inbox -> s.inbox?.let { ui.go(Screen.Project(it.id), root = true) }
                                    Tab.Today -> ui.go(Screen.Today, root = true)
                                    Tab.Upcoming -> ui.go(Screen.Upcoming, root = true)
                                    Tab.Browse -> ui.go(Screen.Browse, root = true)
                                }
                            },
                            icon = {
                                BadgedBox(badge = {
                                    // A plain number beside the icon; red only when something is overdue.
                                    if (count > 0) Badge(
                                        modifier = Modifier.offset(x = 8.dp, y = (-3).dp),
                                        containerColor = androidx.compose.ui.graphics.Color.Transparent,
                                        contentColor = if (tab == Tab.Today && overdue) extra.danger else extra.muted,
                                    ) { Text("$count") }
                                }) { Icon(tab.icon, null) }
                            },
                            label = { Text(tab.label) },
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
                if (!ui.selecting && !board && screen != Screen.Settings && screen !is Screen.Activity && screen != Screen.Projects) {
                    FloatingActionButton(
                        onClick = { ui.sheet = Sheet.QuickAdd((screen as? Screen.Project)?.id) },
                        containerColor = extra.accent, contentColor = extra.onAccent,
                    ) { Icon(Icons.Outlined.Add, "Add task") }
                }
            },
        ) { padding ->
            Box(Modifier.fillMaxSize().padding(padding)) {
                if (!loaded) return@Box
                when (screen) {
                    Screen.Today -> TodayScreen(s, today)
                    Screen.Upcoming -> UpcomingScreen(s, today)
                    Screen.Search -> SearchScreen(s, today)
                    Screen.Browse -> BrowseScreen(s)
                    Screen.Filters -> FiltersScreen(s)
                    Screen.Settings -> SettingsScreen(s)
                    Screen.Projects -> ManageProjectsScreen(s)
                    is Screen.Project -> ProjectScreen(screen.id, s, today)
                    is Screen.FilterView -> FilterScreen(screen.id, s, today)
                    is Screen.LabelView -> LabelScreen(screen.name, s, today)
                    is Screen.Activity -> ActivityScreen(screen.projectId, s)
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
                DateSheet(DueChoice(one?.dueDate, one?.dueTime, one?.recurrence), today, { ui.sheet = null }) { c ->
                    ui.setDue(sh.ids, c.date, c.time, c.recurrence)
                }
            }
            is Sheet.Priority -> PriorityDialog(sh.ids.singleOrNull()?.let { s.task(it)?.priority }, { ui.sheet = null }) { ui.setPriority(sh.ids, it) }
            is Sheet.QuickAdd -> QuickAddSheet(s, today, sh) { ui.sheet = null }
            is Sheet.EditProject -> EditProjectDialog(sh.id?.let { s.project(it) }) { ui.sheet = null }
            is Sheet.EditSection -> EditSectionDialog(sh.projectId, sh.id?.let { s.t.sections[it] }) { ui.sheet = null }
            is Sheet.Members -> MembersSheet(sh.projectId, s) { ui.sheet = null }
            is Sheet.EditFilter -> EditFilterDialog(sh.id?.let { id -> s.filters.firstOrNull { it.id == id } }) { ui.sheet = null }
            is Sheet.EditLabel -> EditLabelDialog(sh.id?.let { id -> s.labels.firstOrNull { it.id == id } }) { ui.sheet = null }
        }
    }
}

private fun titleOf(screen: Screen, s: Snapshot): String = when (screen) {
    Screen.Today -> "Today"
    Screen.Upcoming -> "Upcoming"
    Screen.Search -> "Search"
    Screen.Browse -> s.me?.name ?: "Browse"
    Screen.Filters -> "Filters & Labels"
    Screen.Settings -> "Settings"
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
    TopAppBar(
        title = { Text("${ids.size}") },
        navigationIcon = { IconButton({ ui.selection = emptySet() }) { Icon(Icons.Outlined.Close, "Stop selecting") } },
        actions = {
            IconButton({ ui.complete(ids) }) { Icon(Icons.Outlined.Check, "Complete") }
            IconButton({ ui.sheet = Sheet.Date(ids) }) { Icon(Icons.Outlined.CalendarToday, "Set date") }
            IconButton({ ui.sheet = Sheet.PickProject(ids, PickMode.Duplicate) }) { Icon(Icons.Outlined.CopyAll, "Duplicate to…") }
            IconButton({ ui.sheet = Sheet.PickProject(ids, PickMode.Move) }) { Icon(Icons.AutoMirrored.Outlined.DriveFileMove, "Move to…") }
            Box {
                IconButton({ more = true }) { Icon(Icons.Outlined.MoreVert, "More actions") }
                DropdownMenu(more, { more = false }) {
                    DropdownMenuItem({ Text("Duplicate") }, { more = false; ui.duplicateInPlace(ids) })
                    if (ids.any { s.children[it].orEmpty().isNotEmpty() }) {
                        DropdownMenuItem({ Text("Copy subtasks to…") }, { more = false; ui.sheet = Sheet.PickProject(ids, PickMode.CopySubtasks) })
                    }
                    DropdownMenuItem({ Text("Set priority…") }, { more = false; ui.sheet = Sheet.Priority(ids) })
                    DropdownMenuItem({ Text("Delete", color = extra.danger) }, { more = false; ui.delete(ids) })
                }
            }
        },
        colors = TopAppBarDefaults.topAppBarColors(containerColor = extra.raised),
    )
}
