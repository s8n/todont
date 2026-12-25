package zone.ave.todont.data

import zone.ave.todont.logic.DuplicateTarget
import zone.ave.todont.logic.childrenIndex
import zone.ave.todont.logic.duplicateOps
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** The local optimistic apply against the behavior documented in PROTOCOL.md and server/src/sync/engine.ts. */
class ApplyTest {
    private val me = "u1"
    private lateinit var t: Tables
    private var now = 1000L

    private fun put(table: String, id: String, build: kotlinx.serialization.json.JsonObjectBuilder.() -> Unit) =
        applyOp(t, Op("put", table, id, buildJsonObject(build)), me, ++now)

    private fun task(id: String, project: String = "recipes", parent: String? = null, section: String? = null, title: String = id) =
        put("tasks", id) {
            put("projectId", project); put("title", title)
            if (parent != null) put("parentId", parent)
            if (section != null) put("sectionId", section)
        }

    @Before
    fun setUp() {
        t = Tables()
        t.users[me] = User(id = me, name = "ave")
        t.projects["inbox"] = Project(id = "inbox", name = "Inbox", isInbox = true, ownerId = me)
        t.members[memberId("inbox", me)] = Member(id = memberId("inbox", me), projectId = "inbox", userId = me, role = "owner")
        put("projects", "recipes") { put("name", "recipes") }
        put("projects", "shopping") { put("name", "shopping list") }
        // lasagna > (mince, pasta > (sheets), cheese)
        task("lasagna"); task("mince", parent = "lasagna"); task("pasta", parent = "lasagna")
        task("sheets", parent = "lasagna"); task("cheese", parent = "lasagna")
        // Nested deeper than subtasks now go, as from before that rule.
        t.tasks["sheets"] = t.tasks["sheets"]!!.copy(parentId = "pasta")
    }

    @Test
    fun creatingAProjectAlsoCreatesTheOwnersMembership() {
        val m = t.members[memberId("recipes", me)]!!
        assertEquals("owner", m.role)
        assertEquals(1.0, m.sortOrder, 0.0)
        assertEquals(2.0, t.members[memberId("shopping", me)]!!.sortOrder, 0.0)
        assertEquals(me, t.projects["recipes"]!!.ownerId)
    }

    @Test
    fun aMemberSetsTheirOwnAssistantAccess() {
        val id = memberId("recipes", me)
        assertEquals("rw", t.members[id]!!.mcpAccess)
        put("members", id) { put("mcpAccess", "ro") }
        assertEquals("ro", t.members[id]!!.mcpAccess)
        assertThrows(OpError::class.java) { put("members", id) { put("mcpAccess", "all") } }
        assertEquals("ro", t.members[id]!!.mcpAccess)
    }

    @Test
    fun aTaskNeedsATitleAndAProjectTheUserBelongsTo() {
        assertThrows(OpError::class.java) { put("tasks", "x") { put("projectId", "recipes"); put("title", "  ") } }
        assertThrows(OpError::class.java) { put("tasks", "x") { put("projectId", "nope"); put("title", "x") } }
        assertNull(t.tasks["x"])
    }

    @Test
    fun serverOnlyFieldsAreIgnored() {
        put("tasks", "x") { put("projectId", "recipes"); put("title", "x"); put("createdBy", "someone") }
        assertEquals(me, t.tasks["x"]!!.createdBy)
        put("projects", "recipes") { put("isInbox", true); put("ownerId", "someone") }
        assertFalse(t.projects["recipes"]!!.isInbox)
        assertEquals(me, t.projects["recipes"]!!.ownerId)
    }

