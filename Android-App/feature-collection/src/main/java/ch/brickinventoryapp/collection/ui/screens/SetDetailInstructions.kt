package ch.brickinventoryapp.collection.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material.icons.filled.Add
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.collection.ui.SetDetailUiState
import ch.brickinventoryapp.model.address.AddressRules
import ch.brickinventoryapp.model.domain.InstructionView
import ch.brickinventoryapp.model.domain.SetView
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.WithTooltip
import ch.brickinventoryapp.ui.components.secondaryButtonBorder
import ch.brickinventoryapp.ui.components.secondaryButtonColors
import ch.brickinventoryapp.ui.components.withFont
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.util.openExtern
import ch.brickinventoryapp.uiinventory.ui.InstructionLine
import ch.brickinventoryapp.uiinventory.ui.SectionCard
import ch.brickinventoryapp.uistate.loading

/**
 * Manuals — view, add and remove. The card exists even with no
 * manual, because it carries the path to add a first one.
 */
@Suppress("LongParameterList") // Server and address rules decide where a manual opens; the rest are the screen's callbacks.
internal fun LazyListScope.setDetailInstructionsSection(
    set: SetView,
    detailState: SetDetailUiState,
    serverUrl: String,
    addresses: AddressRules,
    onOpenPdf: (url: String, title: String) -> Unit,
    onChooseInstruction: () -> Unit,
    onInstructionDelete: (Int) -> Unit,
    /** No app opens the address — the screen reports it in its own scaffold. */
    onNoApp: () -> Unit,
) {
    // ── Instructions section ───────────────────────────────────────────
    val instructions = set.instructions
    run {
        item {
            SectionCard(
                title = if (instructions.isNotEmpty()) {
                    stringResource(R.string.detail_instructions_with_count, instructions.size)
                } else {
                    stringResource(R.string.detail_instructions)
                }
            ) {
                if (detailState.detailFetch.loading && instructions.isEmpty()) {
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(Spacing.small),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        CircularProgressIndicator(Modifier.size(14.dp), strokeWidth = 2.dp)
                        Text(
                            stringResource(R.string.common_loading),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                } else {
                    instructions.forEachIndexed { idx, instr ->
                        if (idx > 0) {
                            HorizontalDivider(
                                Modifier.padding(vertical = Spacing.tiny),
                                color = MaterialTheme.colorScheme.outlineVariant
                            )
                        }
                        InstructionRow(instr, serverUrl, addresses, onOpenPdf, onInstructionDelete, onNoApp)
                    }
                    // The path to add a first manual — below the list, because
                    // viewing is more common; at most control width, not across the column on the tablet.
                    OutlinedButton(
                        onClick = onChooseInstruction,
                        modifier = Modifier.padding(top = Spacing.small).fillMaxWidth(),
                        colors = secondaryButtonColors(),
                        border = secondaryButtonBorder(),
                    ) {
                        Icon(Icons.Default.Add, null, Modifier.size(withFont(18.dp)))
                        Spacer(Modifier.width(Spacing.small))
                        Text(stringResource(R.string.instr_upload))
                    }
                }
            }
        }
    }
}

/** A manual: the whole row opens it, the trash icon next to it removes its own. */
@Composable
private fun InstructionRow(
    instr: InstructionView,
    serverUrl: String,
    addresses: AddressRules,
    onOpenPdf: (url: String, title: String) -> Unit,
    onInstructionDelete: (Int) -> Unit,
    onNoApp: () -> Unit,
) {
    val ctx = LocalContext.current
    // No `?token=` in the address: the session token would otherwise sit in the
    // back stack, as text under the manual and in the access log. The
    // in-app viewer loads via the shared client, which sets the
    // Authorization header (client/ServerClient.kt).
    val own = instr.localPath?.let { addresses.own(serverUrl, it) }
    val openUrl = own ?: instr.url

    val openInstruction: () -> Unit = {
        if (own != null) {
            onOpenPdf(own, instr.description ?: "")
        } else if (!openExtern(ctx, addresses.external(instr.url))) {
            // Feedback instead of silence, see CatalogDetailScreen.
            onNoApp()
        }
    }
    // The row is the one a share's guest sees too (InstructionLine); only the owner removes his own uploads.
    InstructionLine(
        instr.description ?: stringResource(R.string.detail_instruction_default),
        openUrl,
        openInstruction,
    ) { InstructionDelete(instr, onInstructionDelete) }
}

/**
 * Removal only for self-uploaded manuals (`isManual`): both sources deliver an `id`, and because their
 * counters run independently, a click could otherwise hit the same-named own manual.
 */
@Composable
private fun InstructionDelete(instr: InstructionView, onInstructionDelete: (Int) -> Unit) {
    val id = instr.id
    if (id != null && instr.isManual) {
        WithTooltip(stringResource(R.string.instr_delete)) {
            IconButton(
                onClick = { onInstructionDelete(id) },
            ) {
                Icon(
                    Icons.Default.Delete,
                    stringResource(R.string.instr_delete),
                    tint = MaterialTheme.colorScheme.error,
                    modifier = Modifier.size(18.dp)
                )
            }
        }
    }
}
