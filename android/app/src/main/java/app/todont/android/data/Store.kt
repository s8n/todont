package app.todont.android.data

import androidx.room.Entity
import androidx.room.PrimaryKey

/** A queued op. `createdAt` is replayed as the op's clock, so re-applying it gives the same rows. */
@Entity(tableName = "outbox")
data class OutboxEntry(
    @PrimaryKey val mid: Long,
    val op: String,
    val createdAt: Long,
)

@Entity(tableName = "meta")
data class Meta(@PrimaryKey val key: String, val value: String)

class Stored(val tables: Tables, val outbox: List<OutboxEntry>, val meta: Map<String, String>)

/**
 * Durable storage behind the repository: the rows as the server last sent
 * them, the outbox, and a few counters. Room in the app, a map in tests.
 */
interface LocalStore {
    suspend fun load(): Stored
    suspend fun append(entries: List<OutboxEntry>, nextMid: Long)
    /** One transaction: replace or merge rows, forget lost projects, advance `since`, drop acknowledged ops. */
    suspend fun commitSync(reset: Boolean, changes: Changes, purgedProjects: List<String>, since: Long, ackedThrough: Long)
    suspend fun setMeta(values: Map<String, String>)
    suspend fun wipe()
}

object MetaKeys {
    const val CLIENT_ID = "clientId"
    const val SINCE = "since"
    const val NEXT_MID = "nextMid"
    const val USER_ID = "userId"
}