    @Test
    fun subtasksGoOneLevelDeep() {
        task("curry"); task("rice", parent = "curry")
        // A task with subtasks can't become a subtask, and a subtask can't take one.
        assertThrows(OpError::class.java) { put("tasks", "curry") { put("parentId", "lasagna") } }
        assertThrows(OpError::class.java) { put("tasks", "rice") { put("parentId", "mince") } }
        // A task added under a subtask (offline, say) goes under its top-level task.
        task("salt", parent = "mince")
        assertEquals("lasagna", t.tasks["salt"]!!.parentId)
        // One nested deeper from before may stay where it is, or go to the top level, but not elsewhere.
        put("tasks", "sheets") { put("title", "lasagna sheets") }
        assertEquals("pasta", t.tasks["sheets"]!!.parentId)
        assertThrows(OpError::class.java) { put("tasks", "sheets") { put("parentId", "mince") } }
        put("tasks", "rice") { put("parentId", JsonNull) }
        put("tasks", "curry") { put("parentId", "lasagna") }
        assertEquals("lasagna", t.tasks["curry"]!!.parentId)
    }

    @Test
    fun deletingATaskDeletesItsSubtasksAtAnyDepth() {
        applyOp(t, Op("del", "tasks", "lasagna"), me, 5000)
        for (id in listOf("lasagna", "mince", "pasta", "sheets", "cheese")) assertEquals(5000L, t.tasks[id]!!.deletedAt)
    }

    @Test
    fun restoreBringsBackOnlyWhatWasDeletedInTheSameStep() {
        applyOp(t, Op("del", "tasks", "cheese"), me, 4000)
        applyOp(t, Op("del", "tasks", "lasagna"), me, 5000)
        applyOp(t, Op("restore", "tasks", "lasagna"), me, 6000)
        for (id in listOf("lasagna", "mince", "pasta", "sheets")) assertTrue(id, t.tasks[id]!!.isLive)
        assertFalse(t.tasks["cheese"]!!.isLive)
    }

    @Test
    fun restoringASubtaskWhoseParentIsGoneMakesItTopLevel() {
        applyOp(t, Op("del", "tasks", "sheets"), me, 4000)
        applyOp(t, Op("del", "tasks", "pasta"), me, 5000)
        applyOp(t, Op("restore", "tasks", "sheets"), me, 6000)
        assertTrue(t.tasks["sheets"]!!.isLive)
        assertNull(t.tasks["sheets"]!!.parentId)
    }

    @Test
    fun completingCompletesOpenSubtasks() {
        put("tasks", "mince") { put("completedAt", 111) }
        applyOp(t, Op("complete", "tasks", "lasagna", at = 9000, today = "2026-12-08"), me, 9001)
        assertEquals(9000L, t.tasks["lasagna"]!!.completedAt)
        assertEquals(me, t.tasks["lasagna"]!!.completedBy)
        assertEquals(111L, t.tasks["mince"]!!.completedAt) // already done: untouched
        assertEquals(9000L, t.tasks["sheets"]!!.completedAt)
    }

    @Test
    fun putWithCompletedAtCascadesAndReopeningDoesNot() {
        put("tasks", "lasagna") { put("completedAt", 7000) }
        assertEquals(7000L, t.tasks["sheets"]!!.completedAt)
        put("tasks", "lasagna") { put("completedAt", JsonNull) }
        assertNull(t.tasks["lasagna"]!!.completedAt)
        assertNull(t.tasks["lasagna"]!!.completedBy)
        assertEquals(7000L, t.tasks["sheets"]!!.completedAt)
    }

    @Test
    fun completingARecurringTaskMovesItOnAndReopensSubtasks() {
        put("tasks", "lasagna") {
            put("dueDate", "2026-12-01")
            put("recurrence", buildJsonObject { put("freq", "week"); put("interval", 1); put("text", "every week") })
        }
        put("tasks", "mince") { put("completedAt", 111) }
        applyOp(t, Op("complete", "tasks", "lasagna", at = 9000, today = "2026-12-08"), me, 9001)
        val l = t.tasks["lasagna"]!!
        assertNull(l.completedAt)
        assertEquals("2026-12-15", l.dueDate)
        assertNull(t.tasks["mince"]!!.completedAt)
    }

