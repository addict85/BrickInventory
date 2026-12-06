package ch.brickinventoryapp.collection.ui.screens

import androidx.compose.runtime.Composable
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.res.stringResource
import ch.brickinventoryapp.resources.R

/**
 * What the badge under the scan frame says, as data: the sentence is formed when drawn, so a
 * language switch or a restored screen shows it in the current language, and logic compares
 * states instead of translated text.
 */
internal sealed interface ScanStatus {
    data object Ready : ScanStatus
    data object Aim : ScanStatus
    data object Confirming : ScanStatus
    data object Failed : ScanStatus
    data class Detected(val value: String) : ScanStatus

    companion object {
        private const val DETECTED = "detected:"

        val Saver: Saver<ScanStatus, String> = Saver(
            save = {
                when (it) {
                    Ready -> "ready"
                    Aim -> "aim"
                    Confirming -> "confirming"
                    Failed -> "failed"
                    is Detected -> DETECTED + it.value
                }
            },
            restore = {
                when {
                    it.startsWith(DETECTED) -> Detected(it.removePrefix(DETECTED))
                    it == "aim" -> Aim
                    it == "confirming" -> Confirming
                    it == "failed" -> Failed
                    else -> Ready
                }
            },
        )
    }
}

/** The scanner's status, kept across recreation. */
@Composable
internal fun rememberScanStatus(): MutableState<ScanStatus> =
    rememberSaveable(stateSaver = ScanStatus.Saver) { mutableStateOf(ScanStatus.Ready) }

@Composable
internal fun ScanStatus.text(): String = when (this) {
    ScanStatus.Ready -> stringResource(R.string.scanner_hint_default)
    ScanStatus.Aim -> stringResource(R.string.scanner_hint_aim)
    ScanStatus.Confirming -> stringResource(R.string.scanner_hint_confirming)
    ScanStatus.Failed -> stringResource(R.string.scanner_hint_error)
    is ScanStatus.Detected -> stringResource(R.string.scanner_hint_detected, value)
}
