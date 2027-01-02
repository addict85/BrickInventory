package ch.brickinventoryapp.login.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Cloud
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.login.ui.SetupCheck
import ch.brickinventoryapp.model.address.AddressError
import ch.brickinventoryapp.model.address.AddressRules
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.ErrorMessage
import ch.brickinventoryapp.ui.components.RequiredField
import ch.brickinventoryapp.ui.components.announce
import ch.brickinventoryapp.ui.components.checked
import ch.brickinventoryapp.ui.components.secondaryButtonBorder
import ch.brickinventoryapp.ui.components.secondaryButtonColors
import ch.brickinventoryapp.ui.components.withFont
import ch.brickinventoryapp.ui.sentence
import ch.brickinventoryapp.ui.theme.AppCard
import ch.brickinventoryapp.ui.theme.Shapes
import ch.brickinventoryapp.ui.theme.Spacing

/** The address field's value, its rule finding, its check, and what „Weiter“ found. */
internal class AddressInput(
    val url: String,
    val error: AddressError?,
    val field: RequiredField,
    /** A stored address is not being typed: its error shows without leaving the field first. */
    val atOnce: Boolean,
    val check: SetupCheck,
    val focus: FocusRequester,
) {
    /** No usable address yet: scanning the QR code is the main action. */
    val scanFirst: Boolean get() = url.isBlank() || error != null

    /** The server is being asked: another address in the field would not be the one that gets saved. */
    val running: Boolean get() = check == SetupCheck.Running
}

/**
 * The address by hand. The shared card (AppCard) instead of one of its own: a surface with
 * elevation like every card in the app, inner spacing from the scale.
 */
@Composable
internal fun AddressCard(
    input: AddressInput,
    /** False beside the brand: there „Weiter“ stays pinned at the bottom of the column (TwoPartLayout). */
    buttonInCard: Boolean,
    onUrl: (String) -> Unit,
    save: () -> Unit,
    onCancelCheck: () -> Unit,
    result: @Composable () -> Unit
) {
    val shown = input.error.takeIf { input.field.showsError || input.atOnce }
    val missing = input.url.isBlank() && input.field.showsError
    AppCard {
        Column(Modifier.padding(Spacing.large)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Default.Cloud, null, tint = MaterialTheme.colorScheme.primary)
                Spacer(Modifier.width(Spacing.small))
                Text(stringResource(R.string.setup_server_url), fontWeight = FontWeight.SemiBold)
            }
            Spacer(Modifier.height(Spacing.medium))
            OutlinedTextField(
                shape = Shapes.field,
                value = input.url,
                onValueChange = onUrl,
                label = { Text(stringResource(R.string.setup_url_label)) },
                placeholder = { Text(stringResource(R.string.setup_url_placeholder)) },
                modifier = Modifier.fillMaxWidth().focusRequester(input.focus).checked(input.field),
                enabled = !input.running,
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { save() }),
                supportingText = { AddressHint(shown, missing) },
                isError = shown != null || missing,
            )
            if (buttonInCard) {
                Spacer(Modifier.height(Spacing.large))
                ContinueButton(input, save, onCancelCheck)
            }
            result()
        }
    }
}

/**
 * „Weiter“. Filled once an address stands there; before, the QR code is the recommended way and the one filled
 * button (ScanChoice). Then outlined, not tonal: that sat almost invisible on the card (1.02:1). It stays tappable
 * without a valid address and then says at the field what is wrong; only a running check locks it, and brings the way
 * out with it: an unreachable server answers only after the time limit.
 */
@Composable
internal fun ContinueButton(input: AddressInput, save: () -> Unit, onCancelCheck: () -> Unit) {
    val running = input.running
    Column {
        ChoiceButton(filled = !input.scanFirst, save, Modifier.fillMaxWidth().heightIn(min = 48.dp), enabled = !running) {
            if (running) {
                CircularProgressIndicator(Modifier.size(withFont(18.dp)), strokeWidth = 2.dp)
                Spacer(Modifier.width(Spacing.small))
                Text(stringResource(R.string.setup_checking), fontWeight = FontWeight.Bold)
            } else {
                Text(stringResource(R.string.setup_continue), fontWeight = FontWeight.Bold)
            }
        }
        if (running) {
            TextButton(onCancelCheck, Modifier.fillMaxWidth()) { Text(stringResource(R.string.common_cancel)) }
        }
    }
}

/** One of the two ways on this page. Only the recommended one is filled; the other keeps a border that stands out. */
@Composable
internal fun ChoiceButton(
    filled: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    content: @Composable RowScope.() -> Unit,
) = if (filled) {
    Button(onClick, modifier, enabled, content = content)
} else {
    OutlinedButton(onClick, modifier, enabled, colors = secondaryButtonColors(), border = secondaryButtonBorder(enabled), content = content)
}

/**
 * What the question found, with the way on: change the address, or save it anyway where the
 * address may well be right (no network, another error of the server).
 */
@Composable
internal fun CheckResult(check: SetupCheck, onChange: () -> Unit, onAnyway: () -> Unit) {
    val text = when (check) {
        SetupCheck.NotFound -> stringResource(R.string.setup_address_not_found)
        SetupCheck.NotBrickInventory -> stringResource(R.string.setup_not_brickinventory)
        is SetupCheck.Failed -> check.message.sentence()
        SetupCheck.Idle, SetupCheck.Running, SetupCheck.Saved -> return
    }
    Spacer(Modifier.height(Spacing.medium))
    ErrorMessage(text, style = MaterialTheme.typography.bodyMedium)
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Spacing.small, Alignment.End)) {
        TextButton(onClick = onChange) { Text(stringResource(R.string.setup_change_address)) }
        if (check != SetupCheck.NotBrickInventory) {
            OutlinedButton(onClick = onAnyway) {
                Text(stringResource(R.string.setup_save_anyway))
            }
        }
    }
}

/**
 * The address rules, and one more for the field: „https:“ on the way to an address would count as a host of that
 * name and be asked.
 */
internal fun AddressRules.setupError(url: String, development: Boolean): AddressError? {
    val bareScheme = url.trim().trimEnd('/', ':').lowercase().let { it == "http" || it == "https" }
    return if (bareScheme) AddressError.UNREADABLE else addressError(url, development)
}

/** The sentence for the address field: what is wrong with it, or how it should look. */
internal fun addressHint(error: AddressError?, missing: Boolean): Int = when (error) {
    AddressError.PLAINTEXT -> R.string.setup_plaintext_declined
    AddressError.UNREADABLE -> R.string.setup_url_unreadable
    AddressError.USER_INPUT -> R.string.setup_url_user_input
    AddressError.EXTRA -> R.string.setup_url_extra
    null -> if (missing) R.string.setup_url_missing else R.string.setup_url_supporting
}

/** The line below the address field; an error is announced, it appears while the focus is elsewhere. */
@Composable
private fun AddressHint(error: AddressError?, missing: Boolean) {
    val text = stringResource(addressHint(error, missing))
    if (error != null || missing) {
        Text(text, color = MaterialTheme.colorScheme.error, modifier = Modifier.announce())
    } else {
        Text(text)
    }
}