    @Test
    fun aCompletionForAnotherDateIsSkipped() {
        put("tasks", "lasagna") {
            put("dueDate", "2026-12-08")
            put("recurrence", buildJsonObject { put("freq", "week"); put("interval", 1); put("text", "every week") })
        }
        // Two devices complete the 8 December occurrence; only the first moves the task on.
        applyOp(t, Op.complete("lasagna", 9000, "2026-12-08", "2026-12-08"), me, 9001)
        assertEquals("2026-12-15", t.tasks["lasagna"]!!.dueDate)
        applyOp(t, Op.complete("lasagna", 9002, "2026-12-08", "2026-12-08"), me, 9003)
        assertEquals("2026-12-15", t.tasks["lasagna"]!!.dueDate)
        assertNull(t.tasks["lasagna"]!!.completedAt)
        // An undated task completed as undated is completed; one that got a date meanwhile is not.
        put("tasks", "mince") { }
        applyOp(t, Op.complete("mince", 9004, "2026-12-08", null), me, 9005)
        assertEquals(9004L, t.tasks["mince"]!!.completedAt)
        put("tasks", "sheets") { put("dueDate", "2026-12-09") }
        applyOp(t, Op.complete("sheets", 9006, "2026-12-08", null), me, 9007)
        assertNull(t.tasks["sheets"]!!.completedAt)
        // Without due (an op from an older build) there is no check.
        applyOp(t, Op("complete", "tasks", "sheets", at = 9008, today = "2026-12-08"), me, 9009)
        assertEquals(9008L, t.tasks["sheets"]!!.completedAt)
    }

    @Test
    fun aMonthlyRuleKeepsTheDayItStartedOn() {
        put("tasks", "lasagna") {
            put("dueDate", "2027-01-31")
            put("recurrence", buildJsonObject { put("freq", "month"); put("interval", 1); put("text", "every month") })
        }
        applyOp(t, Op.complete("lasagna", 9000, "2027-01-31", "2027-01-31"), me, 9001)
        assertEquals("2027-02-28", t.tasks["lasagna"]!!.dueDate)
        assertEquals(31, t.tasks["lasagna"]!!.recurrence!!.monthDay)
        applyOp(t, Op.complete("lasagna", 9002, "2027-02-28", "2027-02-28"), me, 9003)
        assertEquals("2027-03-31", t.tasks["lasagna"]!!.dueDate)
    }

    @Test
    fun aNewSubtaskFollowsItsParentToItsNewProject() {
        // Added offline under lasagna while it still was in recipes; it has moved to shopping since.
        put("tasks", "lasagna") { put("projectId", "shopping") }
        put("tasks", "salt") { put("projectId", "recipes"); put("title", "salt"); put("parentId", "lasagna") }
        assertEquals("shopping", t.tasks["salt"]!!.projectId)
        assertEquals("lasagna", t.tasks["salt"]!!.parentId)
    }

    @Test
    fun aRecurringTaskPastItsEndDateCompletesForGood() {
        put("tasks", "lasagna") {
            put("dueDate", "2026-12-08")
            put("recurrence", buildJsonObject { put("freq", "day"); put("until", "2026-12-08"); put("text", "every day until 8 dec") })
        }
        applyOp(t, Op("complete", "tasks", "lasagna", at = 9000, today = "2026-12-08"), me, 9001)
        assertEquals(9000L, t.tasks["lasagna"]!!.completedAt)
    }

    @Test
    fun movingToAnotherProjectTakesSubtasksAndResetsSectionAndParent() {
        put("sections", "s1") { put("projectId", "recipes"); put("name", "italian") }
        put("tasks", "lasagna") { put("sectionId", "s1") }
        assertEquals("s1", t.tasks["sheets"]!!.sectionId)
        put("tasks", "pasta") { put("projectId", "shopping") }
        val pasta = t.tasks["pasta"]!!
        assertEquals("shopping", pasta.projectId)
        assertNull(pasta.parentId)
        assertNull(pasta.sectionId)
        assertEquals("shopping", t.tasks["sheets"]!!.projectId)
        assertEquals("pasta", t.tasks["sheets"]!!.parentId)
        assertEquals("recipes", t.tasks["mince"]!!.projectId)
    }

