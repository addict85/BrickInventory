package ch.brickinventoryapp.account.ui.screens

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import androidx.credentials.CreatePublicKeyCredentialRequest
import androidx.credentials.CreatePublicKeyCredentialResponse
import androidx.credentials.CredentialManager
import androidx.credentials.exceptions.CreateCredentialCancellationException
import androidx.credentials.exceptions.CreateCredentialException
import ch.brickinventoryapp.account.ui.viewmodel.PasskeyCreate
import ch.brickinventoryapp.uistate.PasskeyAnswer
import ch.brickinventoryapp.uistate.passkeyReason

/**
 * The system's sheet for a new passkey. The server's creation options go through unchanged, so
 * `userVerification: required` and `residentKey: required` reach the authenticator; Android checks
 * the server's assetlinks.json before it lets the app create one for that domain.
 */
internal class CredentialManagerCreate(context: Context) : PasskeyCreate {
    // The app's language choice puts a ContextWrapper around the Activity.
    private val activity: Context = generateSequence(context) { (it as? ContextWrapper)?.baseContext }
        .firstOrNull { it is Activity } ?: context

    override suspend fun create(optionsJson: String): PasskeyAnswer = try {
        val response = CredentialManager.create(activity).createCredential(activity, CreatePublicKeyCredentialRequest(optionsJson))
        (response as? CreatePublicKeyCredentialResponse)?.let { PasskeyAnswer.Response(it.registrationResponseJson) }
            ?: PasskeyAnswer.Failure(response.type)
    } catch (_: CreateCredentialCancellationException) {
        PasskeyAnswer.Cancelled
    } catch (e: CreateCredentialException) {
        PasskeyAnswer.Failure(passkeyReason(e.type, e.errorMessage))
    }
}
