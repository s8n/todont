package zone.ave.todont.data

import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/** Ops that take an edit back, to hang on a snackbar's Undo. */
class Submitted(val undo: List<Op>, val errors: List<String>)

/**
 * The local copy of the user's data.
 *
 * Two layers: `base` holds rows exactly as the server last sent them (this is
 * what Room stores), and the published state is `base` with every op still in
 * the outbox applied on top. An edit therefore shows at once, survives a
 * restart (the outbox is durable), and needs no bookkeeping when the server
 * refuses it or answers differently: the next rebuild simply leaves it out.
 */
class Repository(
    private val store: LocalStore,
    private val clock: () -> Long = System::currentTimeMillis,
) {
    private val mutex = Mutex()
    private var base = Tables()
    private val outbox = ArrayList<OutboxEntry>()
    private var since = 0L
    private var nextMid = 1L
    private var clientId = ""
    private var userId = ""
    private var loaded = false

    private val _state = MutableStateFlow(Snapshot.EMPTY)
    val state: StateFlow<Snapshot> = _state
    private val _pending = MutableStateFlow(0)
    /** How many ops wait to be sent. */
    val pending: StateFlow<Int> = _pending
    private val _refused = MutableSharedFlow<String>(extraBufferCapacity = 16)
    /** Reasons the server gave for refusing queued changes. */
    val refused: SharedFlow<String> = _refused
    private val _outboxChanged = MutableSharedFlow<Unit>(extraBufferCapacity = 1)
    val outboxChanged: SharedFlow<Unit> = _outboxChanged

    val snapshot: Snapshot get() = _state.value

    /**
     * Read everything from disk. `forUser` is the signed-in account; another
     * account's leftovers are dropped. `newClient` gives this install a fresh
     * client id while keeping the data and the outbox, for a new sign-in to
     * the same account: if the data was copied from another phone, the two
     * must not share an id, or the server would skip one's ops as already seen.
     */
    suspend fun open(forUser: String, newClient: Boolean = false) = mutex.withLock {
        if (loaded && userId == forUser && !newClient) return@withLock
        var s = store.load()
        if (s.meta[MetaKeys.USER_ID] != forUser || s.meta[MetaKeys.CLIENT_ID].isNullOrEmpty()) {
            // A client id belongs to one account on the server, so a new sign-in gets a new one.
            store.wipe()
            store.setMeta(mapOf(MetaKeys.USER_ID to forUser, MetaKeys.CLIENT_ID to newId(), MetaKeys.SINCE to "0", MetaKeys.NEXT_MID to "1"))
            s = store.load()
        } else if (newClient) {
            store.setMeta(mapOf(MetaKeys.CLIENT_ID to newId()))
            s = store.load()
        }
        userId = forUser
        clientId = s.meta[MetaKeys.CLIENT_ID]!!
        since = s.meta[MetaKeys.SINCE]?.toLongOrNull() ?: 0
        nextMid = s.meta[MetaKeys.NEXT_MID]?.toLongOrNull() ?: 1
        base = s.tables
        outbox.clear()
        outbox.addAll(s.outbox.sortedBy { it.mid })
        if (outbox.isNotEmpty()) nextMid = maxOf(nextMid, outbox.last().mid + 1)
        loaded = true
        rebuild()
    }

    suspend fun close() = mutex.withLock {
        loaded = false
        userId = ""
        base = Tables()
        outbox.clear()
        _state.value = Snapshot.EMPTY
        _pending.value = 0
    }

    suspend fun wipe() {
        close()
        store.wipe()
    }

    val isOpen: Boolean get() = loaded

    private fun rebuild() {
        val view = base.copy()
        for (e in outbox) {
            try {
                applyOp(view, JCompact.decodeFromString(Op.serializer(), e.op), userId, e.createdAt)
            } catch (_: OpError) {
                // The server will refuse it too and say so; until then it simply has no effect.
            }
        }
        _state.value = Snapshot(view, userId)
        _pending.value = outbox.size
    }

    /**
     * Apply ops locally and queue them for the server. Ops the server would
     * refuse are neither applied nor queued; their reasons come back in `errors`.
     */
    suspend fun submit(ops: List<Op>): Submitted = mutex.withLock {
        if (!loaded || ops.isEmpty()) return@withLock Submitted(emptyList(), emptyList())
        val before = _state.value.t
        val view = before.copy()
        val now = clock()
        val entries = ArrayList<OutboxEntry>()
        val errors = ArrayList<String>()
        for (op in ops) {
            try {
                applyOp(view, op, userId, now)
                entries.add(OutboxEntry(nextMid++, JCompact.encodeToString(Op.serializer(), op), now))
            } catch (e: OpError) {
                errors.add(e.message ?: "Refused")
            }
        }
        if (entries.isNotEmpty()) {
            store.append(entries, nextMid)
            outbox.addAll(entries)
            _state.value = Snapshot(view, userId)
            _pending.value = outbox.size
            _outboxChanged.tryEmit(Unit)
        }
        Submitted(undoOps(before, view), errors)
    }

    /** The next request to send: up to 1000 queued ops and where the last pull stopped. */
    suspend fun nextRequest(): SyncRequest? = mutex.withLock {
        if (!loaded) return@withLock null
        SyncRequest(clientId, since, outbox.take(1000).map { OutOp(it.mid, JCompact.decodeFromString(Op.serializer(), it.op)) })
    }

    /**
     * Take in a sync response to a request sent with `sentSince`. Returns how
     * many queued ops it settled.
     *
     * An answer to since = 0 is the complete state even when the server does
     * not flag it as a reset: it holds only live rows, so a row deleted (or a
     * project lost) since our copy was taken would otherwise stay here for
     * good. That is the case after a migration sets `since` back to 0, so it
     * is treated as a reset too: the synced tables are replaced and the outbox
     * is kept and applied on top again.
     */
    suspend fun applyResponse(res: SyncResponse, sentSince: Long = since): Int = mutex.withLock {
        if (!loaded) return@withLock 0
        val reset = res.reset || sentSince == 0L
        val next = if (reset) Tables() else base.copy()
        next.merge(res.changes)
        // Our own membership arriving deleted is how we learn a project is gone.
        val lost = res.changes.members.filter { it.userId == userId && !it.isLive }.map { it.projectId }
        for (p in lost) next.purgeProject(p)
        store.commitSync(reset, res.changes, lost, res.seq, res.lastMid)
        base = next
        since = res.seq
        val settled = outbox.count { it.mid <= res.lastMid }
        outbox.removeAll { it.mid <= res.lastMid }
        rebuild()
        for (r in res.rejected) _refused.tryEmit(r.error)
        settled
    }

    suspend fun hasPending(): Boolean = mutex.withLock { outbox.isNotEmpty() }
}

