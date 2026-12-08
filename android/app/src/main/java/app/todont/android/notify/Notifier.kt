package app.todont.android.notify

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import app.todont.android.MainActivity
import app.todont.android.R

object Notifier {
    const val CHANNEL = "reminders"
    const val EXTRA_TASK_ID = "taskId"
    const val ACTION_COMPLETE = "app.todont.android.COMPLETE"
    const val ACTION_SNOOZE = "app.todont.android.SNOOZE"

    fun ensureChannel(context: Context) {
        val nm = context.getSystemService(NotificationManager::class.java)
        if (nm.getNotificationChannel(CHANNEL) == null) {
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL, "Reminders", NotificationManager.IMPORTANCE_HIGH).apply {
                    description = "Task reminders"
                },
            )
        }
    }

    fun canNotify(context: Context): Boolean =
        NotificationManagerCompat.from(context).areNotificationsEnabled() &&
            (Build.VERSION.SDK_INT < 33 ||
                ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED)

    private fun idFor(taskId: String?): Int = (taskId ?: "todont").hashCode()

    /** Show a reminder. With a task id it gets Complete and Snooze actions and opens the task when tapped. */
    fun show(context: Context, taskId: String?, title: String, body: String) {
        if (!canNotify(context)) return
        ensureChannel(context)
        val id = idFor(taskId)
        val immutable = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        val open = PendingIntent.getActivity(
            context, id,
            Intent(context, MainActivity::class.java).apply {
                action = Intent.ACTION_VIEW
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
                if (taskId != null) putExtra(EXTRA_TASK_ID, taskId)
            },
            immutable,
        )
        val b = NotificationCompat.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_check)
            .setContentTitle(title)
            .setContentText(body)
            .setContentIntent(open)
            .setAutoCancel(true)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
        if (taskId != null) {
            fun action(name: String) = PendingIntent.getBroadcast(
                context, id,
                Intent(context, ReminderActionReceiver::class.java).setAction(name).putExtra(EXTRA_TASK_ID, taskId),
                immutable,
            )
            b.addAction(0, "Complete", action(ACTION_COMPLETE))
            b.addAction(0, "Snooze 1 hour", action(ACTION_SNOOZE))
        }
        @Suppress("MissingPermission")
        NotificationManagerCompat.from(context).notify(id, b.build())
    }

    fun cancel(context: Context, taskId: String) {
        NotificationManagerCompat.from(context).cancel(idFor(taskId))
    }
}