    @Test
    fun aSubtaskTakesItsParentsSectionAndLoopsAreRefused() {
        put("sections", "s1") { put("projectId", "recipes"); put("name", "italian") }
        task("solo", section = "s1")
        put("tasks", "cheese") { put("parentId", "solo") }
        assertEquals("s1", t.tasks["cheese"]!!.sectionId)
        val before = t.tasks["lasagna"]
        assertThrows(OpError::class.java) { put("tasks", "lasagna") { put("parentId", "sheets") } }
        assertTrue(before === t.tasks["lasagna"])
    }

    @Test
    fun deletingASectionDeletesItsTasks() {
        put("sections", "s1") { put("projectId", "recipes"); put("name", "italian") }
        put("tasks", "lasagna") { put("sectionId", "s1") }
        task("other")
        applyOp(t, Op("del", "sections", "s1"), me, 5000)
        assertFalse(t.sections["s1"]!!.isLive)
        assertFalse(t.tasks["lasagna"]!!.isLive)
        assertFalse(t.tasks["sheets"]!!.isLive)
        assertTrue(t.tasks["other"]!!.isLive)
    }

    @Test
    fun deletingAProjectForgetsEverythingInItButNeverTheInbox() {
        applyOp(t, Op("del", "projects", "recipes"), me, 5000)
        assertNull(t.projects["recipes"])
        assertTrue(t.tasks.values.none { it.projectId == "recipes" })
        assertNull(t.members[memberId("recipes", me)])
        assertThrows(OpError::class.java) { applyOp(t, Op("del", "projects", "inbox"), me, 5001) }
    }

    @Test
    fun renamingAndDeletingALabelRewritesTasks() {
        put("labels", "l1") { put("name", "to buy") }
        assertEquals("to_buy", t.labels["l1"]!!.name)
        put("tasks", "mince") { put("labels", kotlinx.serialization.json.JsonArray(listOf(kotlinx.serialization.json.JsonPrimitive("to_buy"), kotlinx.serialization.json.JsonPrimitive("meat")))) }
        put("labels", "l1") { put("name", "buy") }
        assertEquals(listOf("buy", "meat"), t.tasks["mince"]!!.labels)
        applyOp(t, Op("del", "labels", "l1"), me, 5000)
        assertEquals(listOf("meat"), t.tasks["mince"]!!.labels)
    }

    @Test
    fun settingsMergeKeyByKey() {
        put("settings", me) { put("data", buildJsonObject { put("theme", "light"); put("themeAndroid", "dark"); put("weekStart", 0) }) }
        put("settings", me) { put("data", buildJsonObject { put("weekStart", 6); put("autoReminder", JsonNull) }) }
        val s = Snapshot(t, me)
        assertEquals("dark", s.theme)
        assertEquals(6, s.weekStart)
        assertNull(s.autoReminder)
        assertEquals(0, Snapshot(Tables(), me).autoReminder)
    }

    @Test
    fun notifyChoicesMergeKeyByKey() {
        put("settings", me) { put("data", buildJsonObject { put("notify", buildJsonObject { put("comments", false); put("assigned", true) }) }) }
        assertEquals(setOf("comments"), Snapshot(t, me).notifyOff)
        put("settings", me) { put("data", buildJsonObject { put("notify", buildJsonObject { put("memberLeft", false) }) }) }
        assertEquals(setOf("comments", "memberLeft"), Snapshot(t, me).notifyOff)
        put("settings", me) { put("data", buildJsonObject { put("accent", "teal"); put("notify", buildJsonObject { put("comments", true); put("memberLeft", true) }) }) }
        val s = Snapshot(t, me)
        assertEquals(emptySet<String>(), s.notifyOff)
        assertEquals("teal", s.accent)
        assertEquals("lamp", Snapshot(Tables(), me).accent)
    }

