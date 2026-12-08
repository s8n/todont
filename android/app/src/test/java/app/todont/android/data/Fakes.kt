package app.todont.android.data

import app.todont.android.sync.ApiError
import app.todont.android.sync.SyncApi
import java.io.IOException

class MemoryStore : LocalStore {
    var tables = Tables()
    val outbox = ArrayList<OutboxEntry>()
    val meta = HashMap<String, String>()

    override suspend fun load() = Stored(tables.copy(), outbox.toList(), meta.toMap())
    override suspend fun append(entries: List<OutboxEntry>, nextMid: Long) {
        outbox.addAll(entries)
        meta[MetaKeys.NEXT_MID] = nextMid.toString()
    }
    override suspend fun commitSync(reset: Boolean, changes: Changes, purgedProjects: List<String>, since: Long, ackedThrough: Long) {
        if (reset) tables = Tables()
        tables.merge(changes)
        for (p in purgedProjects) tables.purgeProject(p)
        meta[MetaKeys.SINCE] = since.toString()
        outbox.removeAll { it.mid <= ackedThrough }
    }
    override suspend fun setMeta(values: Map<String, String>) { meta.putAll(values) }
    override suspend fun wipe() {
        tables = Tables(); outbox.clear(); meta.clear()
    }
}

/**
 * A stand-in for the server: one database, a change counter, per-client
 * mutation ids, and pulls scoped to what the user may see. Ops are applied
 * with the app's own applyOp, which mirrors the server's engine.
 */
class FakeServer {
    var db = Tables()
    var seq = 0L
    var floor = 0L
    val lastMid = HashMap<String, Long>()
    var offline = false
    var unauthorized = false
    var requests = 0
    /** Ops refused regardless of content, by mutation id. */
    val refuse = HashSet<Long>()
    var now = 1_000_000L

    private fun <R : Row> stamp(map: HashMap<String, R>, before: Map<String, R>, restamp: (R) -> R) {
        for ((id, row) in map.entries.toList()) if (before[id] !== row) map[id] = restamp(row)
    }

    /** Give every row that changed since `before` the current seq. */
    private fun stampAll(before: Tables) {
        stamp(db.projects, before.projects) { it.copy(seq = seq) }
        stamp(db.members, before.members) { it.copy(seq = seq) }
        stamp(db.sections, before.sections) { it.copy(seq = seq) }
        stamp(db.tasks, before.tasks) { it.copy(seq = seq) }
        stamp(db.labels, before.labels) { it.copy(seq = seq) }
        stamp(db.filters, before.filters) { it.copy(seq = seq) }
        stamp(db.comments, before.comments) { it.copy(seq = seq) }
        stamp(db.reminders, before.reminders) { it.copy(seq = seq) }
        stamp(db.settings, before.settings) { it.copy(seq = seq) }
    }

    /** Change the database directly, as another device or the server itself would. */
    fun mutate(block: (Tables) -> Unit) {
        val before = db.copy()
        seq++
        block(db)
        stampAll(before)
    }

    fun addUser(id: String, name: String) = mutate {
        it.users[id] = User(id = id, name = name, seq = seq)
        it.projects["inbox-$id"] = Project(id = "inbox-$id", name = "Inbox", isInbox = true, ownerId = id)
        it.members[memberId("inbox-$id", id)] = Member(id = memberId("inbox-$id", id), projectId = "inbox-$id", userId = id, role = "owner")
    }

    /** The server's project delete tombstones the contents and every membership instead of purging. */
    private fun apply(op: Op, userId: String) {
        if (op.table == "projects" && op.op == "del") {
            val p = db.projects[op.id] ?: return
            if (p.ownerId != userId) throw OpError("Only the owner can delete a project")
            db.projects[op.id] = p.copy(deletedAt = now)
            for (m in db.members.values.filter { it.projectId == op.id }) db.members[m.id] = m.copy(deletedAt = now)
            for (t in db.tasks.values.filter { it.projectId == op.id }) db.tasks[t.id] = t.copy(deletedAt = now)
            return
        }
        if (op.table == "members" && op.op == "del") {
            val m = db.members[op.id] ?: return
            if (m.role == "owner") throw OpError("The owner cannot leave; delete the project or hand it over first")
            db.members[op.id] = m.copy(deletedAt = now)
            return
        }
        applyOp(db, op, userId, now)
    }

    fun handle(userId: String, req: SyncRequest): SyncResponse {
        requests++
        if (offline) throw IOException("unreachable")
        if (unauthorized) throw ApiError(401, "Not signed in", "unauthorized")
        var last = lastMid[req.clientId] ?: 0
        val rejected = ArrayList<Rejected>()
        val fresh = req.ops.filter { it.mid > last }
        if (fresh.isNotEmpty()) {
            val before = db.copy()
            seq++
            for (o in fresh) {
                try {
                    if (o.mid in refuse) throw OpError("Refused by the test")
                    apply(o.op, userId)
                } catch (e: OpError) {
                    rejected.add(Rejected(o.mid, e.message ?: ""))
                }
                if (o.mid > last) last = o.mid
            }
            stampAll(before)
            lastMid[req.clientId] = last
        }
        var since = req.since
        val reset = since > 0 && (since < floor || since > seq)
        if (reset) since = 0
        val mine = db.members.values.filter { it.userId == userId && it.isLive }.map { it.projectId }.toSet()
        fun <R : Row> pick(rows: Collection<R>, visible: (R) -> Boolean): List<R> =
            rows.filter { it.seq > since && visible(it) && (since > 0 || it.isLive) }
        val changes = Changes(
            users = pick(db.users.values) { true },
            settings = pick(db.settings.values) { it.id == userId },
            projects = pick(db.projects.values) { it.id in mine },
            members = pick(db.members.values) { it.userId == userId || it.projectId in mine },
            sections = pick(db.sections.values) { it.projectId in mine },
            tasks = pick(db.tasks.values) { it.projectId in mine },
            comments = pick(db.comments.values) { it.projectId in mine },
            labels = pick(db.labels.values) { it.userId == userId },
            filters = pick(db.filters.values) { it.userId == userId },
            reminders = pick(db.reminders.values) { it.userId == userId },
        )
        return SyncResponse(seq, reset, changes, last, rejected)
    }

    fun apiFor(userId: String) = object : SyncApi {
        override suspend fun sync(req: SyncRequest) = handle(userId, req)
    }
}
