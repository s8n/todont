// The synced data model, field for field the same as packages/shared/src/model.ts.
// One set of classes serves as wire format (kotlinx.serialization), Room
// entities and in-memory rows, so there is no mapping layer to drift.

package app.todont.android.data

import androidx.room.Entity
import androidx.room.PrimaryKey
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import java.security.SecureRandom

/** Lenient on input (servers grow fields), complete on output (merging needs every field). */
val J = Json {
    ignoreUnknownKeys = true
    coerceInputValues = true
    encodeDefaults = true
    explicitNulls = true
    isLenient = true
}

/** For things sent to the server: absent optionals are left out, as the TypeScript does. */
val JCompact = Json {
    ignoreUnknownKeys = true
    encodeDefaults = true
    explicitNulls = false
}

interface Row {
    val id: String
    val seq: Long
    val updatedAt: Long
    val deletedAt: Long?
}

val Row.isLive: Boolean get() = deletedAt == null || deletedAt == 0L

@Serializable
@Entity(tableName = "projects")
data class Project(
    @PrimaryKey override val id: String,
    override val seq: Long = 0,
    override val updatedAt: Long = 0,
    override val deletedAt: Long? = null,
    val name: String = "",
    val color: String = "charcoal",
    val description: String = "",
    val view: String = "list",
    val isInbox: Boolean = false,
    val ownerId: String = "",
    val archivedAt: Long? = null,
    val createdAt: Long = 0,
) : Row

@Serializable
@Entity(tableName = "members")
data class Member(
    @PrimaryKey override val id: String,
    override val seq: Long = 0,
    override val updatedAt: Long = 0,
    override val deletedAt: Long? = null,
    val projectId: String = "",
    val userId: String = "",
    val role: String = "member",
    val sortOrder: Double = 0.0,
    val favorite: Boolean = false,
    val showCompleted: Boolean = false,
    val joinedAt: Long = 0,
) : Row

@Serializable
@Entity(tableName = "sections")
data class Section(
    @PrimaryKey override val id: String,
    override val seq: Long = 0,
    override val updatedAt: Long = 0,
    override val deletedAt: Long? = null,
    val projectId: String = "",
    val name: String = "",
    val sortOrder: Double = 0.0,
    val collapsed: Boolean = false,
    val createdAt: Long = 0,
) : Row

@Serializable
data class Recurrence(
    val freq: String,
    val interval: Int = 1,
    /** 0 = Monday … 6 = Sunday. Only with freq "week". */
    val weekdays: List<Int>? = null,
    /** 1–31, or -1 for the last day of the month. */
    val monthDay: Int? = null,
    val month: Int? = null,
    /** "every!": count from the completion date instead of the due date. */
    val fromCompletion: Boolean? = null,
    val until: String? = null,
    val text: String = "",
)

@Serializable
@Entity(tableName = "tasks")
data class Task(
    @PrimaryKey override val id: String,
    override val seq: Long = 0,
    override val updatedAt: Long = 0,
    override val deletedAt: Long? = null,
    val projectId: String = "",
    val sectionId: String? = null,
    val parentId: String? = null,
    val title: String = "",
    val description: String = "",
    /** 1 is the highest priority (p1); 4 is the default. */
    val priority: Int = 4,
    val labels: List<String> = emptyList(),
    val dueDate: String? = null,
    val dueTime: String? = null,
    val recurrence: Recurrence? = null,
    val deadline: String? = null,
    val durationMin: Int? = null,
    val assigneeId: String? = null,
    val sortOrder: Double = 0.0,
    val collapsed: Boolean = false,
    val completedAt: Long? = null,
    val completedBy: String? = null,
    val createdBy: String = "",
    val createdAt: Long = 0,
) : Row

@Serializable
@Entity(tableName = "labels")
data class Label(
    @PrimaryKey override val id: String,
    override val seq: Long = 0,
    override val updatedAt: Long = 0,
    override val deletedAt: Long? = null,
    val userId: String = "",
    val name: String = "",
    val color: String = "charcoal",
    val sortOrder: Double = 0.0,
    val favorite: Boolean = false,
) : Row