    @Test
    fun showCompletedBelongsToTheProject() {
        put("projects", "recipes") { put("showCompleted", true); put("view", "calendar") }
        assertEquals(true, t.projects["recipes"]!!.showCompleted)
        assertEquals("calendar", t.projects["recipes"]!!.view)
        // A new project starts without it, and its membership with both notification switches off.
        put("projects", "fresh") { put("name", "fresh") }
        assertEquals(false, t.projects["fresh"]!!.showCompleted)
        val m = t.members[memberId("fresh", me)]!!
        assertEquals(false, m.notifyAdded)
        assertEquals(false, m.notifyCompleted)
    }

    @Test
    fun aSectionHasItsOwnShowCompleted() {
        put("sections", "s1") { put("projectId", "recipes"); put("name", "italian") }
        assertEquals(false, t.sections["s1"]!!.showCompleted)
        put("sections", "s1") { put("showCompleted", true) }
        assertEquals(true, t.sections["s1"]!!.showCompleted)
        assertEquals(false, t.sections["s1"]!!.hideChecks)
        put("sections", "s1") { put("hideChecks", true) }
        assertEquals(true, t.sections["s1"]!!.hideChecks)
        assertEquals(true, t.sections["s1"]!!.showCompleted)
        assertEquals("italian", t.sections["s1"]!!.name)
    }

    @Test
    fun aMemberSetsTheirOwnNotificationSwitches() {
        val id = memberId("recipes", me)
        put("members", id) { put("notifyAdded", true); put("role", "member"); put("showCompleted", true) }
        val m = t.members[id]!!
        assertEquals(true, m.notifyAdded)
        assertEquals(false, m.notifyCompleted)
        assertEquals("owner", m.role)
        // Someone else's membership is not theirs to change.
        t.users["u2"] = User(id = "u2", name = "sam")
        t.members[memberId("recipes", "u2")] = Member(id = memberId("recipes", "u2"), projectId = "recipes", userId = "u2")
        assertThrows(OpError::class.java) { put("members", memberId("recipes", "u2")) { put("notifyCompleted", true) } }
    }

    @Test
    fun clearingTheDueDateClearsTimeAndRecurrence() {
        put("tasks", "mince") {
            put("dueDate", "2026-12-08"); put("dueTime", "17:00")
            put("recurrence", buildJsonObject { put("freq", "day"); put("text", "daily") })
        }
        put("tasks", "mince") { put("dueDate", JsonNull) }
        assertNull(t.tasks["mince"]!!.dueTime)
        assertNull(t.tasks["mince"]!!.recurrence)
    }

    // ---- duplicate: the reason the app exists ------------------------------

    private fun ids(): () -> String {
        var n = 0
        return { "copy${++n}" }
    }

    @Test
    fun duplicateToAnotherProjectDeepCopiesUncompleted() {
        put("tasks", "mince") { put("completedAt", 111); put("priority", 2); put("description", "500g") }
        val ops = duplicateOps(t.tasks["lasagna"]!!, childrenIndex(t.tasks.values), DuplicateTarget("shopping", null, null, 1.0), now = 7000, makeId = ids())
        assertEquals(5, ops.size)
        for (op in ops) applyOp(t, op, me, 7000)
        val copies = t.tasks.values.filter { it.projectId == "shopping" }
        assertEquals(5, copies.size)
        assertTrue(copies.all { it.completedAt == null && it.completedBy == null && it.createdAt == 7000L })
        val root = copies.single { it.parentId == null }
        assertEquals("lasagna", root.title)
        val idx = childrenIndex(t.tasks.values)
        // Subtasks go one level deep: the copy of sheets (under pasta, from before that rule) comes under the copied lasagna.
        assertEquals(listOf("mince", "pasta", "sheets", "cheese"), idx[root.id]!!.map { it.title })
        val mince = idx[root.id]!!.first()
        assertEquals(2, mince.priority)
        assertEquals("500g", mince.description)
        val pasta = idx[root.id]!![1]
        assertNull(idx[pasta.id])
        // The originals are untouched.
        assertEquals(111L, t.tasks["mince"]!!.completedAt)
        assertEquals("recipes", t.tasks["lasagna"]!!.projectId)
    }

