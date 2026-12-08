package zone.ave.todont.debug

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import zone.ave.todont.App
import zone.ave.todont.data.Changes
import zone.ave.todont.data.Comment
import zone.ave.todont.data.Filter
import zone.ave.todont.data.Label
import zone.ave.todont.data.Member
import zone.ave.todont.data.Project
import zone.ave.todont.data.Recurrence
import zone.ave.todont.data.Reminder
import zone.ave.todont.data.Section
import zone.ave.todont.data.SyncResponse
import zone.ave.todont.data.Task
import zone.ave.todont.data.User
import zone.ave.todont.data.memberId
import zone.ave.todont.logic.addDays
import zone.ave.todont.logic.todayIn
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

/**
 * Signs the debug build in to a server that does not exist and hands it a
 * made-up first sync, so every screen has something to show. The app then
 * simply behaves as if it were offline. Not compiled into release builds.
 */
class DemoReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val app = App.of(context)
        val done = goAsync()
        CoroutineScope(Dispatchers.Default).launch {
            try {
                app.onSignedIn("https://demo.invalid", ME, "tda_demo")
                // There is no server to fetch kiwi's picture from, so one is put straight into the cache.
                app.avatars.put("kiwi", 1, demoPicture())
                app.repo.applyResponse(SyncResponse(seq = 1, changes = sample()))
            } finally {
                done.finish()
            }
        }
    }

    private fun demoPicture(): ByteArray {
        val b = android.graphics.Bitmap.createBitmap(64, 64, android.graphics.Bitmap.Config.ARGB_8888)
        val c = android.graphics.Canvas(b)
        c.drawColor(0xFF6CC070.toInt())
        c.drawCircle(32f, 36f, 20f, android.graphics.Paint().apply { color = 0xFF7A5230.toInt(); isAntiAlias = true })
        val out = java.io.ByteArrayOutputStream()
        b.compress(android.graphics.Bitmap.CompressFormat.JPEG, 90, out)
        return out.toByteArray()
    }

    private fun sample(): Changes {
        val today = todayIn(null)
        val now = System.currentTimeMillis()
        val projects = listOf(
            Project(id = "inbox", name = "Inbox", isInbox = true, ownerId = ME, seq = 1),
            Project(id = "recipes", name = "recipes", color = "orange", ownerId = ME, seq = 1),
            Project(id = "shopping", name = "shopping list", color = "green", ownerId = ME, seq = 1),
            Project(id = "hamburg", name = "hamburg list", color = "sky", ownerId = ME, view = "board", seq = 1),
            Project(id = "why", name = "why 2025 (formerly emf camp 2024)", color = "grape", ownerId = ME, seq = 1),
        )
        val members = projects.mapIndexed { i, p ->
            Member(id = memberId(p.id, ME), projectId = p.id, userId = ME, role = "owner", sortOrder = i.toDouble(), favorite = p.id == "shopping", seq = 1)
        } + Member(id = memberId("shopping", "kiwi"), projectId = "shopping", userId = "kiwi", seq = 1)
        var order = 0.0
        fun t(id: String, project: String, title: String, parent: String? = null, section: String? = null, build: Task.() -> Task = { this }) =
            Task(id = id, projectId = project, title = title, parentId = parent, sectionId = section, sortOrder = ++order, createdBy = ME, createdAt = now, seq = 1).build()
        val tasks = listOf(
            t("lasagna", "recipes", "[lasagna](https://en.wikipedia.org/wiki/Lasagna)") { copy(description = "serves **four**, takes about 90 minutes") },
            t("l1", "recipes", "450g minced meat", "lasagna"),
            t("l2", "recipes", "lasagna sheets", "lasagna"),
            t("l3", "recipes", "2 cans chopped tomatoes", "lasagna") { copy(completedAt = now, completedBy = ME) },
            t("l4", "recipes", "bechamel", "lasagna"),
            t("l4a", "recipes", "butter", "l4"),
            t("l4b", "recipes", "flour", "l4"),
            t("l4c", "recipes", "milk", "l4"),
            t("l5", "recipes", "mozzarella", "lasagna"),
            t("curry", "recipes", "green curry") { copy(collapsed = true) },
            t("c1", "recipes", "curry paste", "curry"),
            t("c2", "recipes", "coconut milk", "curry"),
            t("pancakes", "recipes", "pancakes") { copy(labels = listOf("quick")) },
            t("s1", "shopping", "green tea") { copy(assigneeId = "kiwi") },
            t("s2", "shopping", "oat milk", section = "dairy") { copy(priority = 2, dueDate = today) },
            t("s3", "shopping", "dish soap") { copy(dueDate = addDays(today, -2), priority = 1) },
            t("h1", "hamburg", "bedside lights", section = "ikea") { copy(priority = 3) },
            t("h2", "hamburg", "shelf brackets", section = "ikea"),
            t("h3", "hamburg", "bike lock", section = "other"),
            t("h4", "hamburg", "register address") { copy(dueDate = addDays(today, 3), deadline = addDays(today, 10)) },
            t("i1", "inbox", "call the dentist") { copy(dueDate = today, dueTime = "15:00", priority = 1) },
            t("i2", "inbox", "water the plants") {
                copy(dueDate = today, recurrence = Recurrence(freq = "day", interval = 3, text = "every 3 days"), labels = listOf("home"))
            },
            t("i3", "inbox", "read https://example.com/article") { copy(dueDate = addDays(today, 1)) },
            t("w1", "why", "tent lamp") { copy(dueDate = addDays(today, 6)) },
            t("w2", "why", "pack `usb-c` cables and *spare* batteries") { copy(dueDate = addDays(today, 20)) },
        )
        return Changes(
            users = listOf(User(id = ME, name = "ave", seq = 1), User(id = "kiwi", name = "kiwi", avatarAt = 1, seq = 1)),
            projects = projects,
            members = members,
            sections = listOf(
                Section(id = "dairy", projectId = "shopping", name = "dairy", sortOrder = 1.0, seq = 1),
                Section(id = "ikea", projectId = "hamburg", name = "ikea", sortOrder = 1.0, seq = 1),
                Section(id = "other", projectId = "hamburg", name = "other stores", sortOrder = 2.0, seq = 1),
            ),
            tasks = tasks,
            labels = listOf(Label(id = "lb1", userId = ME, name = "home", color = "teal", seq = 1), Label(id = "lb2", userId = ME, name = "quick", color = "pink", seq = 1)),
            filters = listOf(Filter(id = "f1", userId = ME, name = "urgent or late", query = "p1, overdue", color = "red", favorite = true, seq = 1)),
            comments = listOf(Comment(id = "cm1", projectId = "recipes", taskId = "lasagna", userId = "kiwi", content = "use the **big** dish", createdAt = now, seq = 1)),
            reminders = listOf(Reminder(id = "r1", taskId = "i1", userId = ME, kind = "before", minutesBefore = 30, seq = 1)),
        )
    }

    private companion object {
        const val ME = "demo"
    }
}
