package ch.brickinventoryapp.uishell.auth

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.ProvidableCompositionLocal
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import ch.brickinventoryapp.auth.AppPinMode
import ch.brickinventoryapp.model.util.PinOutcome
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.ErrorMessage
import ch.brickinventoryapp.ui.components.OverlayGuard
import ch.brickinventoryapp.ui.components.PrivacyShield
import ch.brickinventoryapp.ui.components.ToggleRow
import ch.brickinventoryapp.ui.theme.Shapes
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.theme.windowSurface
import kotlinx.coroutines.launch
import java.io.IOException

/** The app PIN; without a provider (tests, previews) settings leaves it out. */
public val LocalAppPin: ProvidableCompositionLocal<AppPinMode?> = staticCompositionLocalOf<AppPinMode?> { null }

private const val PIN_MAX = 12

/** What a [PinOutcome] tells the user; null for success. */
@Composable
internal fun pinMessage(outcome: PinOutcome?): String? = when (outcome) {
    null, PinOutcome.Ok -> null
    is PinOutcome.Wrong -> pluralStringResource(R.plurals.app_pin_wrong, outcome.remaining, outcome.remaining)
    is PinOutcome.Wait -> pluralStringResource(R.plurals.app_pin_wait, outcome.seconds.toInt(), outcome.seconds.toInt())
    PinOutcome.Exhausted -> stringResource(R.string.app_pin_exhausted)
    PinOutcome.Invalid -> stringResource(R.string.app_pin_invalid)
}

/** Digits only, never in the Bundle: remember, not rememberSaveable. */
@Composable
private fun PinField(value: String, onValue: (String) -> Unit, label: String, modifier: Modifier = Modifier) {
    OutlinedTextField(
        value = value,
        onValueChange = { typed -> onValue(typed.filter(Char::isDigit).take(PIN_MAX)) },
        label = { Text(label) },
        singleLine = true,
        shape = Shapes.field,
        visualTransformation = PasswordVisualTransformation(),
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword),
        modifier = modifier.fillMaxWidth(),
    )
}

/** Covers the app while the PIN is not entered; nothing of the app shows through and no overlay taps. */
@Composable
public fun AppPinLockScreen(mode: AppPinMode) {
    OverlayGuard()
    PrivacyShield(coverage = false)
    val scope = rememberCoroutineScope()
    var pin by remember { mutableStateOf("") }
    var outcome by remember { mutableStateOf<PinOutcome?>(null) }
    var busy by remember { mutableStateOf(false) }
    Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
        Box(Modifier.fillMaxSize().padding(Spacing.veryLarge), Alignment.Center) {
            Column(
                Modifier.widthIn(max = 360.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(Spacing.medium),
            ) {
                Text(
                    stringResource(R.string.app_pin_locked),
                    style = MaterialTheme.typography.titleMedium,
                    modifier = Modifier.semantics { heading() },
                )
                PinField(pin, { pin = it }, stringResource(R.string.app_pin_title))
                pinMessage(outcome)?.let { ErrorMessage(it) }
                Button(
                    onClick = {
                        busy = true
                        scope.launch {
                            outcome = mode.unlock(pin)
                            pin = ""
                            busy = false
                        }
                    },
                    enabled = pin.isNotEmpty() && !busy,
                    modifier = Modifier.fillMaxWidth(),
                ) { Text(stringResource(R.string.app_pin_unlock)) }
            }
        }
    }
}

/** The switch in settings' security part; turning it on and off each asks in a dialog. */
@Composable
public fun AppPinChoice(mode: AppPinMode) {
    val on by mode.enabled.collectAsStateWithLifecycle()
    var asking by remember { mutableStateOf(false) }
    ToggleRow(
        text = stringResource(R.string.app_pin_title),
        on = on,
        toggleOn = { asking = true },
        hint = stringResource(R.string.app_pin_hint),
    )
    if (asking) AppPinDialog(mode, turningOn = !on) { asking = false }
}

@Composable
private fun AppPinDialog(mode: AppPinMode, turningOn: Boolean, onClose: () -> Unit) {
    val scope = rememberCoroutineScope()
    var first by remember { mutableStateOf("") }
    var second by remember { mutableStateOf("") }
    var outcome by remember { mutableStateOf<PinOutcome?>(null) }
    var failed by remember { mutableStateOf(false) }
    val title = stringResource(if (turningOn) R.string.app_pin_set else R.string.app_pin_remove)
    AlertDialog(
        containerColor = windowSurface(),
        onDismissRequest = onClose,
        title = { Text(title, Modifier.semantics { heading() }) },
        text = {
            OverlayGuard()
            PrivacyShield(coverage = false)
            Column(verticalArrangement = Arrangement.spacedBy(Spacing.small)) {
                if (turningOn) {
                    Text(stringResource(R.string.app_pin_hint), style = MaterialTheme.typography.bodySmall)
                    PinField(first, { first = it }, stringResource(R.string.app_pin_new))
                    PinField(second, { second = it }, stringResource(R.string.app_pin_repeat))
                } else {
                    PinField(first, { first = it }, stringResource(R.string.app_pin_current))
                }
                pinMessage(outcome)?.let { ErrorMessage(it) }
                if (failed) ErrorMessage(stringResource(R.string.app_pin_failed))
            }
        },
        confirmButton = {
            TextButton(
                onClick = {
                    scope.launch {
                        failed = false
                        val result = try {
                            if (turningOn) mode.turnOn(first, second) else mode.turnOff(first)
                        } catch (_: IOException) {
                            failed = true
                            null
                        }
                        first = ""
                        second = ""
                        outcome = result
                        if (result == PinOutcome.Ok || result == PinOutcome.Exhausted) onClose()
                    }
                },
                enabled = first.isNotEmpty(),
            ) { Text(title) }
        },
        dismissButton = { TextButton(onClick = onClose) { Text(stringResource(R.string.common_cancel)) } },
    )
}
