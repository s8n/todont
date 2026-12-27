package zone.ave.todont.ui.main

import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.SnackbarResult
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.mutableStateSetOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.geometry.Offset
import zone.ave.todont.ui.common.DueChoice
import zone.ave.todont.App
import zone.ave.todont.data.Snapshot
import zone.ave.todont.data.Submitted
import zone.ave.todont.data.Task
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.json.put

sealed interface Screen {
    data object Today : Screen
    data object Upcoming : Screen
    data object Search : Screen
    /** The last tab, always there: account, search, filters, favorites and the project list. */
    data object Browse : Screen
    data object Filters : Screen
    data object Settings : Screen
    data object Passkeys : Screen
    data object Projects : Screen
    data class Project(val id: String) : Screen
    data class FilterView(val id: String) : Screen
    data class LabelView(val name: String) : Screen
    /** A project's activity log, or with null everything the user can see. */
    data class Activity(val projectId: String?) : Screen

    fun encode(): String = when (this) {
        Today -> "today"; Upcoming -> "upcoming"; Search -> "search"; Browse -> "browse"; Filters -> "filters"; Settings -> "settings"; Passkeys -> "passkeys"; Projects -> "projects"
        is Project -> "project:$id"; is FilterView -> "filter:$id"; is LabelView -> "label:$name"; is Activity -> "activity:${projectId ?: ""}"
    }

    companion object {
        fun decode(s: String): Screen {
            val arg = s.substringAfter(':', "")
            return when (s.substringBefore(':')) {
                "upcoming" -> Upcoming; "search" -> Search; "browse" -> Browse; "filters" -> Filters; "settings" -> Settings; "passkeys" -> Passkeys; "projects" -> Projects
                "project" -> Project(arg); "filter" -> FilterView(arg); "label" -> LabelView(arg); "activity" -> Activity(arg.ifEmpty { null })
                else -> Today
            }
        }
    }
}

enum class PickMode { Move, Duplicate, CopySubtasks }

sealed interface Sheet {
    data class PickProject(val ids: Set<String>, val mode: PickMode) : Sheet
    data class Date(val ids: Set<String>) : Sheet
    data class Priority(val ids: Set<String>) : Sheet
    /** `dueDate` presets the day, for "Add task" in Today and under a day in Upcoming or a project's calendar. */
    data class QuickAdd(
        val projectId: String?,
        val sectionId: String? = null,
        val parentId: String? = null,
        val dueDate: String? = null,
        /** A position among the siblings, when the task was placed by dragging the add button into the list. */
        val sortOrder: Double? = null,
        /** Preset on a label's page. */
        val label: String? = null,
    ) : Sheet
    /** A project's layout and whether it lists completed tasks: both the same for every member. */
    data class Layout(val projectId: String) : Sheet
    /** This member's own notification switches for one project. */
    data class ProjectNotify(val projectId: String) : Sheet
    data class EditProject(val id: String?) : Sheet
    /** `sortOrder` places a new section between two others; null adds it at the end. */
    data class EditSection(val projectId: String, val id: String?, val sortOrder: Double? = null) : Sheet
    data class Members(val projectId: String) : Sheet
    data class EditFilter(val id: String?) : Sheet
    data class EditLabel(val id: String?) : Sheet
}

/**
 * What the main screen is showing and the actions rows can start. Handed down
 * as a composition local so a task row three levels deep can complete or
 * select a task without each layer passing callbacks along.
 */
class Ui(val app: App, val scope: CoroutineScope, val snackbar: SnackbarHostState) {
    val stack = mutableStateListOf<Screen>()
    var openTask by mutableStateOf<String?>(null)
    var sheet by mutableStateOf<Sheet?>(null)
    var selection by mutableStateOf<Set<String>>(emptySet())
    /**
     * Tasks completed a moment ago, kept on screen long enough to watch the
     * strike-through; the value tells one completion from the next. Only the
     * list keeps them: whether a row is struck follows the task's own
     * completedAt, so a completion the server skips (the task had moved to
     * another date) shows the task open again as soon as its row arrives.
     */
    val lingering = mutableStateMapOf<String, Long>()
    private var lingerCount = 0L
    /** Sections folded on this phone only; never synced. */
    val collapsedSections = mutableStateSetOf<String>().apply { addAll(app.prefs.collapsedSections) }

    fun toggleSection(id: String) {
        if (!collapsedSections.remove(id)) collapsedSections.add(id)
        app.prefs.collapsedSections = collapsedSections.toSet()
    }

    /** While the add button is being dragged into a list: where the finger is, in root coordinates. */
    var fabDrag by mutableStateOf<Offset?>(null)
    /** Around the add button's resting place: letting go in here adds nothing. Root coordinates. */
    var fabCancelZone by mutableStateOf(androidx.compose.ui.geometry.Rect.Zero)
    val fabOverCancel: Boolean get() = fabDrag?.let { fabCancelZone.contains(it) } == true
    /**
     * Set by a screen that lets the add button be dropped into its list; called
     * when the button is let go there. Null where the button can only be tapped.
     */
    var fabDropHandler by mutableStateOf<(() -> Unit)?>(null)

    val screen: Screen get() = stack.lastOrNull() ?: Screen.Today
    val selecting: Boolean get() = selection.isNotEmpty()
    private val snap: Snapshot get() = app.repo.snapshot

