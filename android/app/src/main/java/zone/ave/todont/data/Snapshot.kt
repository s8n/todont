package zone.ave.todont.data

import zone.ave.todont.logic.DateStr
import zone.ave.todont.logic.FilterContext
import zone.ave.todont.logic.bottomTabs
import zone.ave.todont.logic.bySortOrder
import zone.ave.todont.logic.childrenIndex
import zone.ave.todont.logic.descendants
import zone.ave.todont.logic.todayIn
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.intOrNull

/**
 * One frozen state of the local data, with the lookups screens keep asking
 * for worked out once and on demand.
 */
class Snapshot(val t: Tables, val userId: String) {
    val me: User? get() = t.users[userId]

    private val settingsData get() = t.settings[userId]?.data
    private fun setting(key: String): JsonPrimitive? = (settingsData?.get(key) as? JsonPrimitive)?.takeIf { it !is JsonNull }

    val timezone: String? get() = setting("timezone")?.content
    val weekStart: Int get() = setting("weekStart")?.intOrNull ?: 0
    val unfurl: Boolean get() = setting("unfurl")?.booleanOrNull ?: true
    /** The Android app's own theme; `theme` without the suffix is the web app's and is not read here. */
    val theme: String get() = setting("themeAndroid")?.content ?: "system"
    val home: String get() = setting("home")?.content ?: "today"
    /** False when the user switched off motion that is only for show. */
    val animations: Boolean get() = setting("animations")?.booleanOrNull ?: true
    val accent: String get() = setting("accent")?.content ?: "lamp"

    /** The account-level notification kinds that are switched off; a kind that is not listed is on. */
    val notifyOff: Set<String>
        get() = (settingsData?.get("notify") as? JsonObject).orEmpty()
            .filterValues { (it as? JsonPrimitive)?.booleanOrNull == false }.keys

    /** Minutes before a timed task to remind automatically; null means off. Absent means 0. */
    val autoReminder: Int?
        get() {
            val v = settingsData?.get("autoReminder") ?: return 0
            return if (v is JsonNull) null else (v as? JsonPrimitive)?.intOrNull ?: 0
        }

    /** This user's membership row per project. */
    val myMembers: Map<String, Member> by lazy {
        t.members.values.filter { it.userId == userId && it.isLive }.associateBy { it.projectId }
    }

    private val visibleProjects: List<Project> by lazy {
        t.projects.values.filter { it.isLive && myMembers.containsKey(it.id) }
            .sortedWith(compareBy<Project> { !it.isInbox }.thenBy { myMembers[it.id]?.sortOrder ?: 0.0 }.thenBy { it.createdAt }.thenBy { it.id })
    }

    /** Projects in sidebar order, inbox first, archived ones left out. */
    val projects: List<Project> by lazy { visibleProjects.filter { it.archivedAt == null } }
    val archivedProjects: List<Project> by lazy { visibleProjects.filter { it.archivedAt != null } }
    /** The bottom bar's tabs, Browse left out: "inbox", "today", "upcoming" or a project id. */
    val tabs: List<String> by lazy {
        val stored = (settingsData?.get("tabs") as? JsonArray)?.mapNotNull { v -> (v as? JsonPrimitive)?.takeIf { it.isString }?.content }
        bottomTabs(stored) { id -> projects.any { it.id == id && !it.isInbox } }
    }
    val inbox: Project? by lazy { projects.firstOrNull { it.isInbox } }
    private val activeProjectIds: Set<String> by lazy { projects.map { it.id }.toSet() }

    fun project(id: String?): Project? = id?.let { t.projects[it] }?.takeIf { it.isLive }
    fun task(id: String?): Task? = id?.let { t.tasks[it] }?.takeIf { it.isLive }
    fun user(id: String?): User? = id?.let { t.users[it] }