@Serializable
@Entity(tableName = "filters")
data class Filter(
    @PrimaryKey override val id: String,
    override val seq: Long = 0,
    override val updatedAt: Long = 0,
    override val deletedAt: Long? = null,
    val userId: String = "",
    val name: String = "",
    val query: String = "",
    val color: String = "charcoal",
    val sortOrder: Double = 0.0,
    val favorite: Boolean = false,
) : Row

@Serializable
data class Attachment(val key: String, val name: String, val size: Long = 0, val mime: String = "")

@Serializable
@Entity(tableName = "comments")
data class Comment(
    @PrimaryKey override val id: String,
    override val seq: Long = 0,
    override val updatedAt: Long = 0,
    override val deletedAt: Long? = null,
    val projectId: String = "",
    val taskId: String? = null,
    val userId: String = "",
    val content: String = "",
    val attachment: Attachment? = null,
    val createdAt: Long = 0,
) : Row

@Serializable
@Entity(tableName = "reminders")
data class Reminder(
    @PrimaryKey override val id: String,
    override val seq: Long = 0,
    override val updatedAt: Long = 0,
    override val deletedAt: Long? = null,
    val taskId: String = "",
    val userId: String = "",
    /** "at": fires at the local date-time in `at`. "before": minutesBefore the due time. */
    val kind: String = "before",
    /** YYYY-MM-DDTHH:MM, local wall-clock. */
    val at: String? = null,
    val minutesBefore: Int? = null,
    val fireAt: Long? = null,
    val firedAt: Long? = null,
) : Row

@Serializable
@Entity(tableName = "users")
data class User(
    @PrimaryKey override val id: String,
    override val seq: Long = 0,
    override val updatedAt: Long = 0,
    override val deletedAt: Long? = null,
    val name: String = "",
    val isAdmin: Boolean = false,
    val createdAt: Long = 0,
) : Row

@Serializable
@Entity(tableName = "settings")
data class Settings(
    @PrimaryKey override val id: String,
    override val seq: Long = 0,
    override val updatedAt: Long = 0,
    override val deletedAt: Long? = null,
    val userId: String = "",
    /** Kept as raw JSON: a put merges key by key, and keys this build does not know must survive. */
    val data: JsonObject = JsonObject(emptyMap()),
) : Row

// ---- sync protocol ---------------------------------------------------------

/** One of put / del / restore / complete; unused parts stay null and are not sent. */
@Serializable
data class Op(
    val op: String,
    val table: String,
    val id: String,
    val fields: JsonObject? = null,
    val at: Long? = null,
    val today: String? = null,
)

@Serializable
data class OutOp(val mid: Long, val op: Op)

@Serializable
data class SyncRequest(val clientId: String, val since: Long, val ops: List<OutOp>)

@Serializable
data class Changes(
    val projects: List<Project> = emptyList(),
    val members: List<Member> = emptyList(),
    val sections: List<Section> = emptyList(),
    val tasks: List<Task> = emptyList(),
    val labels: List<Label> = emptyList(),
    val filters: List<Filter> = emptyList(),
    val comments: List<Comment> = emptyList(),
    val reminders: List<Reminder> = emptyList(),
    val users: List<User> = emptyList(),
    val settings: List<Settings> = emptyList(),
)

@Serializable
data class Rejected(val mid: Long, val error: String = "")

@Serializable
data class SyncResponse(
    val seq: Long,
    val reset: Boolean = false,
    val changes: Changes = Changes(),
    val lastMid: Long = 0,
    val rejected: List<Rejected> = emptyList(),
)

val PROJECT_COLORS = listOf(
    "berry", "red", "orange", "yellow", "olive", "green", "teal", "sky",
    "blue", "grape", "violet", "pink", "salmon", "charcoal", "grey", "taupe",
)

private val random = SecureRandom()

/** 16 random bytes as 32 hex characters. */
fun newId(): String {
    val b = ByteArray(16)
    random.nextBytes(b)
    return b.joinToString("") { "%02x".format(it) }
}

fun memberId(projectId: String, userId: String): String = "$projectId:$userId"
