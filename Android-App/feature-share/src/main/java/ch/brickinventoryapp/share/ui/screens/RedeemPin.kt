package ch.brickinventoryapp.share.ui.screens

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import ch.brickinventoryapp.model.trust.Transcript
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.share.ui.viewmodel.RedeemUiState
import ch.brickinventoryapp.ui.components.ExplainText
import ch.brickinventoryapp.ui.components.OverlayGuard

/**
 * The link names the root of the server's own authority. Anyone can make such a link, so the root counts only once
 * its check code, from the owner or the browser, is typed in; the start shown is for orientation only.
 */
@Composable
internal fun PinStep(state: RedeemUiState, onTypePin: (String) -> Unit) {
    OverlayGuard()
    var input by rememberSaveable { mutableStateOf("") }
    ExplainText(
        stringResource(R.string.share_pin_type, state.host),
        stringResource(R.string.share_pin_type_more),
        color = MaterialTheme.colorScheme.onSurface,
        theme = stringResource(R.string.cert_input_label),
    )
    Text(
        stringResource(R.string.cert_starts_with) + " " + state.pinStart.orEmpty(),
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
    val wrong = when (state.pinCheck) {
        Transcript.TOO_SHORT -> stringResource(R.string.cert_input_too_short, input.count { it.isLetterOrDigit() }, Transcript.NEEDED)
        Transcript.DOES_NOT_MATCH -> stringResource(R.string.cert_input_wrong)
        else -> null
    }
    OutlinedTextField(
        value = input,
        onValueChange = { input = it },
        label = { Text(stringResource(R.string.cert_input_label)) },
        isError = wrong != null,
        supportingText = wrong?.let { { Text(it) } },
        singleLine = true,
        keyboardOptions = KeyboardOptions(
            capitalization = KeyboardCapitalization.Characters,
            autoCorrectEnabled = false,
            keyboardType = KeyboardType.Ascii,
            imeAction = ImeAction.Done,
        ),
        keyboardActions = KeyboardActions(onDone = { onTypePin(input) }),
        modifier = Modifier.fillMaxWidth().testTag("share-pin"),
    )
    Button(onClick = { onTypePin(input) }, enabled = input.isNotBlank(), modifier = Modifier.fillMaxWidth()) {
        Text(stringResource(R.string.share_pin_check))
    }
}
