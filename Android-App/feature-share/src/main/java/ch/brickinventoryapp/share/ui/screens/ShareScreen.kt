package ch.brickinventoryapp.share.ui.screens

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Inbox
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import ch.brickinventoryapp.dataapi.share.SharedFinances
import ch.brickinventoryapp.dataapi.share.SharedView
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.share.ui.viewmodel.ShareActions
import ch.brickinventoryapp.share.ui.viewmodel.ShareContent
import ch.brickinventoryapp.share.ui.viewmodel.ShareProblem
import ch.brickinventoryapp.share.ui.viewmodel.ShareRow
import ch.brickinventoryapp.share.ui.viewmodel.ShareUiState
import ch.brickinventoryapp.ui.components.ErrorHint
import ch.brickinventoryapp.ui.components.HintText
import ch.brickinventoryapp.ui.components.LoadCircle
import ch.brickinventoryapp.ui.components.SearchField
import ch.brickinventoryapp.ui.components.Subpage
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.util.fmtMoney
import ch.brickinventoryapp.ui.util.fmtTag
import ch.brickinventoryapp.uistate.ErrorClass

/**
 * One share, view only: who shares it and until when, a tab per shared view, no control that changes anything.
 * A share that ended, a session that is gone or a foreign certificate replaces everything below the title.
 */
@Composable
public fun ShareScreen(
    state: ShareUiState,
    actions: ShareActions,
    onRemove: () -> Unit,
    onBack: () -> Unit,
) {
    val snackbar = remember { SnackbarHostState() }
    var asking by rememberSaveable { mutableStateOf(false) }
    val owner = state.share?.ownerName.orEmpty()
    if (asking) {
        RemovePrompt(
            owner,
            onConfirm = {
                asking = false
                onRemove()
            },
            onCancel = { asking = false },
        )
    }
    Subpage(stringResource(R.string.share_redeem_title), snackbar, onBack) {
        state.share?.let { share ->
            Column(Modifier.testTag("share-banner")) {
                Text(
                    stringResource(R.string.share_banner, share.ownerName),
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.semantics { heading() }
                )
                fmtTag(share.expiresAt)?.let { Text(stringResource(R.string.share_until, it), style = MaterialTheme.typography.bodySmall) }
            }
        }
        val problem = state.problem
        if (problem != null) {
            WholeProblem(problem, owner, actions::retry) { asking = true }
            return@Subpage
        }
        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(Spacing.small)) {
            for (view in state.views) {
                FilterChip(
                    selected = view == state.tab,
                    onClick = { actions.select(view) },
                    label = { Text(viewName(view)) },
                    modifier = Modifier.testTag("share-tab-${view.name.lowercase()}"),
                )
            }
        }
        if (state.tab != null && state.tab != SharedView.FINANCES) {
            SearchField(state.search, actions::search, stringResource(R.string.share_search))
        }
        Content(state.content, actions)
    }
}

@Composable
private fun WholeProblem(problem: ShareProblem, owner: String, onRetry: () -> Unit, onRemove: () -> Unit) {
    if (problem == ShareProblem.Offline) {
        ErrorHint(null, onRetry, ErrorClass.OFFLINE)
        return
    }
    val text = problemText(problem, owner)
    Column(
        Modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(Spacing.medium),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        HintText(text.symbol, text.title, text.text.ifBlank { null })
        if (problem is ShareProblem.Ended || problem == ShareProblem.SessionInvalid || problem is ShareProblem.Certificate) {
            Button(onClick = onRemove, modifier = Modifier.testTag("share-remove")) { Text(stringResource(R.string.share_remove)) }
        } else {
            OutlinedButton(onClick = onRetry) { Text(stringResource(R.string.common_retry)) }
        }
    }
}

@Composable
private fun Content(content: ShareContent, actions: ShareActions) {
    when (content) {
        ShareContent.Loading -> LoadCircle()
        is ShareContent.Failure -> when (content.problem) {
            ShareProblem.Offline -> ErrorHint(null, actions::retry, ErrorClass.OFFLINE)
            else -> ErrorHint((content.problem as? ShareProblem.Other)?.message, actions::retry, ErrorClass.UNKNOWN)
        }
        is ShareContent.Finances -> FinancesContent(content.finances, actions)
        is ShareContent.Rows -> {
            if (content.rows.isEmpty()) HintText(Icons.Outlined.Inbox, stringResource(R.string.share_empty))
            for (row in content.rows) RowCard(row, content.currency, actions)
            if (content.rows.size < content.total) {
                if (content.loadingMore) {
                    LoadCircle()
                } else {
                    OutlinedButton(onClick = actions::more, modifier = Modifier.fillMaxWidth()) {
                        Text(stringResource(R.string.share_more))
                    }
                }
            }
        }
    }
}

@Composable
private fun RowCard(row: ShareRow, currency: CurrencyCode, actions: ShareActions) {
    Card(Modifier.fillMaxWidth()) {
        Row(Modifier.padding(Spacing.medium), horizontalArrangement = Arrangement.spacedBy(Spacing.medium)) {
            SharedImage(row.image, actions::image)
            Column(Modifier.weight(1f)) {
                Text(row.title, fontWeight = FontWeight.SemiBold)
                val condition = row.condition?.let { stringResource(conditionLabel(it)) }
                val line = listOfNotNull(row.number, *row.details.toTypedArray(), condition)
                Text(line.joinToString(" · "), style = MaterialTheme.typography.bodySmall)
                row.price?.let { MoneyLine(R.string.share_market_value, it, currency) }
                row.purchase?.let { MoneyLine(R.string.share_purchase, it, currency) }
            }
            row.quantity?.let { Text(stringResource(R.string.share_quantity, it), style = MaterialTheme.typography.titleSmall) }
        }
    }
}

private fun conditionLabel(condition: Condition) = if (condition == Condition.USED) R.string.condition_used else R.string.condition_new

@Composable
private fun FinancesContent(finances: SharedFinances, actions: ShareActions) {
    Card(Modifier.fillMaxWidth().testTag("share-finances")) {
        Column(Modifier.padding(Spacing.medium), verticalArrangement = Arrangement.spacedBy(Spacing.small)) {
            MoneyLine(R.string.share_market_value, finances.marketValue, finances.currency)
            // Purchase cost and profit only where the share shows purchase prices: the server sends null otherwise.
            finances.costBasis?.let { MoneyLine(R.string.share_cost_basis, it, finances.currency) }
            finances.profit?.let { MoneyLine(R.string.share_profit, it, finances.currency) }
        }
    }
    for (set in finances.sets) {
        RowCard(
            ShareRow(
                set.setNumber,
                set.name ?: set.setNumber,
                set.setNumber,
                quantity = set.quantity,
                image = set.image,
                price = set.valueTotal,
                purchase = set.purchaseTotal,
                condition = Condition.from(set.condition),
            ),
            finances.currency,
            actions,
        )
    }
}

@Composable
private fun MoneyLine(label: Int, amount: Money, currency: CurrencyCode) {
    Text("${stringResource(label)}: ${fmtMoney(amount, currency.takeIf { it.known })}", style = MaterialTheme.typography.bodyMedium)
}