    @Test
    fun copySubtasksOnlyLeavesTheParentOutAndNumbersThemFromTheTarget() {
        put("sections", "s9") { put("projectId", "shopping"); put("name", "food") }
        val ops = duplicateOps(
            t.tasks["lasagna"]!!, childrenIndex(t.tasks.values), DuplicateTarget("shopping", "s9", null, 10.0),
            now = 7000, subtasksOnly = true, makeId = ids(),
        )
        for (op in ops) applyOp(t, op, me, 7000)
        val top = t.tasks.values.filter { it.projectId == "shopping" && it.parentId == null }.sortedBy { it.sortOrder }
        assertEquals(listOf("mince", "pasta", "cheese"), top.map { it.title })
        assertEquals(listOf(10.0, 11.0, 12.0), top.map { it.sortOrder })
        assertTrue(top.all { it.sectionId == "s9" })
        val sheets = t.tasks.values.single { it.projectId == "shopping" && it.title == "sheets" }
        assertEquals(top[1].id, sheets.parentId)
        assertEquals("s9", sheets.sectionId)
        assertTrue(t.tasks.values.none { it.projectId == "shopping" && it.title == "lasagna" })
    }

    @Test
    fun duplicateDropsTheAssigneeOutsideItsProject() {
        t.users["u2"] = User(id = "u2", name = "sam")
        t.members[memberId("recipes", "u2")] = Member(id = memberId("recipes", "u2"), projectId = "recipes", userId = "u2")
        put("tasks", "cheese") { put("assigneeId", "u2") }
        assertEquals("u2", t.tasks["cheese"]!!.assigneeId)
        val idx = childrenIndex(t.tasks.values)
        val same = duplicateOps(t.tasks["cheese"]!!, idx, DuplicateTarget("recipes", null, null, 5.0), now = 1, makeId = { "a" })
        val other = duplicateOps(t.tasks["cheese"]!!, idx, DuplicateTarget("shopping", null, null, 5.0), now = 1, makeId = { "b" })
        for (op in same + other) applyOp(t, op, me, 7000)
        assertEquals("u2", t.tasks["a"]!!.assigneeId)
        assertNull(t.tasks["b"]!!.assigneeId)
    }

    // ---- undo ---------------------------------------------------------------

    private fun roundTrip(vararg ops: Op) {
        val before = t.copy()
        val after = t.copy()
        for (op in ops) applyOp(after, op, me, 8000)
        val undo = undoOps(before, after)
        assertTrue(undo.isNotEmpty())
        for (op in undo) applyOp(after, op, me, 8500)
        for ((id, b) in before.tasks) {
            val a = after.tasks[id]!!
            assertEquals(id, b.copy(updatedAt = 0, completedBy = null), a.copy(updatedAt = 0, completedBy = null))
        }
        assertTrue(after.tasks.values.none { it.isLive && !before.tasks.containsKey(it.id) })
    }

    @Test fun undoOfDelete() = roundTrip(Op("del", "tasks", "lasagna"))

    @Test fun undoOfSectionDeleteBringsItsTasksBackIntoIt() {
        put("sections", "dairy") { put("projectId", "shopping"); put("name", "dairy") }
        task("milk", project = "shopping", section = "dairy"); task("butter", project = "shopping", section = "dairy")
        val before = t.copy()
        val after = t.copy()
        applyOp(after, Op("del", "sections", "dairy"), me, 8000)
        val undo = undoOps(before, after)
        // The section first, so the tasks have it to go back into.
        assertEquals(Op("restore", "sections", "dairy"), undo.first())
        for (op in undo) applyOp(after, op, me, 8500)
        assertTrue(after.sections["dairy"]!!.isLive)
        assertEquals("dairy", after.tasks["milk"]!!.sectionId)
        assertEquals("dairy", after.tasks["butter"]!!.sectionId)
        assertTrue(after.tasks["milk"]!!.isLive)
    }

