package ch.brickinventoryapp.account.ui.screens

import android.os.Build
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Key
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.account.ui.PasskeysUiState
import ch.brickinventoryapp.account.ui.viewmodel.PasskeysActions
import ch.brickinventoryapp.model.domain.PasskeyView
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.ErrorMessage
import ch.brickinventoryapp.ui.components.LocalPasskeysOnDevice
import ch.brickinventoryapp.ui.components.Prompt
import ch.brickinventoryapp.ui.components.SettingsCard
import ch.brickinventoryapp.ui.components.WithTooltip
import ch.brickinventoryapp.ui.components.secondaryButtonBorder
import ch.brickinventoryapp.ui.components.secondaryButtonColors
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.util.fmtDay
import ch.brickinventoryapp.uistate.Load
import ch.brickinventoryapp.uistate.loading

/**
 * The account's passkeys: see, add on this device and remove them. Adding needs a domain on the server
 * (`available`); without one the card says so instead of offering a button that can only fail.
 */
@Composable
internal fun PasskeysCard(state: PasskeysUiState, actions: PasskeysActions) {
    SettingsCard(title = stringResource(R.string.passkeys_title), icon = Icons.Default.Key) {
        Text(
            stringResource(R.string.passkeys_hint),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(bottom = Spacing.medium)
        )
        when {
            state.fetch.loading && state.passkeys.isEmpty() -> CircularProgressIndicator(Modifier.size(22.dp))
            state.fetch is Load.Failure -> ErrorMessage(state.fetch.message, style = MaterialTheme.typography.bodySmall)
            state.passkeys.isEmpty() -> Text(
                stringResource(R.string.passkeys_none),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
            else -> Column(verticalArrangement = Arrangement.spacedBy(Spacing.small)) {
                for (p in state.passkeys) PasskeyRow(p) { actions.removePasskeyQuestion(p.id) }
            }
        }
        val onDevice = LocalPasskeysOnDevice.current
        if (state.available == true && onDevice) {
            val ctx = LocalContext.current
            val create = remember(ctx) { CredentialManagerCreate(ctx) }
            OutlinedButton(
                onClick = { actions.addPasskey(create, Build.MODEL) },
                colors = secondaryButtonColors(),
                border = secondaryButtonBorder(),
                modifier = Modifier.padding(top = Spacing.medium).testTag(PASSKEY_ADD),
            ) {
                Icon(Icons.Default.Add, null)
                Text(stringResource(R.string.passkeys_add))
            }
        }
        // Without a domain the server takes no passkey from the web app either.
        Text(
            stringResource(
                when {
                    state.available == false -> R.string.passkeys_without_domain
                    !onDevice -> R.string.passkeys_device_needs_android14
                    else -> R.string.passkeys_add_in_web
                }
            ),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(top = Spacing.medium)
        )
    }
    state.removing?.let { p ->
        Prompt(
            title = stringResource(R.string.passkeys_remove_title),
            text = stringResource(R.string.passkeys_remove_text, p.name ?: "—"),
            confirm = stringResource(R.string.passkeys_remove_confirm),
            onConfirm = actions::removePasskeyConfirm,
            onCancel = actions::cancelPasskeyRemoval,
            symbol = Icons.Default.Delete,
        )
    }
}

@Composable
private fun PasskeyRow(p: PasskeyView, onRemove: () -> Unit) {
    val name = p.name ?: "—"
    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.weight(1f)) {
            Text(name, fontWeight = FontWeight.SemiBold)
            val created = fmtDay(p.created) ?: "—"
            val lastUsed = fmtDay(p.lastUsed)
            Text(
                if (lastUsed != null) {
                    stringResource(R.string.passkeys_row_hint, created, lastUsed)
                } else {
                    stringResource(R.string.passkeys_row_hint_unused, created)
                },
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
        val label = stringResource(R.string.passkeys_remove_for, name)
        WithTooltip(label) {
            IconButton(onClick = onRemove) {
                Icon(Icons.Default.Delete, label, tint = MaterialTheme.colorScheme.error)
            }
        }
    }
}

internal const val PASSKEY_ADD = "passkey-add"