    /** Live tasks, done or not, in projects that are not archived. */
    val liveTasks: List<Task> by lazy { t.tasks.values.filter { it.isLive && it.projectId in activeProjectIds } }
    /** Those and the ones in archived projects, for search. */
    val allTasks: List<Task> by lazy { t.tasks.values.filter { it.isLive && it.projectId in myMembers } }
    val openTasks: List<Task> by lazy { liveTasks.filter { it.completedAt == null } }
    val children: Map<String, List<Task>> by lazy { childrenIndex(t.tasks.values) }
    fun descendantsOf(id: String): List<Task> = descendants(id, children)

    val tasksByProject: Map<String, List<Task>> by lazy { t.tasks.values.filter { it.isLive }.groupBy { it.projectId } }
    val openCounts: Map<String, Int> by lazy { openTasks.groupingBy { it.projectId }.eachCount() }

    fun sections(projectId: String): List<Section> =
        t.sections.values.filter { it.projectId == projectId && it.isLive }
            .sortedWith(compareBy<Section> { it.sortOrder }.thenBy { it.createdAt }.thenBy { it.id })

    /** Whether the section a task is in shows its tasks without checkboxes. */
    fun hidesCheck(task: Task): Boolean = task.sectionId?.let { t.sections[it] }?.hideChecks == true

    val allSections: List<Section> by lazy { t.sections.values.filter { it.isLive } }

    private val memberCounts: Map<String, Int> by lazy { t.members.values.filter { it.isLive }.groupingBy { it.projectId }.eachCount() }
    fun isShared(projectId: String): Boolean = (memberCounts[projectId] ?: 0) > 1

    fun membersOf(projectId: String): List<Member> =
        t.members.values.filter { it.projectId == projectId && it.isLive }.sortedBy { it.joinedAt }

    val commentCounts: Map<String, Int> by lazy {
        t.comments.values.filter { it.isLive && it.taskId != null }.groupingBy { it.taskId!! }.eachCount()
    }
    fun comments(taskId: String): List<Comment> =
        t.comments.values.filter { it.taskId == taskId && it.isLive }.sortedBy { it.createdAt }
    /** Comments on the project itself, not on one of its tasks. */
    fun projectComments(projectId: String): List<Comment> =
        t.comments.values.filter { it.projectId == projectId && it.taskId == null && it.isLive }.sortedBy { it.createdAt }
    fun reminders(taskId: String): List<Reminder> =
        t.reminders.values.filter { it.taskId == taskId && it.isLive && it.userId == userId }.sortedBy { it.id }

    val labels: List<Label> by lazy {
        t.labels.values.filter { it.isLive && it.userId == userId }.sortedWith(compareBy<Label> { it.sortOrder }.thenBy { it.name })
    }
    val filters: List<Filter> by lazy {
        t.filters.values.filter { it.isLive && it.userId == userId }.sortedWith(compareBy<Filter> { it.sortOrder }.thenBy { it.name })
    }

    /** Every label name in use: the ones with a row first, then names that only occur on tasks. */
    val labelNames: List<String> by lazy {
        val named = labels.map { it.name }
        named + liveTasks.flatMap { it.labels }.distinct().filter { it !in named }.sorted()
    }

    fun today(now: Long = System.currentTimeMillis()): DateStr = todayIn(null, now)

    fun filterContext(today: DateStr): FilterContext = FilterContext(
        today = today,
        me = userId,
        projectName = { t.projects[it]?.name },
        sectionName = { t.sections[it]?.name },
        userName = { t.users[it]?.name },
        isShared = { isShared(it) },
        dateOf = { todayIn(null, it) },
    )

    /** Top-level tasks of one section of a project (sectionId null: the ones above any section). */
    fun topLevel(projectId: String, sectionId: String?): List<Task> =
        (tasksByProject[projectId] ?: emptyList()).filter { it.parentId == null && it.sectionId == sectionId }.sortedWith(bySortOrder)

    companion object {
        val EMPTY = Snapshot(Tables(), "")
    }
}
