package ch.brickinventoryapp.account.ui.screens

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.heightIn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.LinkOff
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.account.ui.SharesUiState
import ch.brickinventoryapp.account.ui.viewmodel.SharesActions
import ch.brickinventoryapp.dataapi.share.OwnShare
import ch.brickinventoryapp.dataapi.share.OwnShareStatus
import ch.brickinventoryapp.dataapi.share.ShareAccess
import ch.brickinventoryapp.dataapi.share.ShareEvent
import ch.brickinventoryapp.dataapi.share.SharedView
import ch.brickinventoryapp.model.util.fmtStatus
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.Prompt
import ch.brickinventoryapp.ui.components.Section
import ch.brickinventoryapp.ui.util.appNumberLocale
import ch.brickinventoryapp.ui.util.fmtTag
import ch.brickinventoryapp.ui.util.twentyFourHours
import java.time.Instant

/** The owner's shares with what the web shows of them, plus the recent accesses, and the actions per share. */
@Composable
internal fun SharesList(state: SharesUiState, actions: SharesActions) {
    // Saved by id: after a rotation the question still names the same person.
    var revokeAsks by rememberSaveable { mutableStateOf<Int?>(null) }
    state.shares.firstOrNull { it.id == revokeAsks }?.let { share ->
        Prompt(
            title = stringResource(R.string.shares_revoke_title, share.inviteeName),
            text = stringResource(R.string.shares_revoke_text),
            confirm = stringResource(R.string.shares_revoke),
            onConfirm = {
                revokeAsks = null
                actions.revoke(share.id)
            },
            onCancel = { revokeAsks = null },
            symbol = Icons.Outlined.LinkOff,
        )
    }
    Section(stringResource(R.string.shares_list_title), innerGap = false) {
        if (state.shares.isEmpty()) {
            ListItem(colors = ListItemDefaults.colors(containerColor = Color.Transparent)) { Text(stringResource(R.string.shares_none)) }
        }
        state.shares.forEachIndexed { i, share ->
            if (i > 0) HorizontalDivider()
            ShareRow(share, waiting = state.working != null, actions, onRevoke = { revokeAsks = share.id })
        }
    }
}

@Composable
private fun ShareRow(share: OwnShare, waiting: Boolean, actions: SharesActions, onRevoke: () -> Unit) {
    ListItem(
        overlineContent = { Text(stringResource(statusName(share.status))) },
        supportingContent = {
            Column {
                Text(shareViews(share))
                Text(shareDates(share))
                if (share.recent.isNotEmpty()) {
                    Text(stringResource(R.string.shares_recent), style = MaterialTheme.typography.labelMedium)
                    share.recent.forEach { Text(accessLine(it), style = MaterialTheme.typography.bodySmall) }
                }
                ShareButtons(share, waiting, actions, onRevoke)
            }
        },
        colors = ListItemDefaults.colors(containerColor = Color.Transparent),
    ) { Text("${share.inviteeName} · ${share.email}") }
}

/**
 * The areas and whether purchase prices show. A share that shows them without the finances (an older server took the
 * flag alone) says so too: the owner did not choose it knowingly.
 */
@Composable
private fun shareViews(share: OwnShare): String {
    val views = SharedView.entries.filter { it in share.views }.map { stringResource(viewName(it)) }
    val prices = when {
        share.showPurchasePrices -> stringResource(R.string.shares_with_prices)
        SharedView.FINANCES in share.views -> stringResource(R.string.shares_without_prices)
        else -> null
    }
    return (listOf(views.joinToString(", ")) + listOfNotNull(prices)).joinToString(" · ")
}

@Composable
private fun shareDates(share: OwnShare): String = listOfNotNull(
    fmtTag(share.createdAt)?.let { stringResource(R.string.shares_created, it) },
    fmtTag(share.expiresAt)?.let { stringResource(R.string.shares_expires, it) },
    share.lastOpenedAt?.let { stringResource(R.string.shares_last_opened, moment(it)) } ?: stringResource(R.string.shares_never_opened),
    stringResource(R.string.shares_devices, share.devices),
).joinToString(" · ")

@Composable
private fun accessLine(access: ShareAccess): String = listOfNotNull(
    moment(access.at),
    access.event?.let { stringResource(eventName(it)) },
    stringResource(if (access.inApp) R.string.shares_client_app else R.string.shares_client_web),
).joinToString(" · ")

@Composable
private fun moment(at: Instant): String = fmtStatus(at.toEpochMilli(), appNumberLocale(), twentyFour = twentyFourHours())

/** As on the web: a revoked share has no actions left, an expired one can only be extended or revoked. */
@Composable
private fun ShareButtons(share: OwnShare, waiting: Boolean, actions: SharesActions, onRevoke: () -> Unit) {
    if (share.status == OwnShareStatus.REVOKED) return
    val who = share.inviteeName
    FlowRow {
        ShareButton(R.string.shares_extend, who, !waiting) { actions.extend(share.id) }
        if (share.status == OwnShareStatus.ACTIVE) ShareButton(R.string.shares_resend, who, !waiting) { actions.resend(share.id) }
        ShareButton(R.string.shares_revoke, who, !waiting, danger = true, onClick = onRevoke)
    }
}

/** The button's name carries the person: three rows of „Widerrufen“ read alike to a screen reader. */
@Composable
private fun ShareButton(label: Int, who: String, enabled: Boolean, danger: Boolean = false, onClick: () -> Unit) {
    val text = stringResource(label)
    TextButton(
        onClick = onClick,
        enabled = enabled,
        colors = if (danger) {
            ButtonDefaults.textButtonColors(
                contentColor = MaterialTheme.colorScheme.error
            )
        } else {
            ButtonDefaults.textButtonColors()
        },
        modifier = Modifier.heightIn(min = 48.dp).semantics { contentDescription = "$text · $who" },
    ) { Text(text) }
}

private fun statusName(status: OwnShareStatus) = when (status) {
    OwnShareStatus.ACTIVE -> R.string.shares_status_active
    OwnShareStatus.EXPIRED -> R.string.shares_status_expired
    OwnShareStatus.REVOKED -> R.string.shares_status_revoked
}

private fun eventName(event: ShareEvent) = when (event) {
    ShareEvent.CODE_SENT -> R.string.shares_event_code_sent
    ShareEvent.CONFIRMED -> R.string.shares_event_confirmed
    ShareEvent.OPENED -> R.string.shares_event_opened
}
