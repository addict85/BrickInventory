package ch.brickinventoryapp.share.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material.icons.outlined.Warning
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.autofill.ContentType
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentType
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.share.ui.viewmodel.RedeemUiState
import ch.brickinventoryapp.share.ui.viewmodel.ShareProblem
import ch.brickinventoryapp.ui.components.ErrorMessage
import ch.brickinventoryapp.ui.components.HintText
import ch.brickinventoryapp.ui.components.OverlayGuard
import ch.brickinventoryapp.ui.components.Subpage
import ch.brickinventoryapp.ui.theme.ReadingWidth
import ch.brickinventoryapp.ui.theme.Spacing

/**
 * The code step of a share link. The code is requested only on a tap: a link opened by mistake, or by a mail
 * scanner's preview, must not mail the invited person. A share that ended or a foreign certificate stops here.
 */
@Composable
public fun RedeemScreen(
    state: RedeemUiState,
    onRequestCode: () -> Unit,
    onConfirm: (String) -> Unit,
    onBack: () -> Unit,
    onTypePin: (String) -> Unit = {},
    onTrustHost: () -> Unit = {},
) {
    val snackbar = remember { SnackbarHostState() }
    var code by rememberSaveable { mutableStateOf("") }
    Subpage(stringResource(R.string.share_redeem_title), snackbar, onBack, width = ReadingWidth.form) {
        val stop = state.problem.takeIf { it is ShareProblem.Ended || it is ShareProblem.Certificate || it == ShareProblem.LinkLost }
        if (stop != null) {
            val text = problemText(stop, owner = "")
            Hint { HintText(text.symbol, text.title, text.text) }
            return@Subpage
        }
        when (state.hostTrusted) {
            null -> return@Subpage
            false -> {
                ForeignServer(state, onTrustHost, onBack)
                return@Subpage
            }
            true -> Unit
        }
        Hint {
            HintText(
                Icons.Outlined.Visibility,
                stringResource(R.string.share_redeem_heading),
                stringResource(R.string.share_redeem_text, state.host),
            )
            // The link alone picks the server: the address stands on its own line, before anything is sent there.
            Text(
                stringResource(R.string.share_redeem_server, state.host),
                style = MaterialTheme.typography.titleMedium,
                modifier = Modifier.testTag("share-host"),
            )
            if (state.local) {
                Text(
                    stringResource(R.string.share_redeem_local),
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.error,
                    modifier = Modifier.testTag("share-host-local"),
                )
            }
        }
        if (state.pinStart != null) {
            PinStep(state, onTypePin)
            return@Subpage
        }
        if (!state.codeSent) {
            Button(onClick = onRequestCode, enabled = !state.busy, modifier = Modifier.fillMaxWidth().testTag("share-send-code")) {
                Text(stringResource(R.string.share_send_code))
            }
        } else {
            // The code opens someone's collection: no foreign window may tap it in, as at the other code entries.
            OverlayGuard()
            Text(stringResource(R.string.share_code_sent), style = MaterialTheme.typography.bodyMedium)
            val wrong = state.problem == ShareProblem.WrongCode
            OutlinedTextField(
                value = code,
                // Digits only, as the number keyboard offers them: the server's codes have eight.
                onValueChange = { code = it.filter { c -> c.isDigit() }.take(CODE_MAX) },
                label = { Text(stringResource(R.string.share_code_label)) },
                isError = wrong,
                // At the field, where the screen reader is when the code is wrong.
                supportingText = if (wrong) ({ ErrorMessage(stringResource(R.string.share_wrong_code)) }) else null,
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number, imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { onConfirm(code) }),
                // The code arrives by mail; the hint lets autofill offer it instead of having it typed off.
                modifier = Modifier.fillMaxWidth().testTag("share-code").semantics { contentType = ContentType.SmsOtpCode },
            )
            Button(onClick = { onConfirm(code) }, enabled = !state.busy && code.isNotBlank(), modifier = Modifier.fillMaxWidth()) {
                Text(stringResource(R.string.share_confirm))
            }
            TextButton(onClick = onRequestCode, enabled = !state.busy) { Text(stringResource(R.string.share_resend)) }
        }
        state.problem?.takeIf { it != ShareProblem.WrongCode || !state.codeSent }?.let { problem ->
            val text = problemText(problem, owner = "")
            ErrorMessage(listOf(text.title, text.text).filter { it.isNotBlank() }.joinToString(" "), Modifier.testTag("share-problem"))
        }
    }
}

/**
 * Before anything is sent to a server the link alone chose: its name stands large, as a foreign server, so a page
 * from there cannot pass for the user's own collection; a local address is warned about. Nothing goes out on „no“.
 */
@Composable
private fun ForeignServer(state: RedeemUiState, onTrust: () -> Unit, onCancel: () -> Unit) {
    Hint {
        HintText(
            Icons.Outlined.Warning,
            stringResource(R.string.share_foreign_title),
            stringResource(R.string.share_foreign_text, state.host),
        )
        Text(
            state.host,
            style = MaterialTheme.typography.headlineSmall,
            modifier = Modifier.testTag("share-foreign-host"),
        )
        if (state.local) {
            Text(
                stringResource(R.string.share_redeem_local),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.error,
                modifier = Modifier.testTag("share-host-local"),
            )
        }
    }
    Button(onClick = onTrust, modifier = Modifier.fillMaxWidth().testTag("share-trust-host")) {
        Text(stringResource(R.string.share_foreign_trust))
    }
    TextButton(onClick = onCancel, modifier = Modifier.fillMaxWidth()) { Text(stringResource(R.string.share_foreign_cancel)) }
}

@Composable
private fun Hint(content: @Composable () -> Unit) = Column(
    Modifier.fillMaxWidth(),
    verticalArrangement = Arrangement.spacedBy(Spacing.medium),
    horizontalAlignment = Alignment.CenterHorizontally,
) { content() }

/** The server's codes have eight digits; a little room for a later longer form. */
private const val CODE_MAX = 16
