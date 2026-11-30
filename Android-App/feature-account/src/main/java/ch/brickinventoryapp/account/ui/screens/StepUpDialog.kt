package ch.brickinventoryapp.account.ui.screens

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Fingerprint
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardType
import androidx.credentials.CredentialManager
import androidx.credentials.GetCredentialRequest
import androidx.credentials.GetPublicKeyCredentialOption
import androidx.credentials.PublicKeyCredential
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import androidx.credentials.exceptions.NoCredentialException
import ch.brickinventoryapp.account.ui.StepUpKind
import ch.brickinventoryapp.account.ui.StepUpPrompt
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.ui.PasskeyAnswer
import ch.brickinventoryapp.state.ui.PasskeyAsk
import ch.brickinventoryapp.ui.components.AddDialog
import ch.brickinventoryapp.ui.components.ErrorMessage
import ch.brickinventoryapp.ui.components.PasswordField
import ch.brickinventoryapp.ui.components.secondaryButtonColors
import ch.brickinventoryapp.ui.components.secondaryButtonRand
import ch.brickinventoryapp.ui.theme.Shapes

/**
 * The step-up proof before a takeover step (address, password, second factor, deleting the
 * account): exactly the field the account proves with. With the second factor a passkey works
 * too, as in the web app. The value lives only in remember — no Bundle, no log.
 */
@Composable
internal fun StepUpDialog(
    prompt: StepUpPrompt,
    onConfirm: (String) -> Unit,
    onCancel: () -> Unit,
    /** Null: no passkey on offer (tests, or a device without the Credential Manager). */
    onPasskey: ((PasskeyAsk) -> Unit)? = null,
) {
    var value by remember(prompt.kind) { mutableStateOf("") }
    val password = prompt.kind == StepUpKind.PASSWORD
    val ctx = LocalContext.current
    val passkey = onPasskey.takeIf { !password }
    AddDialog(
        title = stringResource(R.string.stepup_title),
        confirm = stringResource(R.string.stepup_confirm),
        onConfirm = { onConfirm(value) },
        onCancel = onCancel,
        confirmEnabled = value.isNotBlank() && !prompt.running,
    ) {
        Text(stringResource(when {
            password -> R.string.stepup_text_password
            passkey != null -> R.string.stepup_text_code_or_passkey
            else -> R.string.stepup_text_code
        }))
        if (password) {
            PasswordField(value, { value = it }, stringResource(R.string.account_password_current),
                Modifier.fillMaxWidth().testTag(STEP_UP_FIELD))
        } else {
            OutlinedTextField(
                value = value, onValueChange = { value = it.take(24) },
                label = { Text(stringResource(R.string.stepup_code)) },
                modifier = Modifier.fillMaxWidth().testTag(STEP_UP_FIELD),
                singleLine = true, shape = Shapes.field,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Ascii),
            )
            if (passkey != null) OutlinedButton(
                onClick = { passkey(CredentialManagerAsk(ctx)) },
                enabled = !prompt.running,
                colors = secondaryButtonColors(), border = secondaryButtonRand(!prompt.running),
                modifier = Modifier.fillMaxWidth().testTag(STEP_UP_PASSKEY),
            ) {
                Icon(Icons.Default.Fingerprint, null)
                Text(stringResource(R.string.stepup_passkey))
            }
        }
        prompt.error?.let { ErrorMessage(it) }
        if (prompt.running) LinearProgressIndicator(Modifier.fillMaxWidth())
    }
}

/**
 * The system's passkey picker. The options go through unchanged, so the server's
 * `userVerification: required` reaches the authenticator (fingerprint, face or device PIN).
 */
private class CredentialManagerAsk(context: Context) : PasskeyAsk {
    // The app's language choice puts a ContextWrapper around the Activity.
    private val activity: Context = generateSequence(context) { (it as? ContextWrapper)?.baseContext }
        .firstOrNull { it is Activity } ?: context

    override suspend fun ask(optionsJson: String): PasskeyAnswer = try {
        val response = CredentialManager.create(activity).getCredential(
            activity, GetCredentialRequest(listOf(GetPublicKeyCredentialOption(optionsJson))))
        (response.credential as? PublicKeyCredential)?.let { PasskeyAnswer.Response(it.authenticationResponseJson) }
            ?: PasskeyAnswer.Failure
    } catch (_: GetCredentialCancellationException) {
        PasskeyAnswer.Cancelled
    } catch (_: NoCredentialException) {
        PasskeyAnswer.NoPasskey
    } catch (_: GetCredentialException) {
        PasskeyAnswer.Failure
    }
}

internal const val STEP_UP_FIELD = "step-up-field"
internal const val STEP_UP_PASSKEY = "step-up-passkey"
