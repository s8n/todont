package app.todont.android.widget

import android.content.Context
import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.GlanceTheme
import androidx.glance.Image
import androidx.glance.ImageProvider
import androidx.glance.action.ActionParameters
import androidx.glance.action.actionParametersOf
import androidx.glance.action.clickable
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetManager
import androidx.glance.appwidget.GlanceAppWidgetReceiver
import androidx.glance.appwidget.action.ActionCallback
import androidx.glance.appwidget.action.actionRunCallback
import androidx.glance.appwidget.action.actionStartActivity
import androidx.glance.appwidget.cornerRadius
import androidx.glance.appwidget.lazy.LazyColumn
import androidx.glance.appwidget.lazy.items
import androidx.glance.appwidget.provideContent
import androidx.glance.appwidget.state.updateAppWidgetState
import androidx.glance.appwidget.updateAll
import androidx.glance.background
import androidx.glance.color.ColorProvider
import androidx.glance.currentState
import androidx.glance.layout.Alignment
import androidx.glance.layout.Box
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.padding
import androidx.glance.layout.size
import androidx.glance.layout.width
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextStyle
import androidx.lifecycle.lifecycleScope
import app.todont.android.App
import app.todont.android.MainActivity
import app.todont.android.QuickAddActivity
import app.todont.android.R
import app.todont.android.data.Snapshot
import app.todont.android.data.Task
import app.todont.android.logic.bySortOrder
import app.todont.android.logic.formatDue
import app.todont.android.logic.plainText
import app.todont.android.notify.Notifier
import app.todont.android.ui.theme.TodontTheme
import kotlinx.coroutines.launch

private val SOURCE = stringPreferencesKey("source")
private val TASK_ID = ActionParameters.Key<String>("taskId")

// The app's own colours; a widget does not get the Compose theme.
private val Bg = ColorProvider(day = Color(0xFFFFFFFF), night = Color(0xFF25222F))
private val Fg = ColorProvider(day = Color(0xFF211E2B), night = Color(0xFFECE9F2))
private val Muted = ColorProvider(day = Color(0xFF6C6680), night = Color(0xFF9D97AE))
private val Danger = ColorProvider(day = Color(0xFFC93A3A), night = Color(0xFFFF6B6B))
private val AccentFill = ColorProvider(day = Color(0xFFF4C14F), night = Color(0xFFF4C14F))

suspend fun updateWidgets(context: Context) {
    runCatching { TasksWidget().updateAll(context) }
}

private fun tasksFor(s: Snapshot, source: String, today: String): List<Task> =
    if (source == "today") {
        s.openTasks.filter { it.dueDate != null && it.dueDate <= today }
            .sortedWith(compareBy<Task> { it.dueDate }.thenBy { it.dueTime ?: "99:99" }.thenBy { it.priority })
    } else {
        // A project shows its open top-level tasks in project order.
        s.openTasks.filter { it.projectId == source && it.parentId == null }.sortedWith(bySortOrder)
    }.take(60)

