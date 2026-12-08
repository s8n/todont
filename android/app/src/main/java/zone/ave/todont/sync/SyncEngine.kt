package zone.ave.todont.sync

import zone.ave.todont.data.Repository
import zone.ave.todont.data.SyncRequest
import zone.ave.todont.data.SyncResponse
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.io.IOException

/** The one call sync needs, so tests can stand in a fake server. */
interface SyncApi {
    /** Throws [IOException] when the server cannot be reached and [ApiError] when it answers with an error. */
    suspend fun sync(req: SyncRequest): SyncResponse
}

class ApiError(val status: Int, message: String, val code: String? = null) : Exception(message)

enum class SyncState { Idle, Syncing, Offline, SignedOut, Failed }

data class SyncStatus(val state: SyncState = SyncState.Idle, val message: String? = null, val lastSyncAt: Long = 0)

/**
 * Runs the client algorithm from docs/PROTOCOL.md: send the outbox with
 * `since`, store what comes back, repeat while ops remain.
 */
class SyncEngine(
    private val repo: Repository,
    private val api: SyncApi,
    private val clock: () -> Long = System::currentTimeMillis,
) {
    private val lock = Mutex()
    private val _status = MutableStateFlow(SyncStatus())
    val status: StateFlow<SyncStatus> = _status
    private val wake = Channel<Unit>(Channel.CONFLATED)

    /** Ask for a sync soon. Cheap; calls while one is running collapse into one more run. */
    fun request() {
        wake.trySend(Unit)
    }

    /** Serve [request] calls for as long as `scope` lives, retrying with backoff while offline with work queued. */
    fun start(scope: CoroutineScope) = scope.launch {
        var backoff = 2_000L
        while (true) {
            wake.receive()
            while (true) {
                val ok = syncNow()
                if (ok || _status.value.state == SyncState.SignedOut || !repo.hasPending()) break
                // Offline with changes waiting: try again later, or sooner if something asks.
                withTimeoutOrNull(backoff) { wake.receive() }
                backoff = (backoff * 2).coerceAtMost(5 * 60_000L)
            }
            backoff = 2_000L
        }
    }

    /**
     * Sync until the outbox is empty or the server stops taking ops. False if
     * the server could not be reached. Single-flight: a call made while
     * another runs waits for it and then syncs again, so the same mids are
     * never in two requests at once.
     */
    suspend fun syncNow(): Boolean = lock.withLock {
        if (!repo.isOpen) return@withLock false
        _status.value = _status.value.copy(state = SyncState.Syncing, message = null)
        try {
            // Bounded: each round either settles ops or is the last.
            for (round in 0 until 50) {
                val req = repo.nextRequest() ?: break
                // Once ops are on their way, the answer is awaited and stored even if
                // the caller gives up: the server applies them either way, and a
                // client that forgot it sent them would send the same mids again.
                // OkHttp's own timeouts bound the wait.
                val settled = if (req.ops.isEmpty()) {
                    repo.applyResponse(api.sync(req), req.since)
                } else {
                    withContext(NonCancellable) { repo.applyResponse(api.sync(req), req.since) }
                }
                if (!repo.hasPending() || (req.ops.isNotEmpty() && settled == 0)) break
            }
            _status.value = SyncStatus(SyncState.Idle, null, clock())
            true
        } catch (e: CancellationException) {
            _status.value = _status.value.copy(state = SyncState.Idle)
            throw e
        } catch (e: ApiError) {
            _status.value = if (e.status == 401) _status.value.copy(state = SyncState.SignedOut, message = e.message)
            else _status.value.copy(state = SyncState.Failed, message = e.message)
            false
        } catch (e: IOException) {
            _status.value = _status.value.copy(state = SyncState.Offline, message = e.message)
            false
        }
    }
}
