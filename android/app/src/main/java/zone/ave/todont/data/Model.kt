// The synced data model, field for field the same as packages/shared/src/model.ts.
// One set of classes serves as wire format (kotlinx.serialization), Room
// entities and in-memory rows, so there is no mapping layer to drift.

package zone.ave.todont.data

import androidx.room.Entity
import androidx.room.PrimaryKey
import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.descriptors.buildClassSerialDescriptor
import kotlinx.serialization.descriptors.element
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonEncoder
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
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
    /** Completed tasks are listed too. Like the layout, the same for every member. */
    val showCompleted: Boolean = false,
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
    /** This member's own switches: be told when a task is added to, or completed in, the project. */
    val notifyAdded: Boolean = false,
    val notifyCompleted: Boolean = false,
    /** What AI assistants connected to this member's account (MCP) may do here: "rw", "ro" or "none". This member's own choice. */
    val mcpAccess: String = "rw",
    val joinedAt: Long = 0,
) : Row

val MCP_ACCESS = listOf("none", "ro", "rw")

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
    /** Completed tasks here are listed even when the project hides them. */
    val showCompleted: Boolean = false,
    /** The project's list and board show the tasks here without their checkbox. */
    val hideChecks: Boolean = false,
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
    /** When the account picture last changed; null if there is none. */
    val avatarAt: Long? = null,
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

/**
 * One of put / del / restore / complete; unused parts stay null and are not sent.
 *
 * `due` is only for complete: the task's dueDate when the user completed it,
 * so the server (and [applyOp]) skip the op if the task has moved on since,
 * say because another device completed this occurrence of a recurring task
 * first. It can be null (an undated task) and still be sent, so `checkDue`
 * says whether it is set; build it with [Op.complete].
 */
@Serializable(with = OpSerializer::class)
data class Op(
    val op: String,
    val table: String,
    val id: String,
    val fields: JsonObject? = null,
    val at: Long? = null,
    val today: String? = null,
    val due: String? = null,
    val checkDue: Boolean = false,
) {
    companion object {
        fun complete(id: String, at: Long, today: String, due: String?) =
            Op("complete", "tasks", id, at = at, today = today, due = due, checkDue = true)
    }
}

/** By hand, because `due` must go out as null when set to null and be left out when not set. */
object OpSerializer : KSerializer<Op> {
    override val descriptor: SerialDescriptor = buildClassSerialDescriptor("zone.ave.todont.data.Op") {
        element<String>("op"); element<String>("table"); element<String>("id")
        element("fields", JsonObject.serializer().descriptor, isOptional = true)
        element<Long?>("at", isOptional = true); element<String?>("today", isOptional = true); element<String?>("due", isOptional = true)
    }

    override fun serialize(encoder: Encoder, value: Op) {
        val out = encoder as? JsonEncoder ?: throw SerializationException("Op is JSON only")
        out.encodeJsonElement(
            buildJsonObject {
                put("op", value.op); put("table", value.table); put("id", value.id)
                value.fields?.let { put("fields", it) }
                value.at?.let { put("at", it) }
                value.today?.let { put("today", it) }
                if (value.checkDue) put("due", value.due?.let { JsonPrimitive(it) } ?: JsonNull)
            },
        )
    }

    override fun deserialize(decoder: Decoder): Op {
        val inp = decoder as? JsonDecoder ?: throw SerializationException("Op is JSON only")
        val o = inp.decodeJsonElement() as? JsonObject ?: throw SerializationException("An op is an object")
        fun s(k: String): String? = (o[k] as? JsonPrimitive)?.takeIf { it !is JsonNull }?.content
        return Op(
            op = s("op") ?: throw SerializationException("op is missing"),
            table = s("table") ?: throw SerializationException("table is missing"),
            id = s("id") ?: throw SerializationException("id is missing"),
            fields = o["fields"] as? JsonObject,
            at = (o["at"] as? JsonPrimitive)?.longOrNull,
            today = s("today"),
            due = s("due"),
            checkDue = "due" in o,
        )
    }
}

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

/** Account-level notification kinds, in the order settings lists them: key, label, hint (model.ts NOTIFY_EVENTS). */
val NOTIFY_EVENTS: List<Triple<String, String, String>> = listOf(
    Triple("comments", "Comments for you", "On tasks you created, are assigned or have commented on, and on a project's own comments"),
    Triple("assigned", "Tasks assigned to you", ""),
    Triple("completed", "Tasks completed", "Only tasks you created or are assigned"),
    Triple("uncompleted", "Tasks reopened", "Only tasks you created or are assigned"),
    Triple("projectArchived", "Project archived", ""),
    Triple("memberAdded", "Added to a project", "You, or someone else joining a project you are in"),
    Triple("memberLeft", "Someone left a project", ""),
    Triple("memberRemoved", "Someone was removed from a project", ""),
)

/** Accent colors an account can choose: name and fill as 0xRRGGBB (model.ts ACCENTS). */
val ACCENTS: Map<String, Int> = linkedMapOf(
    "lamp" to 0xf4c14f, "orange" to 0xf0914a, "red" to 0xf16b63, "pink" to 0xee7fb4, "violet" to 0xc77dee, "grape" to 0xa082f6,
    "blue" to 0x6f9bf7, "sky" to 0x5bb8e0, "teal" to 0x4cc0b5, "green" to 0x6cc070, "olive" to 0xb3bb55, "grey" to 0xb3b0be,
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
