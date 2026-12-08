package app.todont.android.sync

import app.todont.android.data.Prefs
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener

/**
 * The /api/live WebSocket: the server says "sync" when something changed.
 * Held open only while the app is on screen; reconnects with backoff.
 */
class LiveSocket(
    private val client: OkHttpClient,
    private val prefs: Prefs,
    private val scope: CoroutineScope,
    private val onPoke: () -> Unit,
) {
    private var job: Job? = null
    private var socket: WebSocket? = null

    fun start() {
        if (job?.isActive == true) return
        job = scope.launch {
            var backoff = 1_000L
            while (isActive) {
                val base = prefs.serverUrl
                val token = prefs.token
                if (base == null || token == null) return@launch
                val closed = kotlinx.coroutines.CompletableDeferred<Boolean>()
                val req = Request.Builder().url(base + "/api/live").header("Authorization", "Bearer $token").build()
                val ws = client.newWebSocket(req, object : WebSocketListener() {
                    override fun onOpen(webSocket: WebSocket, response: Response) {
                        // Whatever happened while we were away.
                        onPoke()
                    }
                    override fun onMessage(webSocket: WebSocket, text: String) {
                        if (text.contains("\"sync\"")) onPoke()
                    }
                    override fun onClosed(webSocket: WebSocket, code: Int, reason: String) { closed.complete(true) }
                    override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) { closed.complete(false) }
                })
                socket = ws
                val opened = System.currentTimeMillis()
                // Keep-alive; the server answers "pong" without waking up.
                val pinger = launch {
                    while (isActive) {
                        delay(30_000)
                        ws.send("ping")
                    }
                }
                try {
                    closed.await()
                } finally {
                    pinger.cancel()
                    ws.cancel()
                    socket = null
                }
                // A connection that held for a while earns a quick retry.
                backoff = if (System.currentTimeMillis() - opened > 60_000) 1_000L else (backoff * 2).coerceAtMost(60_000L)
                delay(backoff)
            }
        }
    }

    fun stop() {
        job?.cancel()
        job = null
        socket?.close(1000, null)
        socket = null
    }
}
