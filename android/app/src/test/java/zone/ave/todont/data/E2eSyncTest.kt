package zone.ave.todont.data

import zone.ave.todont.sync.ApiError
import zone.ave.todont.sync.SyncApi
import zone.ave.todont.sync.SyncEngine
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.io.IOException
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse

/**
 * The real thing: the repository, the actions and the sync engine against a
 * running todont server. Skipped unless TODONT_E2E_URL, TODONT_E2E_TOKEN and
 * TODONT_E2E_USER are set (README.md says how to start a local server).
 *
 * The check that matters is the last one in each test: a second, empty
 * client pulls everything from the server and must end up with the same rows
 * the first client predicted locally. If the local apply ever drifts from
 * the server's engine, this is where it shows.
 */
class E2eSyncTest {
    private val url = System.getenv("TODONT_E2E_URL")
    private val token = System.getenv("TODONT_E2E_TOKEN")
    private val user = System.getenv("TODONT_E2E_USER")
    private val http = HttpClient.newHttpClient()

    private fun call(method: String, path: String, body: String): String {
        val req = HttpRequest.newBuilder(URI.create(url + path))
            .header("Authorization", "Bearer $token").header("Content-Type", "application/json")
            .method(method, HttpRequest.BodyPublishers.ofString(body)).build()
        val res = try {
            http.send(req, HttpResponse.BodyHandlers.ofString())
        } catch (e: java.net.ConnectException) {
            throw IOException(e)
        }
        if (res.statusCode() !in 200..299) throw ApiError(res.statusCode(), res.body())
        return res.body()
    }

    private val api = object : SyncApi {
        override suspend fun sync(req: SyncRequest): SyncResponse =
            // Decoded exactly as the app decodes it.
            J.decodeFromString(SyncResponse.serializer(), call("POST", "/api/sync", JCompact.encodeToString(SyncRequest.serializer(), req)))
    }

    private class Client(api: SyncApi, user: String) {
        val repo = Repository(MemoryStore())
        val sync = SyncEngine(repo, api)
        val actions = Actions(repo)
        val refused = ArrayList<String>()
        init {
            CoroutineScope(Dispatchers.Unconfined).launch { repo.refused.collect { refused.add(it) } }
            runBlocking { repo.open(user); check(sync.syncNow()) { "first sync failed: ${sync.status.value.message}" } }
        }
        val s get() = repo.snapshot
        fun sync() = runBlocking { assertTrue("sync failed: ${sync.status.value.message}", sync.syncNow()) }
    }

    /** The parts of the state both sides must agree on; clocks and counters are left out. */
    private fun picture(s: Snapshot, projectIds: Set<String>): List<String> {
        val t = s.t
        val out = ArrayList<String>()
        for (p in t.projects.values.filter { it.id in projectIds && it.isLive }) out.add("project ${p.id} ${p.name} ${p.color} ${p.view} ${p.showCompleted} ${p.ownerId} ${p.archivedAt != null}")
        for (m in t.members.values.filter { it.projectId in projectIds && it.isLive }) out.add("member ${m.id} ${m.role} ${m.sortOrder} ${m.favorite} ${m.notifyAdded} ${m.notifyCompleted}")
        for (x in t.sections.values.filter { it.projectId in projectIds && it.isLive }) out.add("section ${x.id} ${x.projectId} ${x.name} ${x.sortOrder} ${x.collapsed}")
        for (x in t.tasks.values.filter { it.projectId in projectIds && it.isLive }) {
            out.add(
                "task ${x.id} p=${x.projectId} s=${x.sectionId} parent=${x.parentId} '${x.title}' '${x.description}' p${x.priority} ${x.labels} " +
                    "${x.dueDate} ${x.dueTime} ${x.recurrence} dl=${x.deadline} dur=${x.durationMin} a=${x.assigneeId} o=${x.sortOrder} c=${x.collapsed} " +
                    "done=${x.completedAt != null} by=${x.completedBy} createdBy=${x.createdBy}",
            )
        }
        val taskIds = t.tasks.values.filter { it.projectId in projectIds }.map { it.id }.toSet()
        for (x in t.comments.values.filter { it.projectId in projectIds && it.isLive }) out.add("comment ${x.id} ${x.taskId} ${x.userId} '${x.content}'")
        for (x in t.reminders.values.filter { it.taskId in taskIds && it.isLive }) out.add("reminder ${x.id} ${x.taskId} ${x.kind} ${x.at} ${x.minutesBefore}")
        return out.sorted()
    }

