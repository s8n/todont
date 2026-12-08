package zone.ave.todont

import android.app.Application
import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.ProcessLifecycleOwner
import zone.ave.todont.data.Actions
import zone.ave.todont.data.Prefs
import zone.ave.todont.data.Repository
import zone.ave.todont.data.RoomStore
import zone.ave.todont.data.TodontDatabase
import zone.ave.todont.notify.Notifier
import zone.ave.todont.notify.Reminders
import zone.ave.todont.sync.Api
import zone.ave.todont.sync.LiveSocket
import zone.ave.todont.sync.SyncEngine
import zone.ave.todont.sync.SyncState
import zone.ave.todont.sync.SyncWorker
import zone.ave.todont.widget.updateWidgets
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.JsonPrimitive
import java.time.ZoneId

/** Owns the long-lived pieces and wires up everything that should cause a sync. */
class App : Application() {
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    val prefs by lazy { Prefs(this) }
    val repo by lazy { Repository(RoomStore(TodontDatabase.open(this))) }
    val api by lazy { Api(prefs) }
    val sync by lazy { SyncEngine(repo, api) }
    val actions by lazy { Actions(repo) }
    val reminders by lazy { Reminders(this) }
    val avatars by lazy { zone.ave.todont.data.Avatars(java.io.File(cacheDir, "avatars"), api) }
    private val live by lazy { LiveSocket(api.client, prefs, scope) { sync.request() } }

    private val _signedIn = MutableStateFlow(false)
    val signedIn: StateFlow<Boolean> = _signedIn
    private val openLock = Mutex()
    private var foreground = false

    @OptIn(FlowPreview::class)
    override fun onCreate() {
        super.onCreate()
        Notifier.ensureChannels(this)
        // A token this install cannot decrypt (data copied from another phone) is no session at all.
        if (prefs.tokenUnreadable) {
            prefs.token = null
            prefs.clearSessionState()
        }
        _signedIn.value = prefs.signedIn
        sync.start(scope)

        // 1. The outbox changed.
        scope.launch {
            repo.outboxChanged.collect {
                sync.request()
                // If the app is closed before this goes out, WorkManager sends it.
                SyncWorker.flushWhenOnline(this@App)
            }
        }
        // 2. The app came to the foreground; the live socket runs only then.
        ProcessLifecycleOwner.get().lifecycle.addObserver(object : DefaultLifecycleObserver {
            override fun onStart(owner: LifecycleOwner) {
                foreground = true
                if (prefs.signedIn) {
                    live.start()
                    sync.request()
                    scope.launch { if (ensureOpen()) { syncTimezone(); reminders.refresh() } }
                }
            }
            override fun onStop(owner: LifecycleOwner) {
                foreground = false
                live.stop()
            }
        })
        // 3. The connection came back.
        getSystemService(ConnectivityManager::class.java)?.registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                if (prefs.signedIn) sync.request()
            }
        })
        // A session the server no longer accepts sends the user back to sign-in; local data and queued changes stay.
        scope.launch {
            sync.status.collect {
                if (it.state == SyncState.SignedOut && prefs.signedIn) {
                    prefs.token = null
                    // The push registration went with the session; signing in again registers anew.
                    prefs.clearSessionState()
                    live.stop()
                    _signedIn.value = false
                }
            }
        }
        // Widgets and alarms follow the data.
        scope.launch {
            repo.state.drop(1).debounce(400).collect {
                updateWidgets(this@App)
                if (prefs.signedIn) reminders.refresh()
            }
        }
        // The launcher icon follows the accent, whether it was picked here or arrived by sync.
        scope.launch {
            repo.state.filter { it.userId.isNotEmpty() }.map { it.accent }.distinctUntilChanged().collect { LauncherIcon.apply(this@App, it) }
        }
        if (prefs.signedIn) {
            SyncWorker.schedulePeriodic(this)
            scope.launch { ensureOpen() }
        }
    }

    /** Load the local database if needed. False when nobody is signed in. Used by everything that can run without the UI. */
    suspend fun ensureOpen(newClient: Boolean = false): Boolean = openLock.withLock {
        val user = prefs.userId
        if (!prefs.signedIn || user == null) return false
        if (!repo.isOpen || newClient) repo.open(user, newClient)
        true
    }

    suspend fun onSignedIn(serverUrl: String, userId: String, token: String) {
        val sameAccount = prefs.userId == userId && prefs.serverUrl == serverUrl
        prefs.serverUrl = serverUrl
        prefs.userId = userId
        prefs.token = token
        // A new session registers push and sends the time zone again.
        prefs.clearSessionState()
        if (!sameAccount) prefs.collapsedSections = emptySet()
        // Opening for a different account than before drops the old account's data;
        // either way this sign-in gets its own client id, in case the data was copied here.
        repo.close()
        ensureOpen(newClient = true)
        _signedIn.value = true
        SyncWorker.schedulePeriodic(this)
        if (foreground) live.start()
        sync.syncNow()
        syncTimezone()
        reminders.refresh()
    }

    suspend fun signOut() {
        live.stop()
        SyncWorker.cancelAll(this)
        withTimeoutOrNull(5000) { reminders.dropPush() }
        zone.ave.todont.notify.LocalAlarms.cancel(this)
        withTimeoutOrNull(5000) { api.logout() }
        prefs.clearSession()
        repo.wipe()
        avatars.clear()
        java.io.File(cacheDir, "attachments").deleteRecursively()
        Notifier.cancelAll(this)
        _signedIn.value = false
        updateWidgets(this)
    }

    /** The server computes reminder times in the user's zone, so it has to know when the phone's zone changes. */
    suspend fun syncTimezone() {
        if (!repo.isOpen) return
        val zone = ZoneId.systemDefault().id
        val known = repo.snapshot.timezone
        // Only a change of the phone's own zone is sent. prefs remember the zone this
        // phone was last in (sent or already there), so a zone set elsewhere, on the web
        // or by a phone in another zone, is not overwritten on every start.
        if (prefs.lastTimezone == zone) return
        if (known == zone) {
            prefs.lastTimezone = zone
            return
        }
        actions.setSetting("timezone", JsonPrimitive(zone))
        prefs.lastTimezone = zone
    }

    companion object {
        fun of(context: Context): App = context.applicationContext as App
    }
}
