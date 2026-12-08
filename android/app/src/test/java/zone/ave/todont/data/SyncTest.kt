package zone.ave.todont.data

import zone.ave.todont.sync.SyncEngine
import zone.ave.todont.sync.SyncState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.async
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The sync merge from PROTOCOL.md's client algorithm, against a fake server. */
class SyncTest {
    private val me = "u1"
    private val server = FakeServer().apply { addUser("u1", "ave"); addUser("u2", "kiwi") }
    private val store = MemoryStore()
    private val repo = Repository(store) { 50_000 }
    private val sync = SyncEngine(repo, server.apiFor(me))

    private fun putTask(id: String, project: String = "inbox-u1", title: String = id, extra: JsonObject = JsonObject(emptyMap())) =
        Op("put", "tasks", id, JsonObject(buildJsonObject { put("projectId", project); put("title", title) } + extra))

    private suspend fun ready() {
        repo.open(me)
        assertTrue(sync.syncNow())
    }

    @Test
    fun firstSyncPullsEverythingTheUserCanSee() = runTest {
        ready()
        val s = repo.snapshot
        assertEquals("ave", s.me?.name)
        assertEquals(listOf("inbox-u1"), s.projects.map { it.id })
        assertEquals(server.seq.toString(), store.meta[MetaKeys.SINCE])
    }

    @Test
    fun anEditShowsAtOnceAndIsAcknowledgedBySync() = runTest {
        ready()
        repo.submit(listOf(putTask("t1", title = "green tea")))
        assertEquals("green tea", repo.snapshot.task("t1")?.title)
        assertEquals(1, repo.pending.value)
        assertEquals(1, store.outbox.size)
        assertEquals(0L, repo.snapshot.task("t1")!!.seq) // not from the server yet
        assertTrue(sync.syncNow())
        assertEquals(0, repo.pending.value)
        assertTrue(store.outbox.isEmpty())
        assertTrue(repo.snapshot.task("t1")!!.seq > 0)
        assertEquals("green tea", server.db.tasks["t1"]?.title)
        assertEquals(me, server.db.tasks["t1"]?.createdBy)
    }

    @Test
    fun editsMadeOfflineWaitAndThenGoOutInOrder() = runTest {
        ready()
        server.offline = true
        repo.submit(listOf(putTask("t1")))
        repo.submit(listOf(Op("put", "tasks", "t1", buildJsonObject { put("title", "renamed") })))
        assertFalse(sync.syncNow())
        assertEquals(SyncState.Offline, sync.status.value.state)
        assertEquals(2, repo.pending.value)
        assertEquals("renamed", repo.snapshot.task("t1")?.title)
        server.offline = false
        assertTrue(sync.syncNow())
        assertEquals(SyncState.Idle, sync.status.value.state)
        assertEquals("renamed", server.db.tasks["t1"]?.title)
        assertEquals(0, repo.pending.value)
    }

    @Test
    fun theOutboxSurvivesARestart() = runTest {
        ready()
        server.offline = true
        repo.submit(listOf(putTask("t1")))
        val again = Repository(store) { 60_000 }
        again.open(me)
        assertEquals("t1", again.snapshot.task("t1")?.title)
        assertEquals(1, again.pending.value)
        // Mutation ids carry on after the queued ones.
        again.submit(listOf(putTask("t2")))
        assertEquals(listOf(1L, 2L), store.outbox.map { it.mid })
        server.offline = false
        assertTrue(SyncEngine(again, server.apiFor(me)).syncNow())
        assertNotNull(server.db.tasks["t2"])
    }

    @Test
    fun aRetriedRequestIsNotAppliedTwice() = runTest {
        ready()
        repo.submit(listOf(putTask("t1")))
        // The server applies the op but the answer is lost.
        val req = repo.nextRequest()!!
        server.handle(me, req)
        val seqAfterFirst = server.seq
        assertTrue(sync.syncNow())
        assertEquals(seqAfterFirst, server.seq) // nothing new was written
        assertEquals(0, repo.pending.value)
        assertEquals(1, server.db.tasks.size)
    }

