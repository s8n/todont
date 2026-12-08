package zone.ave.todont.notify

import zone.ave.todont.App
import zone.ave.todont.data.J
import zone.ave.todont.sync.str
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.serialization.json.jsonObject
import org.unifiedpush.android.connector.FailedReason
import org.unifiedpush.android.connector.PushService
import org.unifiedpush.android.connector.data.PushEndpoint
import org.unifiedpush.android.connector.data.PushMessage

/** Receives UnifiedPush events. Messages are Web Push (RFC 8291); the connector decrypts them. */
class PushReceiver : PushService() {
    private val scope = CoroutineScope(Dispatchers.Default)
    private val app get() = applicationContext as App

    override fun onNewEndpoint(endpoint: PushEndpoint, instance: String) {
        val keys = endpoint.pubKeySet ?: return
        scope.launch {
            val old = app.prefs.pushEndpoint
            runCatching {
                app.api.registerPush(endpoint.url, keys.pubKey, keys.auth)
                if (old != null && old != endpoint.url) runCatching { app.api.unregisterPush(old) }
                app.prefs.pushEndpoint = endpoint.url
            }
            // Switches the local alarms off once the server has the endpoint.
            if (app.ensureOpen()) app.reminders.refresh()
        }
    }

    override fun onMessage(message: PushMessage, instance: String) {
        // Something changed on the server either way.
        app.sync.request()
        if (!message.decrypted) return
        val o = runCatching { J.parseToJsonElement(String(message.content)).jsonObject }.getOrNull() ?: return
        when (o.str("type")) {
            "reminder" -> Notifier.show(this, o.str("taskId"), o.str("title") ?: "Reminder", o.str("body") ?: "")
            "test" -> Notifier.show(this, null, o.str("title") ?: "todont", o.str("body") ?: "")
            "event" -> Notifier.showEvent(this, o.str("title") ?: return, o.str("body") ?: "", o.str("projectId"), o.str("taskId"))
        }
    }

    override fun onRegistrationFailed(reason: FailedReason, instance: String) = fallBack()

    override fun onUnregistered(instance: String) = fallBack()

    /** Push is gone: forget the endpoint so local alarms take over. */
    private fun fallBack() {
        scope.launch {
            val old = app.prefs.pushEndpoint
            app.prefs.pushEndpoint = null
            if (old != null) runCatching { app.api.unregisterPush(old) }
            if (app.ensureOpen() && app.reminders.mode == ReminderMode.LocalAlarms) LocalAlarms.run(app, app.repo.snapshot)
        }
    }
}
