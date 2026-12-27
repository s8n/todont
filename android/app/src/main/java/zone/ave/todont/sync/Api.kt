package zone.ave.todont.sync

import zone.ave.todont.data.Attachment
import zone.ave.todont.data.J
import zone.ave.todont.data.JCompact
import zone.ave.todont.data.Prefs
import zone.ave.todont.data.SyncRequest
import zone.ave.todont.data.SyncResponse
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import okhttp3.Call
import okhttp3.Callback
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import java.io.File
import java.io.IOException
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

@Serializable
data class InstanceInfo(
    val name: String = "todont",
    val needsSetup: Boolean = false,
    val rpId: String? = null,
    val origins: List<String> = emptyList(),
    val attachments: Boolean = false,
)

@Serializable
data class ActivityEntry(
    val id: Long = 0,
    val at: Long = 0,
    val userId: String? = null,
    val projectId: String? = null,
    val taskId: String? = null,
    val kind: String = "",
    val title: String = "",
    val extra: JsonElement? = null,
    /** Set while the task is deleted, which is when it can be restored. */
    val taskDeletedAt: Long? = null,
)

@Serializable
data class PasskeyInfo(val id: String, val name: String = "", val createdAt: Long = 0, val lastUsedAt: Long? = null, val rpId: String? = null)

@Serializable
data class MeUser(val id: String = "", val name: String = "", val isAdmin: Boolean = false)

/** A sign-in on some device, an API token or an OAuth grant; `kind` tells which ("web", "app", "api", "oauth"). */
@Serializable
data class SessionInfo(
    val id: String = "",
    val kind: String = "",
    val name: String? = null,
    val createdAt: Long = 0,
    val lastUsedAt: Long? = null,
)

@Serializable
data class MeSession(val id: String = "", val kind: String = "")

@Serializable
data class MeInfo(
    val user: MeUser = MeUser(),
    val session: MeSession = MeSession(),
    val passkeys: List<PasskeyInfo> = emptyList(),
    val sessions: List<SessionInfo> = emptyList(),
    val recoveryCodesLeft: Int = 0,
)

private val JSON_TYPE = "application/json".toMediaType()

fun JsonObject.str(key: String): String? = (this[key] as? JsonPrimitive)?.takeIf { it !is JsonNull }?.content

/** Tidy what the user typed into an https base URL without a trailing slash; null if it cannot be one. */
fun normalizeServerUrl(input: String): String? {
    var s = input.trim().trimEnd('/')
    if (s.isEmpty()) return null
    if (!s.contains("://")) s = "https://$s"
    // Passkeys only exist on https origins, and Android refuses cleartext anyway.
    val u = runCatching { s.toHttpUrl() }.getOrNull() ?: return null
    if (u.scheme != "https") return null
    return "https://" + u.host + (if (u.port != 443) ":${u.port}" else "")
}

/** Every HTTP call the app makes. */
class Api(private val prefs: Prefs) : SyncApi {
    val client: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .build()

    private suspend fun Call.await(): Response = suspendCancellableCoroutine { cont ->
        cont.invokeOnCancellation { cancel() }
        enqueue(object : Callback {
            override fun onFailure(call: Call, e: IOException) { if (cont.isActive) cont.resumeWithException(e) }
            override fun onResponse(call: Call, response: Response) { cont.resume(response) { _, r, _ -> r.close() } }
        })
    }

    private fun base(override: String? = null): String =
        override ?: prefs.serverUrl ?: throw IOException("No server is set")

    private suspend fun call(
        method: String,
        path: String,
        body: RequestBody? = null,
        baseUrl: String? = null,
        auth: Boolean = true,
    ): String {
        val req = Request.Builder().url(base(baseUrl) + path).method(method, body)
        if (auth) prefs.token?.let { req.header("Authorization", "Bearer $it") }
        val res = try {
            client.newCall(req.build()).await()
        } catch (e: IllegalArgumentException) {
            throw IOException("The server address is not valid")
        }
        return res.use { r ->
            val text = withContext(Dispatchers.IO) { r.body.string() }
            if (!r.isSuccessful) {
                val o = runCatching { J.parseToJsonElement(text).jsonObject }.getOrNull()
                throw ApiError(r.code, o?.str("error") ?: "The server answered with an error (${r.code})", o?.str("code"))
            }
            text
        }
    }