    @Test
    fun aRejectedOpIsDroppedAndItsLocalEffectDisappears() = runTest {
        ready()
        repo.submit(listOf(putTask("t1")))
        assertTrue(sync.syncNow())
        server.refuse.add(2)
        val refused = ArrayList<String>()
        val job = backgroundScope.launchCollect(repo.refused) { refused.add(it) }
        repo.submit(listOf(Op("put", "tasks", "t1", buildJsonObject { put("title", "never") })))
        repo.submit(listOf(putTask("t2")))
        assertEquals("never", repo.snapshot.task("t1")?.title)
        assertTrue(sync.syncNow())
        testScheduler.advanceUntilIdle()
        assertEquals("t1", repo.snapshot.task("t1")?.title)
        assertNotNull(repo.snapshot.task("t2"))
        assertEquals(0, repo.pending.value)
        assertEquals(listOf("Refused by the test"), refused)
        job.cancel()
    }

    @Test
    fun opsQueuedDuringASyncAreReappliedOverPulledRows() = runTest {
        ready()
        repo.submit(listOf(putTask("t1", title = "one")))
        val req = repo.nextRequest()!!
        // While the request is in flight the user edits again, and another device renames the task.
        repo.submit(listOf(Op("put", "tasks", "t1", buildJsonObject { put("priority", 1) })))
        val res = server.handle(me, req)
        repo.applyResponse(res)
        assertEquals(1, repo.pending.value)
        assertEquals(1, repo.snapshot.task("t1")!!.priority) // still shown, from the outbox
        assertEquals(4, store.tables.tasks["t1"]!!.priority) // the stored row is the server's
        server.mutate { it.tasks["t1"] = it.tasks["t1"]!!.copy(title = "from elsewhere") }
        assertTrue(sync.syncNow())
        val t = repo.snapshot.task("t1")!!
        assertEquals("from elsewhere", t.title)
        assertEquals(1, t.priority)
    }

    @Test
    fun remoteChangesAndTombstonesArrive() = runTest {
        ready()
        repo.submit(listOf(putTask("t1"), putTask("t2")))
        assertTrue(sync.syncNow())
        server.mutate {
            it.tasks["t1"] = it.tasks["t1"]!!.copy(title = "edited remotely")
            it.tasks["t2"] = it.tasks["t2"]!!.copy(deletedAt = 99)
        }
        assertTrue(sync.syncNow())
        assertEquals("edited remotely", repo.snapshot.task("t1")?.title)
        assertNull(repo.snapshot.task("t2"))
        // The tombstone is kept, so the delete can still be undone.
        repo.submit(listOf(Op("restore", "tasks", "t2")))
        assertNotNull(repo.snapshot.task("t2"))
        assertTrue(sync.syncNow())
        assertTrue(server.db.tasks["t2"]!!.isLive)
    }

    @Test
    fun resetReplacesTheLocalCopy() = runTest {
        ready()
        repo.submit(listOf(putTask("t1")))
        assertTrue(sync.syncNow())
        // The server was restored from an older backup: its counter is behind ours and t1 never existed.
        server.db.tasks.clear()
        server.seq = 0
        server.mutate { it.tasks["other"] = Task(id = "other", projectId = "inbox-u1", title = "other") }
        repo.submit(listOf(putTask("t3")))
        assertTrue(sync.syncNow())
        val s = repo.snapshot
        assertNull(s.task("t1"))
        assertNotNull(s.task("other"))
        assertNotNull(s.task("t3"))
        assertNull(store.tables.tasks["t1"])
        assertEquals(server.seq.toString(), store.meta[MetaKeys.SINCE])
    }

