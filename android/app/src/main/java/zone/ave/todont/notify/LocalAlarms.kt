package zone.ave.todont.notify

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import zone.ave.todont.App
import zone.ave.todont.data.Snapshot
import zone.ave.todont.data.isLive
import zone.ave.todont.logic.formatDue
import zone.ave.todont.logic.plainText
import zone.ave.todont.logic.todayIn
import zone.ave.todont.logic.zonedToUtc
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

data class DueReminder(val fireAt: Long, val taskId: String, val title: String, val body: String)

/**
 * Reminders without any push service: the next one is computed from the local
 * reminders table and timed tasks, and set as an exact alarm. Same rules as
 * the server's (server/src/reminders.ts), in the phone's own time zone.
 */
object LocalAlarms {
    private const val MIN = 60_000L
    private const val LATE_LIMIT = 12 * 60 * MIN

    /** Every reminder instant the data implies, past or future, unsorted. */
    fun all(s: Snapshot, now: Long = System.currentTimeMillis()): List<DueReminder> {
        val out = ArrayList<DueReminder>()
        val today = todayIn(null, now)
        val withReminder = HashSet<String>()
        // As on the server, tasks in archived projects stay quiet (openTasks below already leaves them out).
        val active = s.projects.mapTo(HashSet()) { it.id }
        fun body(taskId: String): String {
            val t = s.t.tasks[taskId] ?: return ""
            return t.dueDate?.let { "Due " + formatDue(it, today, t.dueTime).replaceFirstChar { c -> c.lowercase() } } ?: ""
        }
        for (r in s.t.reminders.values) {
            if (!r.isLive || r.userId != s.userId) continue
            withReminder.add(r.taskId)
            val task = s.task(r.taskId) ?: continue
            if (task.completedAt != null || task.projectId !in active) continue
            val at = when (r.kind) {
                "at" -> r.at?.takeIf { it.length >= 16 }?.let { runCatching { zonedToUtc(it.substring(0, 10), it.substring(11, 16), null) }.getOrNull() }
                // A task due on a day without a time counts as due at 09:00.
                else -> task.dueDate?.let { runCatching { zonedToUtc(it, task.dueTime ?: "09:00", null) - (r.minutesBefore ?: 0) * MIN }.getOrNull() }
            } ?: continue
            out.add(DueReminder(at, task.id, plainText(task.title), body(task.id)))
        }
        val lead = s.autoReminder
        if (lead != null) {
            for (task in s.openTasks) {
                if (task.dueDate == null || task.dueTime == null || task.id in withReminder) continue
                if (task.assigneeId != null && task.assigneeId != s.userId) continue
                val at = runCatching { zonedToUtc(task.dueDate, task.dueTime, null) }.getOrNull() ?: continue
                out.add(DueReminder(at - lead * MIN, task.id, plainText(task.title), body(task.id)))
            }
        }
        return out
    }

    private fun pending(context: Context): PendingIntent = PendingIntent.getBroadcast(
        context, 1, Intent(context, AlarmReceiver::class.java), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )

    /**
     * Stop local alarms, as when push takes over. Reminders count as shown up
     * to now, so falling back to local alarms later does not show again what
     * push has already delivered meanwhile.
     */
    fun cancel(context: Context) {
        context.getSystemService(AlarmManager::class.java).cancel(pending(context))
        (context.applicationContext as App).prefs.remindersShownUntil = System.currentTimeMillis()
    }

    /** Show what has come due since the last look, then set the alarm for the next one. */
    fun run(context: Context, s: Snapshot) {
        val app = context.applicationContext as App
        val now = System.currentTimeMillis()
        // The first run starts the clock; reminders from before the app was set up stay quiet.
        if (app.prefs.remindersShownUntil == 0L) app.prefs.remindersShownUntil = now
        val since = maxOf(app.prefs.remindersShownUntil, now - LATE_LIMIT)
        val all = all(s, now)
        for (r in all.filter { it.fireAt in (since + 1)..now }.distinctBy { it.taskId }) {
            Notifier.show(context, r.taskId, r.title, r.body)
        }
        app.prefs.remindersShownUntil = now
        val next = all.filter { it.fireAt > now }.minOfOrNull { it.fireAt }
        val am = context.getSystemService(AlarmManager::class.java)
        if (next == null) {
            am.cancel(pending(context))
            return
        }
        val exact = Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms()
        if (exact) am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, pending(context))
        // Without the exact-alarm permission the reminder may come a few minutes late, which beats not at all.
        else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, next, pending(context))
    }
}

/** Fires for a local alarm, after a reboot, and when the clock or time zone changes. */
class AlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val app = context.applicationContext as App
        val done = goAsync()
        CoroutineScope(Dispatchers.Default).launch {
            try {
                if (app.ensureOpen()) {
                    if (intent.action == Intent.ACTION_TIMEZONE_CHANGED) app.syncTimezone()
                    app.reminders.refresh()
                }
            } finally {
                done.finish()
            }
        }
    }
}