private fun el(v: String?): JsonElement = if (v == null) JsonNull else JsonPrimitive(v)

/**
 * Ops that turn the tasks of `after` back into those of `before`: restore
 * what was deleted, delete what was created, and put back changed fields.
 * Rows are immutable and shared between copies, so an identity check finds
 * the changed ones.
 */
fun undoOps(before: Tables, after: Tables): List<Op> {
    val created = ArrayList<Task>()
    val deleted = ArrayList<Task>()
    val changed = ArrayList<Pair<Task, Task>>()
    for ((id, a) in after.tasks) {
        val b = before.tasks[id]
        if (b === a) continue
        if (b == null) created.add(a)
        else if (b.isLive && !a.isLive) deleted.add(b)
        else if (b.isLive) changed.add(b to a)
    }
    val ops = ArrayList<Op>()
    // A section deleted along with its tasks comes back first, so the tasks restored below land in it again.
    for ((id, a) in after.sections) {
        val b = before.sections[id] ?: continue
        if (b !== a && b.isLive && !a.isLive) ops.add(Op("restore", "sections", id))
    }
    val createdIds = created.map { it.id }.toSet()
    for (t in created) if (t.parentId !in createdIds) ops.add(Op("del", "tasks", t.id))
    val deletedIds = deleted.map { it.id }.toSet()
    for (t in deleted) if (t.parentId !in deletedIds) ops.add(Op("restore", "tasks", t.id))

    fun depth(t: Task): Int {
        var d = 0
        var p = t.parentId?.let { before.tasks[it] }
        while (p != null && d < 100) { d++; p = p.parentId?.let { before.tasks[it] } }
        return d
    }
    // Parents first: a parent going back to its project takes its subtasks along.
    for ((b, a) in changed.sortedBy { depth(it.first) }) {
        val f = LinkedHashMap<String, JsonElement>()
        if (b.projectId != a.projectId) {
            f["projectId"] = el(b.projectId); f["sectionId"] = el(b.sectionId); f["parentId"] = el(b.parentId)
        }
        if (b.sectionId != a.sectionId) f["sectionId"] = el(b.sectionId)
        if (b.parentId != a.parentId) f["parentId"] = el(b.parentId)
        if (b.sortOrder != a.sortOrder) f["sortOrder"] = JsonPrimitive(b.sortOrder)
        if (b.title != a.title) f["title"] = el(b.title)
        if (b.description != a.description) f["description"] = el(b.description)
        if (b.priority != a.priority) f["priority"] = JsonPrimitive(b.priority)
        if (b.labels != a.labels) f["labels"] = JsonArray(b.labels.map { JsonPrimitive(it) })
        if (b.dueDate != a.dueDate || b.dueTime != a.dueTime || b.recurrence != a.recurrence) {
            f["dueDate"] = el(b.dueDate); f["dueTime"] = el(b.dueTime)
            f["recurrence"] = b.recurrence?.let { JCompact.encodeToJsonElement(Recurrence.serializer(), it) } ?: JsonNull
        }
        if (b.deadline != a.deadline) f["deadline"] = el(b.deadline)
        if (b.assigneeId != a.assigneeId) f["assigneeId"] = el(b.assigneeId)
        if (b.completedAt != a.completedAt) f["completedAt"] = b.completedAt?.let { JsonPrimitive(it) } ?: JsonNull
        if (f.isNotEmpty()) ops.add(Op("put", "tasks", b.id, JsonObject(f)))
    }
    return ops
}