    @Test
    fun losingAMembershipPurgesTheProject() = runTest {
        // kiwi shares a project with ave.
        server.mutate {
            it.projects["shared"] = Project(id = "shared", name = "flat", ownerId = "u2")
            it.members[memberId("shared", "u2")] = Member(id = memberId("shared", "u2"), projectId = "shared", userId = "u2", role = "owner")
            it.members[memberId("shared", "u1")] = Member(id = memberId("shared", "u1"), projectId = "shared", userId = "u1")
            it.sections["sec"] = Section(id = "sec", projectId = "shared", name = "kitchen")
            it.tasks["st"] = Task(id = "st", projectId = "shared", sectionId = "sec", title = "bins")
            it.comments["c"] = Comment(id = "c", projectId = "shared", taskId = "st", userId = "u2", content = "hi")
        }
        ready()
        assertTrue(repo.snapshot.isShared("shared"))
        assertNotNull(repo.snapshot.task("st"))
        // ave edits offline; meanwhile kiwi removes her.
        server.offline = true
        repo.submit(listOf(Op("put", "tasks", "st", buildJsonObject { put("title", "take out bins") })))
        server.offline = false
        server.mutate { it.members[memberId("shared", "u1")] = it.members[memberId("shared", "u1")]!!.copy(deletedAt = 5) }
        val refused = ArrayList<String>()
        val job = backgroundScope.launchCollect(repo.refused) { refused.add(it) }
        assertTrue(sync.syncNow())
        testScheduler.advanceUntilIdle()
        val s = repo.snapshot
        assertNull(s.project("shared"))
        assertNull(s.task("st"))
        assertTrue(s.t.sections.isEmpty())
        assertTrue(s.t.comments.isEmpty())
        assertTrue(s.t.members.values.none { it.projectId == "shared" })
        assertTrue(store.tables.tasks.isEmpty())
        assertEquals(listOf("No such project"), refused)
        assertEquals(0, repo.pending.value)
        job.cancel()
    }

    @Test
    fun gainingAProjectBringsAllOfIt() = runTest {
        ready()
        server.mutate {
            it.projects["shared"] = Project(id = "shared", name = "flat", ownerId = "u2")
            it.members[memberId("shared", "u2")] = Member(id = memberId("shared", "u2"), projectId = "shared", userId = "u2", role = "owner")
            it.members[memberId("shared", "u1")] = Member(id = memberId("shared", "u1"), projectId = "shared", userId = "u1")
            it.tasks["st"] = Task(id = "st", projectId = "shared", title = "bins")
        }
        assertTrue(sync.syncNow())
        assertEquals(listOf("inbox-u1", "shared"), repo.snapshot.projects.map { it.id })
        assertNotNull(repo.snapshot.task("st"))
    }

    @Test
    fun deletingAProjectLocallyThenSyncingLeavesNothingBehind() = runTest {
        ready()
        repo.submit(listOf(Op("put", "projects", "p", buildJsonObject { put("name", "recipes") }), putTask("t1", project = "p")))
        assertTrue(sync.syncNow())
        repo.submit(listOf(Op("del", "projects", "p")))
        assertNull(repo.snapshot.project("p"))
        assertTrue(sync.syncNow())
        assertNull(repo.snapshot.project("p"))
        assertTrue(store.tables.tasks.isEmpty())
        assertTrue(store.tables.projects.keys.none { it == "p" })
    }

    @Test
    fun anExpiredSessionIsReportedAndKeepsTheOutbox() = runTest {
        ready()
        repo.submit(listOf(putTask("t1")))
        server.unauthorized = true
        assertFalse(sync.syncNow())
        assertEquals(SyncState.SignedOut, sync.status.value.state)
        assertEquals(1, repo.pending.value)
    }

    @Test
    fun aDifferentAccountStartsFromNothingWithANewClientId() = runTest {
        ready()
        repo.submit(listOf(putTask("t1")))
        val client = store.meta[MetaKeys.CLIENT_ID]
        repo.close()
        repo.open("u2")
        assertTrue(store.outbox.isEmpty())
        assertTrue(client != store.meta[MetaKeys.CLIENT_ID])
        assertTrue(SyncEngine(repo, server.apiFor("u2")).syncNow())
        assertEquals(listOf("inbox-u2"), repo.snapshot.projects.map { it.id })
    }

    @Test
    fun moreThanAThousandOpsGoOutInSeveralRequests() = runTest {
        ready()
        val before = server.requests
        repo.submit((1..1500).map { putTask("t$it") })
        assertTrue(sync.syncNow())
        assertEquals(2, server.requests - before)
        assertEquals(1500, server.db.tasks.size)
        assertEquals(0, repo.pending.value)
    }

