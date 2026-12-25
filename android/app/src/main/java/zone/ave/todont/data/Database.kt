package zone.ave.todont.data

import android.content.Context
import androidx.room.Dao
import androidx.room.Database
import androidx.room.Insert
import androidx.room.Query
import androidx.room.Room
import androidx.room.RoomDatabase
import androidx.room.TypeConverter
import androidx.room.TypeConverters
import androidx.room.Upsert
import androidx.room.migration.Migration
import androidx.room.withTransaction
import androidx.sqlite.db.SupportSQLiteDatabase
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.JsonObject

class Converters {
    @TypeConverter fun labelsToText(v: List<String>): String = J.encodeToString(ListSerializer(String.serializer()), v)
    @TypeConverter fun textToLabels(v: String): List<String> =
        runCatching { J.decodeFromString(ListSerializer(String.serializer()), v) }.getOrDefault(emptyList())

    @TypeConverter fun recurrenceToText(v: Recurrence?): String? = v?.let { JCompact.encodeToString(Recurrence.serializer(), it) }
    @TypeConverter fun textToRecurrence(v: String?): Recurrence? =
        v?.let { runCatching { J.decodeFromString(Recurrence.serializer(), it) }.getOrNull() }

    @TypeConverter fun attachmentToText(v: Attachment?): String? = v?.let { J.encodeToString(Attachment.serializer(), it) }
    @TypeConverter fun textToAttachment(v: String?): Attachment? =
        v?.let { runCatching { J.decodeFromString(Attachment.serializer(), it) }.getOrNull() }

    @TypeConverter fun objectToText(v: JsonObject): String = v.toString()
    @TypeConverter fun textToObject(v: String): JsonObject =
        runCatching { J.parseToJsonElement(v) as JsonObject }.getOrDefault(JsonObject(emptyMap()))
}

@Dao
interface SyncDao {
    @Query("SELECT * FROM projects") suspend fun projects(): List<Project>
    @Query("SELECT * FROM members") suspend fun members(): List<Member>
    @Query("SELECT * FROM sections") suspend fun sections(): List<Section>
    @Query("SELECT * FROM tasks") suspend fun tasks(): List<Task>
    @Query("SELECT * FROM labels") suspend fun labels(): List<Label>
    @Query("SELECT * FROM filters") suspend fun filters(): List<Filter>
    @Query("SELECT * FROM comments") suspend fun comments(): List<Comment>
    @Query("SELECT * FROM reminders") suspend fun reminders(): List<Reminder>
    @Query("SELECT * FROM users") suspend fun users(): List<User>
    @Query("SELECT * FROM settings") suspend fun settings(): List<Settings>

    @Upsert suspend fun putProjects(rows: List<Project>)
    @Upsert suspend fun putMembers(rows: List<Member>)
    @Upsert suspend fun putSections(rows: List<Section>)
    @Upsert suspend fun putTasks(rows: List<Task>)
    @Upsert suspend fun putLabels(rows: List<Label>)
    @Upsert suspend fun putFilters(rows: List<Filter>)
    @Upsert suspend fun putComments(rows: List<Comment>)
    @Upsert suspend fun putReminders(rows: List<Reminder>)
    @Upsert suspend fun putUsers(rows: List<User>)
    @Upsert suspend fun putSettings(rows: List<Settings>)

    @Query("DELETE FROM projects WHERE id = :projectId") suspend fun dropProject(projectId: String)
    @Query("DELETE FROM members WHERE projectId = :projectId") suspend fun dropMembers(projectId: String)
    @Query("DELETE FROM sections WHERE projectId = :projectId") suspend fun dropSections(projectId: String)
    @Query("DELETE FROM reminders WHERE taskId IN (SELECT id FROM tasks WHERE projectId = :projectId)")
    suspend fun dropReminders(projectId: String)
    @Query("DELETE FROM tasks WHERE projectId = :projectId") suspend fun dropTasks(projectId: String)
    @Query("DELETE FROM comments WHERE projectId = :projectId") suspend fun dropComments(projectId: String)