    @Test
    fun localPredictionsMatchWhatTheServerStores() = runBlocking {
        assumeTrue("no live server configured", !url.isNullOrEmpty() && !token.isNullOrEmpty() && !user.isNullOrEmpty())
        val a = Client(api, user!!)
        val act = a.actions
        assertNotNull("the inbox arrived", a.s.inbox)

        val recipes = act.addProject("recipes ${newId().take(6)}", "orange")
        val shopping = act.addProject("shopping ${newId().take(6)}", "green")
        val dairy = act.addSection(shopping, "dairy")
        val later = act.addSection(shopping, "later")
        val lasagna = act.addTask("[lasagna](https://example.org/l)", recipes, extra = kotlinx.serialization.json.buildJsonObject {
            put("description", "serves **four**"); put("priority", 2); put("labels", labelsJson(listOf("dinner", "dinner", " italian ")))
            put("dueDate", "2026-12-01"); put("dueTime", "18:30"); put("deadline", "2026-12-24"); put("durationMin", 90)
            put("recurrence", recurrenceJson(Recurrence(freq = "week", interval = 2, weekdays = listOf(0, 4), text = "every other mon, fri")))
        }, reminders = listOf(null to 30, "2026-12-01T09:00" to null))
        val mince = act.addTask("450g minced meat", recipes, parentId = lasagna)
        val pasta = act.addTask("pasta", recipes, parentId = lasagna)
        val sheets = act.addTask("sheets", recipes, parentId = pasta)
        val cheese = act.addTask("cheese", recipes, parentId = lasagna)
        act.addComment(lasagna, "use the **big** dish")
        a.sync()

        // The motivating feature, three ways.
        act.complete(listOf(mince))
        act.duplicate(listOf(lasagna), shopping, null)
        act.duplicate(listOf(lasagna), shopping, dairy, subtasksOnly = true)
        act.duplicate(listOf(pasta))
        a.sync()

        // Completing a recurring task moves it on and reopens its subtasks.
        act.complete(listOf(lasagna))
        // Moving, re-parenting, deleting and restoring, with their cascades.
        val solo = act.addTask("solo", shopping, sectionId = dairy)
        act.move(listOf(pasta), shopping, later)
        act.update(cheese) { put("parentId", JsonNull) }
        act.update(cheese) { put("completedAt", JsonPrimitive(1_700_000_000_000)) }
        val gone = act.delete(listOf(solo))
        act.undo(gone)
        act.delete(listOf(sheets))
        act.deleteSection(later)
        act.updateProject(recipes) { put("view", "board"); put("color", "berry"); put("showCompleted", true) }
        act.updateMembership(recipes) { put("favorite", true); put("notifyAdded", true); put("sortOrder", 0.5) }
        act.saveLabel(null, "to buy ${newId().take(4)}", "teal")
        act.saveFilter(null, "urgent", "p1 & today, overdue", "red")
        act.setSetting("theme", JsonPrimitive("dark"))
        act.setSetting("autoReminder", JsonNull)
        act.setSetting("timezone", JsonPrimitive("Europe/Berlin"))
        a.sync()
        assertEquals("the server refused nothing", emptyList<String>(), a.refused)
        assertEquals(0, a.repo.pending.value)

        // Sharing goes through its own endpoint; the new member then arrives by sync.
        call("POST", "/api/projects/$shopping/members", """{"name":"kiwi"}""")
        a.sync()
        assertTrue(a.s.isShared(shopping))
        val kiwi = a.s.membersOf(shopping).first { it.userId != user }.userId
        act.update(solo) { put("assigneeId", kiwi) }
        act.duplicate(listOf(solo))
        act.duplicate(listOf(solo), recipes, null)
        a.sync()
        assertEquals(emptyList<String>(), a.refused)

        val mine = setOf(recipes, shopping)
        val local = picture(a.s, mine)
        val b = Client(api, user)
        assertEquals(local.joinToString("\n"), picture(b.s, mine).joinToString("\n"))
        assertEquals("dark", b.s.theme)
        assertNull(b.s.autoReminder)
        assertEquals("Europe/Berlin", b.s.timezone)
        assertTrue(b.s.filters.any { it.query == "p1 & today, overdue" })
        assertTrue(b.s.labels.any { it.name.startsWith("to_buy_") })

        // And the other direction: what b does reaches a as an incremental pull.
        b.actions.deleteProject(recipes)
        b.actions.complete(listOf(solo))
        b.sync()
        a.sync()
        assertNull(a.s.project(recipes))
        assertTrue(a.s.t.tasks.values.none { it.projectId == recipes })
        assertNotNull(a.s.task(solo)!!.completedAt)
        assertEquals(picture(b.s, mine).joinToString("\n"), picture(a.s, mine).joinToString("\n"))
    }
}