    @Test
    fun undoOpsFromSubmitPutThingsBack() = runTest {
        ready()
        repo.submit(listOf(putTask("t1"), putTask("sub", extra = buildJsonObject { put("parentId", "t1") })))
        val done = repo.submit(listOf(Op("complete", "tasks", "t1", at = 1, today = "2026-12-08")))
        assertNotNull(repo.snapshot.task("sub")!!.completedAt)
        repo.submit(done.undo)
        assertNull(repo.snapshot.task("t1")!!.completedAt)
        assertNull(repo.snapshot.task("sub")!!.completedAt)
        val gone = repo.submit(listOf(Op("del", "tasks", "t1")))
        assertNull(repo.snapshot.task("sub"))
        repo.submit(gone.undo)
        assertNotNull(repo.snapshot.task("sub"))
        assertTrue(sync.syncNow())
        assertTrue(server.db.tasks["sub"]!!.isLive)
        assertNull(server.db.tasks["sub"]!!.completedAt)
    }

    @Test
    fun aPullFromZeroReplacesWhatIsHereButKeepsTheOutbox() = runTest {
        ready()
        server.mutate { it.tasks["gone"] = Task(id = "gone", projectId = "inbox-u1", title = "gone") }
        server.mutate {
            it.projects["shared"] = Project(id = "shared", name = "Shared", ownerId = "u2")
            it.members[memberId("shared", "u2")] = Member(id = memberId("shared", "u2"), projectId = "shared", userId = "u2", role = "owner")
            it.members[memberId("shared", me)] = Member(id = memberId("shared", me), projectId = "shared", userId = me, role = "member")
            it.tasks["theirs"] = Task(id = "theirs", projectId = "shared", title = "theirs")
        }
        assertTrue(sync.syncNow())
        assertNotNull(repo.snapshot.task("gone"))
        assertNotNull(repo.snapshot.project("shared"))
        // Deleted elsewhere and the project lost, while this copy sits at since = 0
        // (as a migration leaves it). Tombstones fall out of a since = 0 answer.
        server.mutate {
            it.tasks["gone"] = it.tasks["gone"]!!.copy(deletedAt = 5)
            it.members.remove(memberId("shared", me))
        }
        store.meta[MetaKeys.SINCE] = "0"
        repo.close()
        repo.open(me)
        repo.submit(listOf(putTask("queued")))
        server.offline = true
        assertFalse(sync.syncNow())
        server.offline = false
        // Still here until the next pull.
        assertNotNull(repo.snapshot.task("gone"))
        assertTrue(sync.syncNow())
        assertNull(repo.snapshot.t.tasks["gone"])
        assertNull(store.tables.tasks["gone"])
        assertNull(repo.snapshot.project("shared"))
        assertNull(repo.snapshot.t.tasks["theirs"])
        assertNotNull(repo.snapshot.task("queued"))
        assertNotNull(server.db.tasks["queued"])
    }

    @Test
    fun anOutboxOpKeptAcrossAPullFromZeroIsAppliedAgain() = runTest {
        ready()
        server.offline = true
        repo.submit(listOf(putTask("queued", title = "local")))
        assertFalse(sync.syncNow())
        server.offline = false
        // The response to since = 0 does not hold "queued" yet when the op is not sent with it.
        val res = server.handle(me, SyncRequest("other-client", 0, emptyList()))
        repo.applyResponse(res, 0)
        assertEquals("local", repo.snapshot.task("queued")?.title)
        assertEquals(1, repo.pending.value)
    }

    @Test
    fun aSecondCompletionOfTheSameOccurrenceIsSkipped() = runTest {
        ready()
        val weekly = buildJsonObject {
            put("dueDate", "2026-12-08")
            put("recurrence", buildJsonObject { put("freq", "week"); put("interval", 1); put("text", "every week") })
        }
        repo.submit(listOf(putTask("t1", extra = weekly)))
        assertTrue(sync.syncNow())
        val act = Actions(repo) { 1_796_731_200_000 } // 2026-12-08 12:00 UTC
        // Another device completes this occurrence first.
        server.mutate { it.tasks["t1"] = it.tasks["t1"]!!.copy(dueDate = "2026-12-15") }
        act.complete(listOf("t1"))
        assertEquals("2026-12-15", repo.snapshot.task("t1")!!.dueDate) // locally it moved on too
        assertTrue(sync.syncNow())
        // The server skipped ours: the task is on 15 December, not 22, and open.
        assertEquals("2026-12-15", server.db.tasks["t1"]!!.dueDate)
        assertEquals("2026-12-15", repo.snapshot.task("t1")!!.dueDate)
        assertNull(repo.snapshot.task("t1")!!.completedAt)
    }

