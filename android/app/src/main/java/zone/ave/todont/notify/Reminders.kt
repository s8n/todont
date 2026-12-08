package zone.ave.todont.notify

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import zone.ave.todont.App
import zone.ave.todont.data.Op
import zone.ave.todont.data.newId
import zone.ave.todont.logic.localParts
import zone.ave.todont.sync.SyncWorker
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.unifiedpush.android.connector.UnifiedPush

enum class ReminderMode { UnifiedPush, LocalAlarms }

/**
 * Decides how reminders reach this phone and keeps exactly one way active.
 *
 * UnifiedPush is used when a distributor is installed (and the user has not
 * opted out): the server sends each reminder as a push message. It only
 * counts as active once the server holds our endpoint; until then, and
 * whenever no distributor exists, reminders are local alarms computed from
 * the data on the phone. The two never run together, so nothing is shown twice.
 */
class Reminders(private val app: App) {
    fun distributors(): List<String> = runCatching { UnifiedPush.getDistributors(app) }.getOrDefault(emptyList())
    fun currentDistributor(): String? = runCatching { UnifiedPush.getAckDistributor(app) ?: UnifiedPush.getSavedDistributor(app) }.getOrNull()

    val wantsPush: Boolean get() = !app.prefs.preferLocalAlarms && distributors().isNotEmpty()
    val mode: ReminderMode get() = if (wantsPush && app.prefs.pushEndpoint != null) ReminderMode.UnifiedPush else ReminderMode.LocalAlarms

    /** Bring registration and alarms in line with the current choice. Safe to call often. */
    suspend fun refresh() {
        if (!app.prefs.signedIn) return
        if (wantsPush) {
            if (app.prefs.pushEndpoint == null) register(null)
        } else {
            dropPush()
        }
        if (mode == ReminderMode.LocalAlarms) LocalAlarms.run(app, app.repo.snapshot) else LocalAlarms.cancel(app)
    }

    /** Register with `distributor`, or with the saved or default one when null. The endpoint arrives in [PushReceiver]. */
    suspend fun register(distributor: String?) {
        val vapid = runCatching { app.api.pushKey() }.getOrNull()
        runCatching {
            if (distributor != null) {
                UnifiedPush.saveDistributor(app, distributor)
                UnifiedPush.register(app, INSTANCE, null, vapid)
            } else {
                UnifiedPush.tryUseCurrentOrDefaultDistributor(app) { ok ->
                    if (ok) runCatching { UnifiedPush.register(app, INSTANCE, null, vapid) }
                }
            }
        }
    }

    suspend fun choose(distributor: String?) {
        if (distributor == null) {
            app.prefs.preferLocalAlarms = true
            dropPush()
        } else {
            app.prefs.preferLocalAlarms = false
            if (currentDistributor() != distributor) dropPush()
            register(distributor)
        }
        refresh()
    }

    /** Stop push on both ends. */
    suspend fun dropPush() {
        val endpoint = app.prefs.pushEndpoint
        app.prefs.pushEndpoint = null
        if (endpoint != null) withTimeoutOrNull(5000) { runCatching { app.api.unregisterPush(endpoint) } }
        runCatching {
            if (UnifiedPush.getSavedDistributor(app) != null) UnifiedPush.unregister(app, INSTANCE)
            UnifiedPush.removeDistributor(app)
        }
    }

    companion object {
        const val INSTANCE = "default"
    }
}

/** The Complete and Snooze buttons on a reminder notification. */
class ReminderActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val taskId = intent.getStringExtra(Notifier.EXTRA_TASK_ID) ?: return
        val app = context.applicationContext as App
        val done = goAsync()
        CoroutineScope(Dispatchers.Default).launch {
            try {
                if (!app.ensureOpen()) return@launch
                Notifier.cancel(context, taskId)
                when (intent.action) {
                    Notifier.ACTION_COMPLETE -> app.actions.complete(listOf(taskId))
                    Notifier.ACTION_SNOOZE -> {
                        // An ordinary reminder an hour from now: it syncs, so it works in either mode.
                        val at = localParts(null, System.currentTimeMillis() + 60 * 60_000)
                        app.repo.submit(
                            listOf(
                                Op("put", "reminders", newId(), buildJsonObject {
                                    put("taskId", taskId); put("kind", "at"); put("at", "${at.date}T${at.time}")
                                }),
                            ),
                        )
                    }
                }
                app.reminders.refresh()
                // Try now, in the app's scope so that giving up waiting does not cancel a
                // request already on its way (which would send the same ops again later).
                // If it is not done in time or the phone is offline, WorkManager finishes the job.
                val run = app.scope.async { app.sync.syncNow() }
                if (withTimeoutOrNull(8000) { run.await() } != true) SyncWorker.flushWhenOnline(context)
            } finally {
                done.finish()
            }
        }
    }
}
