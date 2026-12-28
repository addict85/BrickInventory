package ch.brickinventoryapp.login.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.material3.Button
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import ch.brickinventoryapp.model.trust.CompareCode
import ch.brickinventoryapp.model.trust.Transcript
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.ErrorMessage
import ch.brickinventoryapp.ui.components.FingerprintField
import ch.brickinventoryapp.ui.theme.Spacing

// The confirmation of a scanned code's foreign key, apart from the dialog (SetupQr.kt) that asks for it.

/** How the user confirms a code's foreign key: the short comparison, or the 32 characters typed off instead. */
@Stable
internal class KeyConfirmation {
    var input by mutableStateOf("")
    var finding by mutableStateOf<Transcript?>(null)
    var compared by mutableStateOf<Boolean?>(null)
    var typeInstead by mutableStateOf(false)

    /** True if nothing is needed or the input matches; otherwise the finding names what is wrong. */
    fun confirmed(type: Boolean, fp: String?): Boolean {
        val check = if (type) fp?.let { Transcript.of(input, it) } ?: Transcript.DOES_NOT_MATCH else Transcript.MATCHES
        if (check != Transcript.MATCHES) finding = check
        return check == Transcript.MATCHES
    }
}

/** The short comparison first; the field for the 32 characters only after „type instead“. */
@Composable
internal fun QrKeyConfirmation(fp: String, changed: Boolean, key: KeyConfirmation) {
    if (!key.typeInstead) {
        QrCompare(fp, key.compared, onTypeInstead = { key.typeInstead = true }) { same ->
            key.compared = same
            // A full fingerprint counts as a transcript (Transcript.of): the yes stands for having compared.
            key.input = if (same) fp else ""
        }
    } else {
        QrFingerprintInput(key.input, key.finding, changed) {
            key.input = it
            key.finding = null
        }
    }
}

/**
 * The short comparison: the app shows a fresh nonce for the web app and the code both sides derive
 * from it ([CompareCode]). A no ends the dialog's way; a planted code must not be adopted after all.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun QrCompare(fp: String, compared: Boolean?, onTypeInstead: () -> Unit, onAnswer: (Boolean) -> Unit) {
    val nonce = remember(fp) { CompareCode.nonce() }
    val code = remember(fp, nonce) { CompareCode.readable(CompareCode.of(fp, nonce)) }
    val big = MaterialTheme.typography.headlineSmall
    Text(stringResource(R.string.setup_qr_compare_nonce))
    Text(CompareCode.readable(nonce), fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold, style = big)
    Text(stringResource(R.string.setup_qr_compare_code))
    Text(code, fontFamily = FontFamily.Monospace, fontWeight = FontWeight.Bold, style = big)
    when (compared) {
        true -> Text(stringResource(R.string.setup_qr_compare_done), fontWeight = FontWeight.Bold)
        false -> ErrorMessage(stringResource(R.string.setup_qr_compare_refused), style = LocalTextStyle.current)
        null -> FlowRow(horizontalArrangement = Arrangement.spacedBy(Spacing.small)) {
            OutlinedButton(onClick = { onAnswer(false) }) { Text(stringResource(R.string.setup_qr_compare_no)) }
            Button(onClick = { onAnswer(true) }) { Text(stringResource(R.string.setup_qr_compare_yes)) }
        }
    }
    if (compared == null) {
        TextButton(onClick = onTypeInstead) { Text(stringResource(R.string.setup_qr_type_instead)) }
    }
}

/** The field for typing off the fingerprint, with what was wrong about the last attempt. */
@Composable
private fun QrFingerprintInput(input: String, finding: Transcript?, changed: Boolean, onInput: (String) -> Unit) {
    FingerprintField(
        input = input,
        onInput = onInput,
        needed = Transcript.NEEDED,
        help = stringResource(if (changed) R.string.cert_changed_input else R.string.cert_unknown_input),
        error = { counted ->
            when (finding) {
                null, Transcript.MATCHES -> null
                Transcript.EMPTY, Transcript.TOO_SHORT ->
                    stringResource(R.string.cert_input_too_short, counted, Transcript.NEEDED)
                Transcript.DOES_NOT_MATCH -> stringResource(R.string.cert_input_wrong)
            }
        },
    )
}