    // Tombstones are kept for a while so a delete can be undone after it has synced.
    @Query("DELETE FROM tasks WHERE deletedAt IS NOT NULL AND deletedAt < :before") suspend fun pruneTasks(before: Long)
    @Query("DELETE FROM comments WHERE deletedAt IS NOT NULL AND deletedAt < :before") suspend fun pruneComments(before: Long)
    @Query("DELETE FROM sections WHERE deletedAt IS NOT NULL AND deletedAt < :before") suspend fun pruneSections(before: Long)
    @Query("DELETE FROM reminders WHERE deletedAt IS NOT NULL AND deletedAt < :before") suspend fun pruneReminders(before: Long)

    @Query("SELECT * FROM outbox ORDER BY mid") suspend fun outbox(): List<OutboxEntry>
    @Insert suspend fun addOutbox(rows: List<OutboxEntry>)
    @Query("DELETE FROM outbox WHERE mid <= :mid") suspend fun ackOutbox(mid: Long)

    @Query("SELECT * FROM meta") suspend fun meta(): List<Meta>
    @Upsert suspend fun putMeta(rows: List<Meta>)
}

@Database(
    entities = [
        Project::class, Member::class, Section::class, Task::class, Label::class, Filter::class,
        Comment::class, Reminder::class, User::class, Settings::class, OutboxEntry::class, Meta::class,
    ],
    version = 5,
    // Written to app/schemas (see build.gradle.kts) so migrations can be tested against them.
    exportSchema = true,
)
@TypeConverters(Converters::class)
abstract class TodontDatabase : RoomDatabase() {
    abstract fun dao(): SyncDao

    companion object {
        fun open(context: Context): TodontDatabase =
            Room.databaseBuilder(context.applicationContext, TodontDatabase::class.java, "todont.db")
                .addMigrations(MIGRATION_1_2, MIGRATION_2_3, MIGRATION_3_4, MIGRATION_4_5)
                // A downgrade (an older build installed over a newer one) cannot be migrated:
                // every table is dropped, the outbox and meta included, so changes not yet
                // sent are lost and the next open starts over with a new client id and a
                // full pull. An upgrade without a migration is a bug and fails loudly
                // instead of dropping the outbox the same way.
                .fallbackToDestructiveMigrationOnDowngrade(dropAllTables = true)
                .build()

        /**
         * Version 2 follows the server's 0002 migration: showCompleted moved
         * from the membership to the project, memberships gained the two
         * notification switches, users gained avatarAt.
         */
        val MIGRATION_1_2 = object : Migration(1, 2) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL("ALTER TABLE projects ADD COLUMN showCompleted INTEGER NOT NULL DEFAULT 0")
                db.execSQL("ALTER TABLE users ADD COLUMN avatarAt INTEGER")
                // SQLite on Android 8 cannot drop a column, so the table is rebuilt without showCompleted.
                db.execSQL(
                    "CREATE TABLE members_new (id TEXT NOT NULL, seq INTEGER NOT NULL, updatedAt INTEGER NOT NULL, deletedAt INTEGER, " +
                        "projectId TEXT NOT NULL, userId TEXT NOT NULL, role TEXT NOT NULL, sortOrder REAL NOT NULL, favorite INTEGER NOT NULL, " +
                        "notifyAdded INTEGER NOT NULL, notifyCompleted INTEGER NOT NULL, joinedAt INTEGER NOT NULL, PRIMARY KEY(id))",
                )
                db.execSQL(
                    "INSERT INTO members_new (id, seq, updatedAt, deletedAt, projectId, userId, role, sortOrder, favorite, notifyAdded, notifyCompleted, joinedAt) " +
                        "SELECT id, seq, updatedAt, deletedAt, projectId, userId, role, sortOrder, favorite, 0, 0, joinedAt FROM members",
                )
                db.execSQL("DROP TABLE members")
                db.execSQL("ALTER TABLE members_new RENAME TO members")
                // The old build pulled rows without keeping these fields, so the next sync fetches
                // everything again; Repository takes the answer to since = 0 as the complete state
                // and replaces the synced tables with it (the outbox stays).
                db.execSQL("UPDATE meta SET value = '0' WHERE `key` = 'since'")
            }
        }

        /** Version 3 follows the server's 0003 migration: memberships gained mcpAccess. */
        val MIGRATION_2_3 = object : Migration(2, 3) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL("ALTER TABLE members ADD COLUMN mcpAccess TEXT NOT NULL DEFAULT 'rw'")
                // Rows pulled so far came without the field, so the next sync fetches everything
                // again, replacing the synced tables (see MIGRATION_1_2).
                db.execSQL("UPDATE meta SET value = '0' WHERE `key` = 'since'")
            }
        }

        /** Version 4 follows the server's 0005 migration: sections gained showCompleted. */
        val MIGRATION_3_4 = object : Migration(3, 4) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL("ALTER TABLE sections ADD COLUMN showCompleted INTEGER NOT NULL DEFAULT 0")
                // Rows pulled so far came without the field, so the next sync fetches everything
                // again, replacing the synced tables (see MIGRATION_1_2).
                db.execSQL("UPDATE meta SET value = '0' WHERE `key` = 'since'")
            }
        }

        /** Version 5 follows the server's 0006 migration: sections gained hideChecks. */
        val MIGRATION_4_5 = object : Migration(4, 5) {
            override fun migrate(db: SupportSQLiteDatabase) {
                db.execSQL("ALTER TABLE sections ADD COLUMN hideChecks INTEGER NOT NULL DEFAULT 0")
                // Rows pulled so far came without the field, so the next sync fetches everything
                // again, replacing the synced tables (see MIGRATION_1_2).
                db.execSQL("UPDATE meta SET value = '0' WHERE `key` = 'since'")
            }
        }
    }
}

