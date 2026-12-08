package zone.ave.todont.data

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.core.content.edit
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Device-only settings and the session. The session token is encrypted with
 * an AES key that lives in the Android Keystore and never leaves it, which is
 * what EncryptedSharedPreferences did before it was deprecated.
 */
class Prefs(context: Context) {
    private val sp = context.applicationContext.getSharedPreferences("todont", Context.MODE_PRIVATE)

    var serverUrl: String?
        get() = sp.getString("serverUrl", null)
        set(v) = sp.edit { putString("serverUrl", v) }

    var userId: String?
        get() = sp.getString("userId", null)
        set(v) = sp.edit { putString("userId", v) }

    var token: String?
        get() = sp.getString("token", null)?.let { runCatching { decrypt(it) }.getOrNull() }
        set(v) = sp.edit { if (v == null) remove("token") else putString("token", encrypt(v)) }

    val signedIn: Boolean get() = !serverUrl.isNullOrEmpty() && !userId.isNullOrEmpty() && sp.contains("token")

    /** The push endpoint last registered with the server, so it can be removed again. */
    var pushEndpoint: String?
        get() = sp.getString("pushEndpoint", null)
        set(v) = sp.edit { putString("pushEndpoint", v) }

    /** Set when the user chose local alarms even though a distributor is installed. */
    var preferLocalAlarms: Boolean
        get() = sp.getBoolean("preferLocalAlarms", false)
        set(v) = sp.edit { putBoolean("preferLocalAlarms", v) }

    /** Reminders up to this instant have been shown (local alarm mode). */
    var remindersShownUntil: Long
        get() = sp.getLong("remindersShownUntil", 0)
        set(v) = sp.edit { putLong("remindersShownUntil", v) }

    var lastTimezone: String?
        get() = sp.getString("lastTimezone", null)
        set(v) = sp.edit { putString("lastTimezone", v) }

    var askedNotifications: Boolean
        get() = sp.getBoolean("askedNotifications", false)
        set(v) = sp.edit { putBoolean("askedNotifications", v) }

    /** Sections folded on this phone. Kept here rather than on the section so it doesn't fold them for everyone. */
    var collapsedSections: Set<String>
        get() = sp.getStringSet("collapsedSections", null)?.toSet().orEmpty()
        set(v) = sp.edit { putStringSet("collapsedSections", v) }

    /** A token is stored but this install cannot read it (its Keystore key is gone, as after a copy to another phone). */
    val tokenUnreadable: Boolean
        get() = sp.contains("token") && token == null

    /**
     * Forget what belongs to the server session rather than to the account:
     * the push endpoint (the server dropped it with the session, so it has
     * to be registered again), how far local reminders were shown, and the
     * time zone last sent. Used when the server stops accepting the session.
     */
    fun clearSessionState() = sp.edit {
        remove("pushEndpoint"); remove("remindersShownUntil"); remove("lastTimezone")
    }

    fun clearSession() = sp.edit {
        remove("token"); remove("userId"); remove("pushEndpoint"); remove("remindersShownUntil"); remove("lastTimezone"); remove("collapsedSections")
    }

    private fun key(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getKey(KEY_ALIAS, null) as? SecretKey)?.let { return it }
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        gen.init(
            KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        return gen.generateKey()
    }

    private fun encrypt(plain: String): String {
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.ENCRYPT_MODE, key())
        val out = c.iv + c.doFinal(plain.toByteArray())
        return Base64.encodeToString(out, Base64.NO_WRAP)
    }

    private fun decrypt(text: String): String {
        val raw = Base64.decode(text, Base64.NO_WRAP)
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, raw, 0, 12))
        return String(c.doFinal(raw, 12, raw.size - 12))
    }

    private companion object {
        const val KEY_ALIAS = "todont.session"
    }
}
