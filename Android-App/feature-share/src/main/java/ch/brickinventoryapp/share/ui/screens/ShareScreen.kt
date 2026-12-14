package ch.brickinventoryapp.share.ui.screens

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Inbox
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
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
import ch.brickinventoryapp.ui.components.DetailTopAppBar
import ch.brickinventoryapp.ui.components.ErrorHint
import ch.brickinventoryapp.ui.components.HintText
import ch.brickinventoryapp.ui.components.LoadCircle
import ch.brickinventoryapp.ui.components.SearchField
import ch.brickinventoryapp.ui.theme.ReadingWidth
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.theme.centeredUntil
import ch.brickinventoryapp.ui.util.fmtMoney
import ch.brickinventoryapp.ui.util.fmtTag
import ch.brickinventoryapp.uistate.ErrorClass

/**
 * One share, view only: who shares it and until when, a tab per shared view, no control that changes anything.
 * A share that ended, a session that is gone or a foreign certificate replaces everything below the title.
 * A lazy list like the app's main lists: a shared collection can hold thousands of rows.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
public fun ShareScreen(
    state: ShareUiState,
    actions: ShareActions,
    onRemove: () -> Unit,
    onBack: () -> Unit,
    /** A set of the sets view opens its detail with the instructions. */
    onOpenSet: (String) -> Unit = {},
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
    Scaffold(
        snackbarHost = { SnackbarHost(snackbar) },
        topBar = { DetailTopAppBar(stringResource(R.string.share_redeem_title), onBack, close = false) },
    ) { inner ->
        PullToRefreshBox(
            isRefreshing = state.refreshing,
            onRefresh = actions::refresh,
            modifier = Modifier.fillMaxSize().padding(inner),
        ) {
            LazyColumn(
                Modifier.fillMaxSize().centeredUntil(ReadingWidth.list).testTag("share-list"),
                contentPadding = PaddingValues(Spacing.large),
                verticalArrangement = Arrangement.spacedBy(Spacing.large),
            ) {
                state.share?.let { share -> item(key = "banner") { Banner(share.ownerName, share.expiresAt) } }
                val problem = state.problem
                if (problem != null) {
                    item(key = "problem") { WholeProblem(problem, owner, actions::retry) { asking = true } }
                    return@LazyColumn
                }
                item(key = "tabs") { Tabs(state, actions) }
                if (state.tab != null && state.tab != SharedView.FINANCES) {
                    item(key = "search") { SearchField(state.search, actions::search, stringResource(R.string.share_search)) }
                }
                content(state.content, actions, onOpenSet.takeIf { state.tab == SharedView.SETS })
            }
        }
    }
}

@Composable
private fun Banner(ownerName: String, expiresAt: String?) {
    Column(Modifier.testTag("share-banner")) {
        Text(
            stringResource(R.string.share_banner, ownerName),
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier.semantics { heading() }
        )
        fmtTag(expiresAt)?.let { Text(stringResource(R.string.share_until, it), style = MaterialTheme.typography.bodySmall) }
    }
}

@Composable
private fun Tabs(state: ShareUiState, actions: ShareActions) {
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

private fun LazyListScope.content(content: ShareContent, actions: ShareActions, onOpenSet: ((String) -> Unit)?) {
    when (content) {
        ShareContent.Loading -> item(key = "loading") { LoadCircle() }
        is ShareContent.Failure -> item(key = "failure") {
            when (content.problem) {
                ShareProblem.Offline -> ErrorHint(null, actions::retry, ErrorClass.OFFLINE)
                else -> ErrorHint((content.problem as? ShareProblem.Other)?.message, actions::retry, ErrorClass.UNKNOWN)
            }
        }
        is ShareContent.Finances -> financesContent(content.finances, actions)
        is ShareContent.Rows -> {
            if (content.rows.isEmpty()) item(key = "empty") { HintText(Icons.Outlined.Inbox, stringResource(R.string.share_empty)) }
            // No keys from the rows: the same set can come twice (new and used), and a key may occur only once.
            items(content.rows) { row -> RowCard(row, content.currency, actions, onOpenSet?.let { open -> { open(row.number) } }) }
            if (content.rows.size < content.total) {
                item(key = "more") {
                    LoadCircle(Modifier.testTag("share-more"))
                    // Composed only once the end scrolls into view: the next page follows without a tap.
                    LaunchedEffect(content.rows.size) { actions.more() }
                }
            }
        }
    }
}

@Composable
private fun RowCard(row: ShareRow, currency: CurrencyCode, actions: ShareActions, onClick: (() -> Unit)? = null) {
    val modifier = Modifier.fillMaxWidth().testTag("share-row-${row.key}")
    if (onClick == null) {
        Card(modifier) { RowContent(row, currency, actions) }
    } else {
        Card(onClick, modifier) { RowContent(row, currency, actions) }
    }
}

@Composable
private fun RowContent(row: ShareRow, currency: CurrencyCode, actions: ShareActions) {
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

private fun conditionLabel(condition: Condition) = if (condition == Condition.USED) R.string.condition_used else R.string.condition_new

private fun LazyListScope.financesContent(finances: SharedFinances, actions: ShareActions) {
    item(key = "finances") {
        Card(Modifier.fillMaxWidth().testTag("share-finances")) {
            Column(Modifier.padding(Spacing.medium), verticalArrangement = Arrangement.spacedBy(Spacing.small)) {
                MoneyLine(R.string.share_market_value, finances.marketValue, finances.currency)
                // Purchase cost and profit only where the share shows purchase prices: the server sends null otherwise.
                finances.costBasis?.let { MoneyLine(R.string.share_cost_basis, it, finances.currency) }
                finances.profit?.let { MoneyLine(R.string.share_profit, it, finances.currency) }
            }
        }
    }
    items(finances.sets) { set ->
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