    @Test fun undoOfComplete() {
        put("tasks", "mince") { put("completedAt", 111) }
        roundTrip(Op("complete", "tasks", "lasagna", at = 8000, today = "2026-12-08"))
    }

    @Test fun undoOfRecurringComplete() {
        put("tasks", "lasagna") {
            put("dueDate", "2026-12-01")
            put("recurrence", buildJsonObject { put("freq", "week"); put("interval", 1); put("text", "every week") })
        }
        put("tasks", "mince") { put("completedAt", 111) }
        roundTrip(Op("complete", "tasks", "lasagna", at = 8000, today = "2026-12-08"))
    }

    @Test fun undoOfMoveToAnotherProject() {
        put("sections", "s1") { put("projectId", "recipes"); put("name", "italian") }
        put("tasks", "lasagna") { put("sectionId", "s1") }
        roundTrip(Op("put", "tasks", "lasagna", buildJsonObject { put("projectId", "shopping") }))
    }

    @Test fun undoOfMovingASubtaskToAnotherProject() =
        roundTrip(Op("put", "tasks", "mince", buildJsonObject { put("projectId", "shopping") }))

    @Test fun undoOfDuplicate() {
        val ops = duplicateOps(t.tasks["lasagna"]!!, childrenIndex(t.tasks.values), DuplicateTarget("shopping", null, null, 1.0), now = 7000)
        roundTrip(*ops.toTypedArray())
    }

    @Test
    fun opsSurviveTheWireFormat() {
        val op = Op("complete", "tasks", "lasagna", at = 5, today = "2026-12-08")
        assertEquals("""{"op":"complete","table":"tasks","id":"lasagna","at":5,"today":"2026-12-08"}""", JCompact.encodeToString(Op.serializer(), op))
        val del = JCompact.encodeToString(Op.serializer(), Op("del", "tasks", "x"))
        assertEquals("""{"op":"del","table":"tasks","id":"x"}""", del)
        val put = JCompact.encodeToString(Op.serializer(), Op("put", "tasks", "x", buildJsonObject { put("dueDate", JsonNull) }))
        assertEquals("""{"op":"put","table":"tasks","id":"x","fields":{"dueDate":null}}""", put)
        assertNotNull(JCompact.decodeFromString(Op.serializer(), put).fields)
        assertEquals(JsonObject(mapOf("dueDate" to JsonNull)), JCompact.decodeFromString(Op.serializer(), put).fields)
        // due is sent only on complete ops that set it, and then even when null.
        val dated = JCompact.encodeToString(Op.serializer(), Op.complete("lasagna", 5, "2026-12-08", "2026-12-01"))
        assertEquals("""{"op":"complete","table":"tasks","id":"lasagna","at":5,"today":"2026-12-08","due":"2026-12-01"}""", dated)
        val undated = JCompact.encodeToString(Op.serializer(), Op.complete("lasagna", 5, "2026-12-08", null))
        assertEquals("""{"op":"complete","table":"tasks","id":"lasagna","at":5,"today":"2026-12-08","due":null}""", undated)
        assertEquals(Op.complete("lasagna", 5, "2026-12-08", null), JCompact.decodeFromString(Op.serializer(), undated))
        assertEquals(Op.complete("lasagna", 5, "2026-12-08", "2026-12-01"), J.decodeFromString(Op.serializer(), dated))
        assertFalse(JCompact.decodeFromString(Op.serializer(), JCompact.encodeToString(Op.serializer(), op)).checkDue)
    }
}