    private fun json(o: JsonElement): RequestBody = o.toString().toRequestBody(JSON_TYPE)

    private suspend fun post(path: String, body: JsonElement, baseUrl: String? = null, auth: Boolean = true): JsonObject =
        parse(call("POST", path, json(body), baseUrl, auth))

    private fun parse(text: String): JsonObject = try {
        J.parseToJsonElement(text).jsonObject
    } catch (e: Exception) {
        // A captive portal or a wrong address answers with a web page.
        throw IOException("That does not look like a todont server")
    }

    suspend fun instance(baseUrl: String): InstanceInfo =
        J.decodeFromJsonElement(InstanceInfo.serializer(), parse(call("GET", "/api/instance", baseUrl = baseUrl, auth = false)))

    // ---- auth ---------------------------------------------------------------

    suspend fun loginOptions(baseUrl: String): JsonObject =
        post("/api/auth/login/options", buildJsonObject { put("related", true) }, baseUrl, auth = false)

    suspend fun loginVerify(baseUrl: String, challengeId: String, response: JsonElement, deviceName: String): JsonObject =
        post(
            "/api/auth/login/verify",
            buildJsonObject {
                put("challengeId", challengeId); put("response", response); put("kind", "app"); put("deviceName", deviceName)
            },
            baseUrl, auth = false,
        )

    /** `token` is a setup, invite or reset token; null while signed in adds a passkey to the own account. */
    suspend fun registerOptions(baseUrl: String, token: String?, name: String?): JsonObject =
        post(
            "/api/auth/register/options",
            buildJsonObject {
                if (token != null) put("token", token)
                if (!name.isNullOrBlank()) put("name", name.trim())
                put("related", true)
            },
            baseUrl, auth = token == null,
        )

    suspend fun registerVerify(baseUrl: String, challengeId: String, response: JsonElement, deviceName: String, signedIn: Boolean): JsonObject =
        post(
            "/api/auth/register/verify",
            buildJsonObject {
                put("challengeId", challengeId); put("response", response); put("passkeyName", deviceName)
                put("kind", "app"); put("deviceName", deviceName)
            },
            baseUrl, auth = signedIn,
        )

    suspend fun enrollCheck(baseUrl: String, token: String): JsonObject =
        post("/api/auth/enroll/check", buildJsonObject { put("token", token) }, baseUrl, auth = false)

    suspend fun recover(baseUrl: String, name: String, code: String): String =
        post("/api/auth/recover", buildJsonObject { put("name", name); put("code", code) }, baseUrl, auth = false).str("token")
            ?: throw ApiError(500, "The server sent no reset token")

    suspend fun logout() {
        runCatching { post("/api/auth/logout", JsonObject(emptyMap())) }
    }

    suspend fun me(): MeInfo = J.decodeFromJsonElement(MeInfo.serializer(), parse(call("GET", "/api/me")))

    suspend fun rename(name: String) {
        call("PATCH", "/api/me", json(buildJsonObject { put("name", name) }))
    }

    suspend fun renamePasskey(id: String, name: String) {
        call("PATCH", "/api/auth/passkeys/$id", json(buildJsonObject { put("name", name) }))
    }

    suspend fun deletePasskey(id: String) {
        call("DELETE", "/api/auth/passkeys/$id")
    }

    /** Sign another device out (or revoke a token or grant). */
    suspend fun revokeSession(id: String) {
        call("DELETE", "/api/auth/sessions/$id")
    }

    // ---- account picture ----------------------------------------------------

    /** Set the account picture. Returns the new `avatarAt`, which the next sync also brings. */
    suspend fun setAvatar(jpeg: ByteArray): Long =
        (parse(call("PUT", "/api/me/avatar", jpeg.toRequestBody("image/jpeg".toMediaType())))["avatarAt"] as? JsonPrimitive)?.content?.toLongOrNull() ?: 0

    suspend fun removeAvatar() {
        call("DELETE", "/api/me/avatar")
    }

