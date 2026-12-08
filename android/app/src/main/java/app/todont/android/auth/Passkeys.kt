package app.todont.android.auth

import android.app.Activity
import androidx.credentials.CreatePublicKeyCredentialRequest
import androidx.credentials.CreatePublicKeyCredentialResponse
import androidx.credentials.CredentialManager
import androidx.credentials.GetCredentialRequest
import androidx.credentials.GetPublicKeyCredentialOption
import androidx.credentials.PublicKeyCredential
import androidx.credentials.exceptions.CreateCredentialCancellationException
import androidx.credentials.exceptions.CreateCredentialException
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import androidx.credentials.exceptions.NoCredentialException
import app.todont.android.data.J
import kotlinx.serialization.json.JsonElement

class PasskeyError(message: String) : Exception(message)

/**
 * WebAuthn ceremonies through the Credential Manager. The option objects the
 * server sends are already the JSON the API wants, and what comes back is the
 * JSON the server's verify calls want.
 */
class Passkeys(private val activity: Activity) {
    private val manager = CredentialManager.create(activity)

    /** Create a passkey. Returns the RegistrationResponseJSON, or null if the user backed out. */
    suspend fun create(optionsJson: String): JsonElement? =
        try {
            val res = manager.createCredential(activity, CreatePublicKeyCredentialRequest(optionsJson))
            J.parseToJsonElement((res as CreatePublicKeyCredentialResponse).registrationResponseJson)
        } catch (e: CreateCredentialCancellationException) {
            null
        } catch (e: CreateCredentialException) {
            throw PasskeyError(explain(e.message))
        }

    /** Sign in with a passkey. Returns the AuthenticationResponseJSON, or null if the user backed out. */
    suspend fun get(optionsJson: String): JsonElement? =
        try {
            val res = manager.getCredential(activity, GetCredentialRequest(listOf(GetPublicKeyCredentialOption(optionsJson))))
            val cred = res.credential as? PublicKeyCredential ?: throw PasskeyError("That was not a passkey")
            J.parseToJsonElement(cred.authenticationResponseJson)
        } catch (e: GetCredentialCancellationException) {
            null
        } catch (e: NoCredentialException) {
            throw PasskeyError("There is no passkey for this server on this phone. Use an invite link or a recovery code to add one.")
        } catch (e: GetCredentialException) {
            throw PasskeyError(explain(e.message))
        }

    private fun explain(message: String?): String {
        val m = message ?: "The passkey request failed"
        // What Android says when the server's assetlinks.json does not list this build's signing certificate.
        return if (m.contains("cannot be validated", ignoreCase = true) || m.contains("RP ID", ignoreCase = true)) {
            "This build of the app is not linked to the server. Its signing certificate has to be set as ANDROID_CERT_SHA256 on the server. ($m)"
        } else m
    }
}