/** Home-screen widget: Today or one project, each task completable, and a button into Quick Add. */
class TasksWidget : GlanceAppWidget() {
    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val app = App.of(context)
        app.ensureOpen()
        provideContent {
            val s by app.repo.state.collectAsState()
            val source = currentState(SOURCE) ?: "today"
            val today = s.today()
            val project = if (source == "today") null else s.project(source)
            val list = tasksFor(s, if (source != "today" && project == null) "today" else source, today)
            GlanceTheme {
                androidx.glance.layout.Column(GlanceModifier.fillMaxSize().background(Bg).cornerRadius(20.dp)) {
                    Row(GlanceModifier.fillMaxWidth().padding(start = 16.dp, end = 8.dp, top = 8.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(
                            project?.name ?: "Today",
                            style = TextStyle(color = Fg, fontSize = 16.sp, fontWeight = FontWeight.Bold), maxLines = 1,
                            modifier = GlanceModifier.defaultWeight().clickable(actionStartActivity(Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))),
                        )
                        Box(
                            GlanceModifier.size(36.dp).cornerRadius(12.dp).background(AccentFill).clickable(
                                actionStartActivity(
                                    Intent(context, QuickAddActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                                        .putExtra(QuickAddActivity.EXTRA_PROJECT_ID, project?.id),
                                ),
                            ),
                            contentAlignment = Alignment.Center,
                        ) { Image(ImageProvider(R.drawable.ic_widget_add), "Add task", GlanceModifier.size(20.dp)) }
                    }
                    if (!app.prefs.signedIn) {
                        Text("Open todont to sign in", style = TextStyle(color = Muted, fontSize = 14.sp), modifier = GlanceModifier.padding(16.dp))
                    } else if (list.isEmpty()) {
                        Text(
                            if (project == null) "Nothing due today" else "No open tasks",
                            style = TextStyle(color = Muted, fontSize = 14.sp), modifier = GlanceModifier.padding(16.dp),
                        )
                    } else {
                        LazyColumn(GlanceModifier.fillMaxSize()) {
                            items(list, itemId = { it.id.hashCode().toLong() }) { t ->
                                Row(GlanceModifier.fillMaxWidth().padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                                    Box(
                                        GlanceModifier.size(40.dp).clickable(actionRunCallback<CompleteAction>(actionParametersOf(TASK_ID to t.id))),
                                        contentAlignment = Alignment.Center,
                                    ) {
                                        Image(
                                            ImageProvider(
                                                when (t.priority) { 1 -> R.drawable.ic_widget_box_p1; 2 -> R.drawable.ic_widget_box_p2; 3 -> R.drawable.ic_widget_box_p3; else -> R.drawable.ic_widget_box_p4 },
                                            ),
                                            "Complete", GlanceModifier.size(22.dp),
                                        )
                                    }
                                    androidx.glance.layout.Column(
                                        GlanceModifier.defaultWeight().padding(vertical = 6.dp).clickable(
                                            actionStartActivity(
                                                Intent(context, MainActivity::class.java).setAction(Intent.ACTION_VIEW)
                                                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                                                    .putExtra(Notifier.EXTRA_TASK_ID, t.id),
                                            ),
                                        ),
                                    ) {
                                        Text(plainText(t.title), style = TextStyle(color = Fg, fontSize = 14.sp), maxLines = 2)
                                        val due = t.dueDate
                                        if (due != null && (project != null || due < today || t.dueTime != null)) {
                                            Text(formatDue(due, today, t.dueTime), style = TextStyle(color = if (due < today) Danger else Muted, fontSize = 12.sp), maxLines = 1)
                                        }
                                    }
                                    Spacer(GlanceModifier.width(8.dp))
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

class CompleteAction : ActionCallback {
    override suspend fun onAction(context: Context, glanceId: GlanceId, parameters: ActionParameters) {
        val id = parameters[TASK_ID] ?: return
        val app = App.of(context)
        if (!app.ensureOpen()) return
        // Queued like any other edit; App reacts to the outbox by syncing and refreshing widgets.
        app.actions.complete(listOf(id))
        TasksWidget().updateAll(context)
    }
}

class TasksWidgetReceiver : GlanceAppWidgetReceiver() {
    override val glanceAppWidget: GlanceAppWidget = TasksWidget()
}

/** Shown when the widget is placed (and from its reconfigure button): what should it list? */
class WidgetConfigActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val widgetId = intent.getIntExtra(android.appwidget.AppWidgetManager.EXTRA_APPWIDGET_ID, android.appwidget.AppWidgetManager.INVALID_APPWIDGET_ID)
        val result = Intent().putExtra(android.appwidget.AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId)
        // Backing out must leave no half-configured widget behind.
        setResult(RESULT_CANCELED, result)
        val app = App.of(this)
        lifecycleScope.launch { app.ensureOpen() }
        fun choose(source: String) {
            lifecycleScope.launch {
                val glanceId = GlanceAppWidgetManager(this@WidgetConfigActivity).getGlanceIdBy(widgetId)
                updateAppWidgetState(this@WidgetConfigActivity, glanceId) { it[SOURCE] = source }
                TasksWidget().update(this@WidgetConfigActivity, glanceId)
                setResult(RESULT_OK, result)
                finish()
            }
        }
        setContent {
            val s by app.repo.state.collectAsState()
            TodontTheme(s.theme) {
                Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
                    Column(Modifier.fillMaxSize().safeDrawingPadding().verticalScroll(rememberScrollState()).padding(vertical = 16.dp)) {
                        Text("Show in this widget", style = MaterialTheme.typography.titleLarge, modifier = Modifier.padding(horizontal = 20.dp, vertical = 8.dp))
                        Choice("Today") { choose("today") }
                        for (p in s.projects) Choice(p.name) { choose(p.id) }
                    }
                }
            }
        }
    }
}

@Composable
private fun Choice(text: String, onClick: () -> Unit) {
    Text(text, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 20.dp, vertical = 14.dp))
}