    /** Someone's picture as the server stores it. It needs the session, so an image loader cannot fetch it by URL. */
    suspend fun avatar(userId: String, avatarAt: Long): ByteArray {
        val req = Request.Builder().url(base() + "/api/users/$userId/avatar?v=$avatarAt")
        prefs.token?.let { req.header("Authorization", "Bearer $it") }
        val res = client.newCall(req.build()).await()
        return res.use { r ->
            if (!r.isSuccessful) throw ApiError(r.code, "The picture could not be fetched")
            withContext(Dispatchers.IO) { r.body.bytes() }
        }
    }

    // ---- data ---------------------------------------------------------------

    override suspend fun sync(req: SyncRequest): SyncResponse {
        val text = call("POST", "/api/sync", JCompact.encodeToString(SyncRequest.serializer(), req).toRequestBody(JSON_TYPE))
        return try {
            J.decodeFromString(SyncResponse.serializer(), text)
        } catch (e: Exception) {
            throw IOException("The server's answer could not be read")
        }
    }

    suspend fun addMember(projectId: String, name: String) {
        post("/api/projects/$projectId/members", buildJsonObject { put("name", name) })
    }

    suspend fun removeMember(projectId: String, userId: String) {
        call("DELETE", "/api/projects/$projectId/members/$userId")
    }

    suspend fun activity(projectId: String?, before: Long? = null, taskId: String? = null): Pair<List<ActivityEntry>, Boolean> {
        val url = "/api/activity?limit=50" + (projectId?.let { "&projectId=$it" } ?: "") + (taskId?.let { "&taskId=$it" } ?: "") + (before?.let { "&before=$it" } ?: "")
        val o = parse(call("GET", url))
        val list = (o["activity"] as? JsonArray ?: JsonArray(emptyList())).map { J.decodeFromJsonElement(ActivityEntry.serializer(), it) }
        return list to ((o["more"] as? JsonPrimitive)?.content == "true")
    }

    suspend fun upload(name: String, mime: String, bytes: ByteArray): Attachment {
        val url = (base() + "/api/files").toHttpUrl().newBuilder().addQueryParameter("name", name).build()
        val req = Request.Builder().url(url).post(bytes.toRequestBody(mime.toMediaType()))
        prefs.token?.let { req.header("Authorization", "Bearer $it") }
        val res = client.newCall(req.build()).await()
        return res.use { r ->
            val text = withContext(Dispatchers.IO) { r.body.string() }
            if (!r.isSuccessful) throw ApiError(r.code, runCatching { J.parseToJsonElement(text).jsonObject.str("error") }.getOrNull() ?: "Upload failed")
            J.decodeFromString(Attachment.serializer(), text)
        }
    }

    /** Fetch an attachment into `target`. The download needs the session, so a browser cannot do it. */
    suspend fun download(key: String, target: File) {
        val url = (base() + "/api/files/").toHttpUrl().newBuilder().addPathSegments(key).build()
        val req = Request.Builder().url(url)
        prefs.token?.let { req.header("Authorization", "Bearer $it") }
        val res = client.newCall(req.build()).await()
        res.use { r ->
            if (!r.isSuccessful) throw ApiError(r.code, "The file could not be fetched")
            withContext(Dispatchers.IO) { target.outputStream().use { out -> r.body.byteStream().copyTo(out) } }
        }
    }

    // ---- push ---------------------------------------------------------------

    suspend fun pushKey(): String? = parse(call("GET", "/api/push/key")).str("publicKey")

    suspend fun registerPush(endpoint: String, p256dh: String, auth: String) {
        post(
            "/api/push",
            buildJsonObject { put("kind", "unifiedpush"); put("endpoint", endpoint); put("p256dh", p256dh); put("auth", auth) },
        )
    }

    suspend fun unregisterPush(endpoint: String) {
        call("DELETE", "/api/push", json(buildJsonObject { put("endpoint", endpoint) }))
    }

    suspend fun testPush(): Int = (parse(call("POST", "/api/push/test", json(JsonObject(emptyMap()))))["sent"] as? JsonPrimitive)?.content?.toIntOrNull() ?: 0
}