class RoomStore(private val db: TodontDatabase) : LocalStore {
    private val dao = db.dao()

    override suspend fun load(): Stored = db.withTransaction {
        val cutoff = System.currentTimeMillis() - 30L * 86_400_000
        dao.pruneTasks(cutoff); dao.pruneComments(cutoff); dao.pruneSections(cutoff); dao.pruneReminders(cutoff)
        val t = Tables()
        t.merge(
            Changes(
                dao.projects(), dao.members(), dao.sections(), dao.tasks(), dao.labels(),
                dao.filters(), dao.comments(), dao.reminders(), dao.users(), dao.settings(),
            ),
        )
        Stored(t, dao.outbox(), dao.meta().associate { it.key to it.value })
    }

    override suspend fun append(entries: List<OutboxEntry>, nextMid: Long) = db.withTransaction {
        dao.addOutbox(entries)
        dao.putMeta(listOf(Meta(MetaKeys.NEXT_MID, nextMid.toString())))
    }

    override suspend fun commitSync(reset: Boolean, changes: Changes, purgedProjects: List<String>, since: Long, ackedThrough: Long) =
        db.withTransaction {
            if (reset) {
                // Keep the outbox and meta; everything synced is replaced.
                val w = db.openHelper.writableDatabase
                for (table in listOf("projects", "members", "sections", "tasks", "labels", "filters", "comments", "reminders", "users", "settings")) {
                    w.execSQL("DELETE FROM $table")
                }
            }
            // SQLite caps bound parameters per statement; Room splits nothing for us.
            changes.projects.chunked(400).forEach { dao.putProjects(it) }
            changes.members.chunked(400).forEach { dao.putMembers(it) }
            changes.sections.chunked(400).forEach { dao.putSections(it) }
            changes.tasks.chunked(400).forEach { dao.putTasks(it) }
            changes.labels.chunked(400).forEach { dao.putLabels(it) }
            changes.filters.chunked(400).forEach { dao.putFilters(it) }
            changes.comments.chunked(400).forEach { dao.putComments(it) }
            changes.reminders.chunked(400).forEach { dao.putReminders(it) }
            changes.users.chunked(400).forEach { dao.putUsers(it) }
            changes.settings.chunked(400).forEach { dao.putSettings(it) }
            for (p in purgedProjects) {
                dao.dropReminders(p); dao.dropTasks(p); dao.dropComments(p); dao.dropSections(p); dao.dropMembers(p); dao.dropProject(p)
            }
            dao.ackOutbox(ackedThrough)
            dao.putMeta(listOf(Meta(MetaKeys.SINCE, since.toString())))
        }

    override suspend fun setMeta(values: Map<String, String>) = dao.putMeta(values.map { Meta(it.key, it.value) })

    override suspend fun wipe() = db.withTransaction {
        val w = db.openHelper.writableDatabase
        for (table in listOf("projects", "members", "sections", "tasks", "labels", "filters", "comments", "reminders", "users", "settings", "outbox", "meta")) {
            w.execSQL("DELETE FROM $table")
        }
    }
}
