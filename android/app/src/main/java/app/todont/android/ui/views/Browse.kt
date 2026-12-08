package app.todont.android.ui.views

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Label
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.ChevronRight
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.FilterList
import androidx.compose.material.icons.outlined.Group
import androidx.compose.material.icons.outlined.History
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.Tag
import androidx.compose.material.icons.outlined.Tune
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.foundation.shape.RoundedCornerShape
import app.todont.android.data.Snapshot
import app.todont.android.ui.main.LocalUi
import app.todont.android.ui.main.Screen
import app.todont.android.ui.main.Sheet
import app.todont.android.ui.theme.extra
import app.todont.android.ui.theme.projectColor

/** A rounded surface holding a run of rows, with hairlines between them. */
@Composable
private fun Group(content: @Composable () -> Unit) {
    Column(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp).clip(RoundedCornerShape(14.dp))
            .background(MaterialTheme.colorScheme.surfaceContainer),
    ) { content() }
}

@Composable
private fun BrowseRow(
    icon: ImageVector,
    tint: Color,
    label: String,
    onClick: () -> Unit,
    shared: Boolean = false,
    count: Int = 0,
    divider: Boolean = true,
) {
    Column {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 52.dp).clickable(onClick = onClick).padding(horizontal = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(icon, null, Modifier.size(20.dp), tint = tint)
            Spacer(Modifier.width(14.dp))
            // Name and the shared mark share what the count leaves over; the mark follows the name directly.
            Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically) {
                Text(label, style = MaterialTheme.typography.bodyLarge.copy(fontSize = 16.sp), maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                if (shared) {
                    Spacer(Modifier.width(8.dp))
                    Icon(Icons.Outlined.Group, "Shared", Modifier.size(16.dp), tint = extra.muted)
                }
            }
            if (count > 0) {
                Spacer(Modifier.width(12.dp))
                Text("$count", style = MaterialTheme.typography.bodyMedium, color = extra.muted)
            }
        }
        if (divider) HorizontalDivider(Modifier.padding(start = 48.dp), color = extra.lineSoft)
    }
}

@Composable
private fun GroupTitle(text: String, open: Boolean, onToggle: () -> Unit, actions: @Composable () -> Unit = {}) {
    Row(
        Modifier.fillMaxWidth().clickable(onClickLabel = if (open) "Collapse" else "Expand", onClick = onToggle).padding(start = 20.dp, end = 12.dp, top = 14.dp, bottom = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(text, Modifier.weight(1f), style = MaterialTheme.typography.titleMedium.copy(fontSize = 16.sp))
        actions()
        Box(Modifier.size(40.dp), contentAlignment = Alignment.Center) {
            Icon(if (open) Icons.Outlined.ExpandMore else Icons.Outlined.ChevronRight, null, Modifier.size(20.dp), tint = extra.muted)
        }
    }
}

/**
 * The Browse tab: the way to everything that is not Inbox, Today or Upcoming.
 * The account name and the settings gear are in the top bar above it.
 */
@Composable
fun BrowseScreen(s: Snapshot) {
    val ui = LocalUi.current
    var favoritesOpen by rememberSaveable { mutableStateOf(true) }
    var projectsOpen by rememberSaveable { mutableStateOf(true) }
    val projects = s.projects.filter { !it.isInbox }
    val favProjects = projects.filter { s.myMembers[it.id]?.favorite == true }
    val favFilters = s.filters.filter { it.favorite }
    val favLabels = s.labels.filter { it.favorite }

    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(PaddingValues(top = 4.dp, bottom = 96.dp))) {
        Group {
            BrowseRow(Icons.Outlined.Search, extra.muted, "Search", { ui.go(Screen.Search) })
            BrowseRow(Icons.Outlined.FilterList, extra.muted, "Filters & Labels", { ui.go(Screen.Filters) })
            BrowseRow(Icons.Outlined.History, extra.muted, "Activity", { ui.go(Screen.Activity(null)) }, divider = false)
        }

        if (favProjects.isNotEmpty() || favFilters.isNotEmpty() || favLabels.isNotEmpty()) {
            GroupTitle("Favourites", favoritesOpen, { favoritesOpen = !favoritesOpen })
            if (favoritesOpen) Group {
                val total = favProjects.size + favFilters.size + favLabels.size
                var i = 0
                for (p in favProjects) {
                    BrowseRow(Icons.Outlined.Tag, projectColor(p.color), p.name, { ui.go(Screen.Project(p.id)) }, s.isShared(p.id), s.openCounts[p.id] ?: 0, divider = ++i < total)
                }
                for (f in favFilters) BrowseRow(Icons.Outlined.FilterList, projectColor(f.color), f.name, { ui.go(Screen.FilterView(f.id)) }, divider = ++i < total)
                for (l in favLabels) BrowseRow(Icons.AutoMirrored.Outlined.Label, projectColor(l.color), l.name, { ui.go(Screen.LabelView(l.name)) }, divider = ++i < total)
            }
        }

        GroupTitle("My projects", projectsOpen, { projectsOpen = !projectsOpen }) {
            IconButton({ ui.go(Screen.Projects) }, Modifier.size(40.dp)) { Icon(Icons.Outlined.Tune, "Reorder and archive projects", Modifier.size(18.dp), tint = extra.muted) }
            IconButton({ ui.sheet = Sheet.EditProject(null) }, Modifier.size(40.dp)) { Icon(Icons.Outlined.Add, "Add project", Modifier.size(22.dp), tint = extra.muted) }
        }
        if (projectsOpen) {
            if (projects.isEmpty()) {
                Text("No projects yet. Tap + to add one.", style = MaterialTheme.typography.bodyMedium, color = extra.muted, modifier = Modifier.padding(horizontal = 24.dp, vertical = 8.dp))
            } else Group {
                projects.forEachIndexed { i, p ->
                    BrowseRow(Icons.Outlined.Tag, projectColor(p.color), p.name, { ui.go(Screen.Project(p.id)) }, s.isShared(p.id), s.openCounts[p.id] ?: 0, divider = i < projects.lastIndex)
                }
            }
        }
    }
}