    /** Open a screen on top of the current one, or with `root` switch to it as a tab. */
    fun go(s: Screen, root: Boolean = false) {
        selection = emptySet()
        if (root) stack.clear()
        if (stack.lastOrNull() != s) stack.add(s)
    }

    /** Show a project. One with a tab of its own opens there; any other on top of Browse, so Back returns there. */
    fun openProject(id: String) {
        selection = emptySet()
        val isTab = snap.inbox?.id == id || id in snap.tabs
        if (stack.firstOrNull() == Screen.Project(id) || isTab) { go(Screen.Project(id), root = true); return }
        stack.clear()
        stack.add(Screen.Browse)
        stack.add(Screen.Project(id))
    }

    fun back(): Boolean {
        if (selecting) { selection = emptySet(); return true }
        if (stack.size > 1) { stack.removeAt(stack.lastIndex); return true }
        return false
    }

    fun toggleSelect(id: String) {
        selection = if (id in selection) selection - id else selection + id
    }

    fun say(message: String) {
        scope.launch {
            snackbar.currentSnackbarData?.dismiss()
            snackbar.showSnackbar(message, duration = SnackbarDuration.Short)
        }
    }

    /** Tasks waiting on the delete dialog, which MainScreen shows. */
    var confirmDelete by mutableStateOf<Set<String>?>(null)

    /** Run an edit, then say so, offering to undo it unless `undoable` is false. */
    fun act(message: String, clearSelection: Boolean = true, undoable: Boolean = true, block: suspend () -> Submitted) {
        scope.launch {
            val done = block()
            if (clearSelection) selection = emptySet()
            snackbar.currentSnackbarData?.dismiss()
            if (done.errors.isNotEmpty()) {
                snackbar.showSnackbar(done.errors.first(), duration = SnackbarDuration.Long)
            } else if (!undoable) {
                snackbar.showSnackbar(message, duration = SnackbarDuration.Short)
            } else if (done.undo.isNotEmpty()) {
                val r = snackbar.showSnackbar(message, actionLabel = "Undo", duration = SnackbarDuration.Long)
                if (r == SnackbarResult.ActionPerformed) app.actions.undo(done)
            }
        }
    }

    private fun count(n: Int, one: String, many: String) = if (n == 1) one else "$n $many"

    fun toggleComplete(task: Task) {
        if (task.completedAt != null) {
            scope.launch { app.actions.uncomplete(task.id) }
        } else {
            complete(setOf(task.id))
        }
    }

    fun complete(ids: Set<String>) {
        val recurring = ids.size == 1 && snap.task(ids.first())?.recurrence != null
        val mark = ++lingerCount
        for (id in ids) lingering[id] = mark
        scope.launch {
            try {
                delay(900)
            } finally {
                // Only this completion's marks: completing again meanwhile starts its own 900 ms.
                for (id in ids) if (lingering[id] == mark) lingering.remove(id)
            }
        }
        act(if (recurring) "Done. Moved to the next date" else count(ids.size, "Task completed", "tasks completed")) { app.actions.complete(ids) }
    }

    /** Ask before deleting: see [DeleteTasksDialog]. */
    fun delete(ids: Set<String>) {
        confirmDelete = ids
    }

    /** The dialog says the tasks are gone for good, so the snackbar offers no undo. */
    fun deleteConfirmed(ids: Set<String>) {
        if (openTask in ids) openTask = null
        act(count(ids.size, "Task deleted", "tasks deleted"), undoable = false) { app.actions.delete(ids) }
    }

    fun duplicateInPlace(ids: Set<String>) = act(count(ids.size, "Task duplicated", "tasks duplicated")) { app.actions.duplicate(ids) }

    /** The answer from the project picker for Move to…, Duplicate to… and Copy subtasks to…. */
    fun picked(ids: Set<String>, mode: PickMode, projectId: String, sectionId: String?) {
        val s = snap
        val place = (s.project(projectId)?.name ?: "project") + (sectionId?.let { id -> s.t.sections[id]?.name }?.let { " / $it" } ?: "")
        when (mode) {
            PickMode.Move -> act("Moved to $place") { app.actions.move(ids, projectId, sectionId) }
            PickMode.Duplicate -> act("Duplicated to $place") { app.actions.duplicate(ids, projectId, sectionId) }
            PickMode.CopySubtasks -> {
                val n = ids.sumOf { s.children[it].orEmpty().size }
                if (n == 0) say("No subtasks to copy")
                else act(count(n, "1 subtask copied to $place", "subtasks copied to $place")) {
                    app.actions.duplicate(ids, projectId, sectionId, subtasksOnly = true)
                }
            }
        }
    }

    fun setDue(ids: Set<String>, c: DueChoice) =
        act(if (c.date == null) "Date removed" else "Date set") { app.actions.setDue(ids, c.date, c.time, c.recurrence, c.keepTime, c.keepRepeat) }

    fun setPriority(ids: Set<String>, p: Int) = act("Priority set to p$p") { app.actions.updateAll(ids) { put("priority", p) } }

    fun edit(block: suspend () -> Unit) {
        scope.launch { block() }
    }

    /** Run something that talks to the server directly and say why if it fails. */
    fun online(block: suspend () -> Unit) {
        scope.launch {
            try {
                block()
            } catch (e: java.io.IOException) {
                say("Couldn't reach the server. Try again when you are online.")
            } catch (e: Exception) {
                say(e.message ?: "That did not work")
            }
        }
    }
}

val LocalUi = compositionLocalOf<Ui> { error("No Ui") }