    @Test
    fun aSkippedCompletionLeavesTheTaskOpenWithItsNewDate() = runTest {
        ready()
        repo.submit(listOf(putTask("t1", extra = buildJsonObject { put("dueDate", "2026-12-08") })))
        assertTrue(sync.syncNow())
        // Moved to another day elsewhere; this phone has not heard yet and completes it.
        server.mutate { it.tasks["t1"] = it.tasks["t1"]!!.copy(dueDate = "2026-12-10") }
        Actions(repo) { 1_796_731_200_000 }.complete(listOf("t1"))
        assertNotNull(repo.snapshot.task("t1")!!.completedAt) // struck through for now
        assertTrue(sync.syncNow())
        assertNull(server.db.tasks["t1"]!!.completedAt)
        assertNull(repo.snapshot.task("t1")!!.completedAt)
        assertEquals("2026-12-10", repo.snapshot.task("t1")!!.dueDate)
    }

    @Test
    fun aSyncCalledWhileOneRunsWaitsInsteadOfResending() = runTest {
        var inFlight = 0
        var maxInFlight = 0
        val gate = kotlinx.coroutines.CompletableDeferred<Unit>()
        val seen = ArrayList<List<Long>>()
        val slow = SyncEngine(repo, object : zone.ave.todont.sync.SyncApi {
            override suspend fun sync(req: SyncRequest): SyncResponse {
                inFlight++; maxInFlight = maxOf(maxInFlight, inFlight)
                seen.add(req.ops.map { it.mid })
                if (req.ops.isNotEmpty()) gate.await()
                inFlight--
                return server.handle(me, req)
            }
        })
        ready()
        assertTrue(repo.submit(listOf(putTask("t1"))).errors.isEmpty())
        val first = async { slow.syncNow() }
        val second = async { slow.syncNow() }
        kotlinx.coroutines.yield()
        gate.complete(Unit)
        assertTrue(first.await())
        assertTrue(second.await())
        assertEquals(1, maxInFlight)
        assertEquals(1, seen.count { it.isNotEmpty() }) // the second call found nothing left to send
    }

    @Test
    fun givingUpOnASyncDoesNotForgetOpsAlreadySent() = runTest {
        val gate = kotlinx.coroutines.CompletableDeferred<Unit>()
        val sent = ArrayList<List<Long>>()
        val slow = SyncEngine(repo, object : zone.ave.todont.sync.SyncApi {
            override suspend fun sync(req: SyncRequest): SyncResponse {
                sent.add(req.ops.map { it.mid })
                // The server takes the ops at once; the answer is slow to come back.
                val res = server.handle(me, req)
                if (req.ops.isNotEmpty()) gate.await()
                return res
            }
        })
        ready()
        assertTrue(repo.submit(listOf(putTask("t1"))).errors.isEmpty())
        val job = launch { slow.syncNow() }
        kotlinx.coroutines.yield()
        job.cancel()
        gate.complete(Unit)
        job.join()
        // The answer was stored although the caller left, so nothing goes out twice.
        assertEquals(0, repo.pending.value)
        assertTrue(slow.syncNow())
        assertEquals(1, sent.count { it.isNotEmpty() })
    }

    @Test
    fun aLocallyRefusedOpIsNotQueued() = runTest {
        ready()
        val r = repo.submit(listOf(putTask("t1", project = "nope")))
        assertEquals(listOf("No such project"), r.errors)
        assertEquals(0, repo.pending.value)
    }
}

private fun <T> CoroutineScope.launchCollect(flow: Flow<T>, block: (T) -> Unit) =
    this.launch(UnconfinedTestDispatcher()) { flow.collect { block(it) } }
