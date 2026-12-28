package ch.brickinventoryapp.account.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Logout
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.account.ui.DevicesUiState
import ch.brickinventoryapp.dataapi.session.BindingState
import ch.brickinventoryapp.model.domain.DeviceView
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.session.refusedText
import ch.brickinventoryapp.ui.components.ErrorMessage
import ch.brickinventoryapp.ui.components.Prompt
import ch.brickinventoryapp.ui.components.SettingsCard
import ch.brickinventoryapp.ui.components.WithTooltip
import ch.brickinventoryapp.ui.components.secondaryButtonBorder
import ch.brickinventoryapp.ui.components.secondaryButtonColors
import ch.brickinventoryapp.ui.theme.Shapes
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.title
import ch.brickinventoryapp.ui.util.fmtDay
import ch.brickinventoryapp.uistate.Load
import ch.brickinventoryapp.uistate.loading
import ch.brickinventoryapp.uistate.running

/**
 * Signed-in devices: see and lock out the issued access tokens.
 * One's own access has no button: whoever revokes it signs themself out, and that's what
 * Sign out is for.
 */
@Composable
internal fun DevicesCard(
    uiState: DevicesUiState,
    onReload: () -> Unit,
    onQuestion: (tokenId: String?) -> Unit,
    onConfirm: () -> Unit,
    onCancel: () -> Unit,
    onRelogin: () -> Unit,
) {
    SettingsCard(title = stringResource(R.string.tokens_title), icon = Icons.Default.Devices) {
        Text(
            stringResource(R.string.tokens_hint),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(bottom = Spacing.medium)
        )
        BindingNotice(uiState.binding, onRelogin)

        when {
            uiState.fetch.loading && uiState.devices.isEmpty() ->
                CircularProgressIndicator(Modifier.size(22.dp))
            uiState.fetch is Load.Failure ->
                ErrorMessage(uiState.fetch.message, style = MaterialTheme.typography.bodySmall)
            uiState.devices.isEmpty() ->
                Text(
                    stringResource(R.string.tokens_none),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            else -> Column(verticalArrangement = Arrangement.spacedBy(Spacing.small)) {
                for (g in uiState.devices) {
                    DeviceRow(g, onRedeem = { onQuestion(g.tokenId) })
                }
            }
        }

        // Wrapping: at 200 % one Row squeezed „Alle anderen abmelden“ to a column of word pieces.
        FlowRow(
            Modifier.padding(top = Spacing.medium),
            horizontalArrangement = Arrangement.spacedBy(Spacing.small),
            verticalArrangement = Arrangement.spacedBy(Spacing.small)
        ) {
            OutlinedButton(onClick = onReload, colors = secondaryButtonColors(), border = secondaryButtonBorder()) {
                Text(stringResource(R.string.tokens_reload))
            }
            // Only offer it if there really are others — a button that
            // always reports "there are no others" is worse than none at all.
            if (uiState.devices.count { !it.current } > 0) {
                OutlinedButton(
                    onClick = { onQuestion(null) },
                    colors = ButtonDefaults.outlinedButtonColors(contentColor = MaterialTheme.colorScheme.error),
                    border = secondaryButtonBorder(),
                ) { Text(stringResource(R.string.tokens_revoke_others)) }
            }
        }
    }

    // Asks first, without a password: an access token that's gone doesn't come back,
    // and that device then has to sign in again. Hidden while the sign-out runs.
    val question = uiState.prompt
    if (question != null && !question.operation.running) {
        val affected = uiState.devices.count { !it.current }
        Prompt(
            title = stringResource(if (question.tokenId == null) R.string.tokens_revoke_others_title else R.string.tokens_revoke_title),
            text = if (question.tokenId == null) {
                pluralStringResource(R.plurals.tokens_revoke_others_text, affected, affected)
            } else {
                stringResource(
                    R.string.tokens_revoke_text,
                    uiState.devices.firstOrNull { it.tokenId == question.tokenId }?.name ?: "—"
                )
            },
            confirm = stringResource(R.string.tokens_revoke_confirm),
            onConfirm = onConfirm,
            onCancel = onCancel,
            symbol = Icons.AutoMirrored.Outlined.Logout,
        )
    }
}

/**
 * Only a new sign-in binds this device once the server's window passed, so the notice offers it right here. Where the
 * server refused for good, it names what the operator can do instead: signing in again would only end the same way.
 */
@Composable
private fun BindingNotice(binding: BindingState, onRelogin: () -> Unit) {
    binding.refusedText()?.let { cause ->
        Text(
            stringResource(cause),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.error,
            modifier = Modifier.padding(bottom = Spacing.medium)
        )
        return
    }
    when (binding) {
        BindingState.NONE, BindingState.REFUSED_DEVICE, BindingState.REFUSED_APP, BindingState.REFUSED_PATCH -> Unit
        BindingState.PENDING -> Text(
            stringResource(R.string.tokens_binding_pending),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(bottom = Spacing.medium)
        )
        BindingState.FAILED -> Column(Modifier.padding(bottom = Spacing.medium)) {
            Text(
                stringResource(R.string.tokens_binding_failed),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.error,
            )
            OutlinedButton(onClick = onRelogin, colors = secondaryButtonColors(), border = secondaryButtonBorder()) {
                Text(stringResource(R.string.tokens_binding_relogin))
            }
        }
    }
}

/** A signed-in device: name, make, dates and, except for one's own, a lock-out. */
@Composable
private fun DeviceRow(g: DeviceView, onRedeem: () -> Unit) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(Modifier.weight(1f)) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                Text(g.name, fontWeight = FontWeight.SemiBold)
                if (g.current) {
                    Surface(
                        shape = Shapes.chip,
                        color = MaterialTheme.colorScheme.primaryContainer,
                    ) {
                        Text(
                            stringResource(R.string.tokens_current),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onPrimaryContainer,
                            modifier = Modifier.padding(horizontal = 6.dp, vertical = Spacing.hairline)
                        )
                    }
                }
                // An access with admin rights should stand out in the list.
                if (g.fullAccess) {
                    Surface(
                        shape = Shapes.chip,
                        color = MaterialTheme.colorScheme.tertiaryContainer,
                    ) {
                        Text(
                            stringResource(R.string.tokens_full_access),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onTertiaryContainer,
                            modifier = Modifier.padding(horizontal = 6.dp, vertical = Spacing.hairline)
                        )
                    }
                }
            }
            if (g.unproven) {
                Text(
                    stringResource(R.string.tokens_unproven),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
            // Each part a whole phrase: "zuletzt aktiv" + "noch nie" read as broken German.
            val lastUsed = fmtDay(g.lastUsed)
            Text(
                stringResource(
                    R.string.tokens_row_hint,
                    fmtDay(g.created) ?: "—",
                    if (lastUsed != null) {
                        stringResource(R.string.tokens_last_active, lastUsed)
                    } else {
                        stringResource(R.string.tokens_unused)
                    },
                    g.expiresAt?.let { stringResource(R.string.tokens_expires, fmtDay(it) ?: "—") }
                        ?: stringResource(R.string.tokens_never)
                ),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
        // The sign-out symbol as on the web: a trash can read as deleting the device itself.
        if (!g.current) {
            WithTooltip(stringResource(R.string.tokens_revoke)) {
                IconButton(onClick = onRedeem) {
                    Icon(
                        Icons.AutoMirrored.Outlined.Logout,
                        stringResource(R.string.tokens_revoke),
                        tint = MaterialTheme.colorScheme.error
                    )
                }
            }
        }
    }
}
