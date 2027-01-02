package ch.brickinventoryapp.account.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.layout
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.account.ui.AlertOverviewUiState
import ch.brickinventoryapp.account.ui.viewmodel.SettingsActions
import ch.brickinventoryapp.model.domain.AlertDirection
import ch.brickinventoryapp.model.domain.AlertInput
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.PriceAlertView
import ch.brickinventoryapp.model.util.resolveThumbUrl
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.Announcement
import ch.brickinventoryapp.ui.components.ExplainText
import ch.brickinventoryapp.ui.components.SettingsCard
import ch.brickinventoryapp.ui.components.WithTooltip
import ch.brickinventoryapp.ui.components.checked
import ch.brickinventoryapp.ui.components.errorBelow
import ch.brickinventoryapp.ui.components.rememberFormChecks
import ch.brickinventoryapp.ui.components.required
import ch.brickinventoryapp.ui.components.withFont
import ch.brickinventoryapp.ui.theme.Shapes
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.title
import ch.brickinventoryapp.ui.util.NumericInput
import ch.brickinventoryapp.ui.util.fmtInput
import ch.brickinventoryapp.ui.util.fmtMoney
import ch.brickinventoryapp.uiinventory.ui.AlertDirectionChoice
import ch.brickinventoryapp.uiinventory.ui.ConditionRow
import ch.brickinventoryapp.uiinventory.ui.FinanceImage
import coil3.ImageLoader

/**
 * All price alerts in one place — change and delete as in the web. The last price
 * sits alongside, because a threshold can't be judged without it; the row
 * only opens the set if it's in the collection.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun PriceAlertsCard(
    overview: AlertOverviewUiState,
    /** The account's currency: the server reads every threshold in it. */
    currency: CurrencyCode,
    actions: SettingsActions,
    imageLoader: ImageLoader,
    serverUrl: String,
    onSetClick: (String) -> Unit,
) {
    SettingsCard(
        title = stringResource(R.string.alerts_list_title),
        icon = Icons.Default.NotificationsActive,
    ) {
        ExplainText(
            stringResource(R.string.alerts_intro),
            stringResource(R.string.alerts_intro_more),
            style = MaterialTheme.typography.bodySmall,
            theme = stringResource(R.string.alerts_group)
        )

        // `loaded`, not just "list empty": on build it would otherwise briefly
        // say "no alerts set", even though nothing has been fetched yet.
        if (overview.loaded && overview.alerts.isEmpty()) {
            Text(
                stringResource(R.string.alerts_empty),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
        for (a in overview.alerts) {
            // No question first: the row leaves at once and the snackbar offers "Undo" (docs/ui-glossary.md, "Löschen").
            PriceAlertRow(a, AlertAccount(currency, overview.marketPricesArrive), actions, imageLoader, serverUrl, onSetClick) {
                actions.markAlertForDeletion(a)
            }
        }
        if (overview.marketPricesArrive) {
            AlertCreate(overview.created, currency, actions)
        } else {
            HorizontalDivider()
            Text(stringResource(R.string.alerts_no_access), style = MaterialTheme.typography.bodyMedium)
        }
    }
}

/** One alert: image, name and state above, direction and threshold below; saved as it is typed. */
@Composable
private fun PriceAlertRow(
    a: PriceAlertView,
    account: AlertAccount,
    actions: SettingsActions,
    imageLoader: ImageLoader,
    serverUrl: String,
    onSetClick: (String) -> Unit,
    onDelete: () -> Unit,
) {
    // Key is (set, condition) — both, otherwise one alert's field would
    // carry the other's value when a set has both.
    // As an amount like everywhere else ("750.00"), not as a raw number "750.0". An amount in another currency (set
    // before the account's changed) only stands in the line below: the request carries none, so the server would
    // store CHF 750 as EUR 750.
    val currency = account.currency
    val foreign = a.currencyCode != currency
    var value by rememberSaveable(a.setNumber + a.condition, currency) {
        mutableStateOf(if (foreign) "" else fmtInput(a.threshold))
    }
    // Until there is a new amount, the direction chosen for it waits here instead of going out with the old one.
    var waiting by rememberSaveable(a.setNumber + a.condition, currency) { mutableStateOf(a.direction) }
    val direction = if (foreign) waiting else a.direction
    // Only clickable if the detail view even exists. `Modifier`
    // without `clickable` also means: no ripple on tap, so
    // the entry visibly shows there's nothing to go to.
    val row = if (a.owns) {
        Modifier.fillMaxWidth().clickable(
            onClickLabel = stringResource(R.string.cd_set_open),
            role = Role.Button
        ) { onSetClick(a.setNumber) }
    } else {
        Modifier.fillMaxWidth()
    }
    // Spacing within an alert: it's a child of the card, whose spacings don't
    // apply here. Outside between header and threshold, inside hairline-thin between
    // number, name and badge, so the three stay a unit.
    Column(
        row.padding(vertical = Spacing.tiny),
        verticalArrangement = Arrangement.spacedBy(Spacing.small)
    ) {
        AlertRowHeader(a, account.marketPricesArrive, imageLoader, serverUrl, onDelete)
        // A save model like in the set and watchlist detail: typed text saves on its own
        // after the quiet period (in the ViewModel, so it survives leaving), the
        // row below confirms it. The choice above names the direction; the field is called
        // "threshold" instead of naming it a second time.
        val number = AlertInput.number(value)
        // The direction can be toggled as in the web app; saved right away.
        AlertDirectionChoice(
            chosen = direction,
            onChoice = { newValue ->
                waiting = newValue
                val amount = number ?: a.threshold.takeUnless { foreign }
                if (newValue != direction && amount != null) {
                    actions.changeAlertThreshold(a.setNumber, a.condition, newValue, amount)
                }
            },
            modifier = Modifier.amountWidth(),
        )
        val saved = !foreign && number == a.threshold
        AlertThresholdField(a, AlertDraft(direction, currency, value, number, saved), actions) { value = it }
        Announcement(if (saved) stringResource(R.string.vm_saved) else null)
    }
}

/** Image, name, number and condition, state and last price, and the delete button. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun AlertRowHeader(
    a: PriceAlertView,
    marketPricesArrive: Boolean,
    imageLoader: ImageLoader,
    serverUrl: String,
    onDelete: () -> Unit,
) {
    // Order as in finances and the web app: downloaded
    // copy, own address, catalog. For a set one doesn't own, only
    // the last one is left — and that's the common case for a price alert.
    val imageUrl = resolveThumbUrl(serverUrl, a.imageLocal, a.imageUrl)
        ?: a.setImgUrl
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.small)
    ) {
        FinanceImage(imageUrl, imageLoader, a.name)
        Column(
            Modifier.weight(1f),
            verticalArrangement = Arrangement.spacedBy(Spacing.hairline)
        ) {
            // Name first as in the collection; number and condition quieter
            // below. Without a name, the number carries the row.
            val condition = if (a.condition == Condition.USED) {
                stringResource(R.string.condition_used)
            } else {
                stringResource(R.string.condition_new)
            }
            Text(
                a.name ?: a.setNumber,
                style = MaterialTheme.typography.bodyMedium,
                fontWeight = FontWeight.SemiBold
            )
            Text(
                if (a.name != null) "${a.setNumber} · $condition" else condition,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
            // FlowRow: in a Row the badge took the whole width, and "last …"
            // wrapped character by character. This way the price below moves when it gets tight.
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(Spacing.small),
                verticalArrangement = Arrangement.spacedBy(Spacing.hairline)
            ) {
                AlertConditionBadge(a.triggered, marketPricesArrive)
                a.lastPrice?.let {
                    Text(
                        stringResource(
                            R.string.alerts_last,
                            fmtMoney(it, a.currencyCode)
                        ),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
        }
        // Quiet like every row action: red per row would drown out the prices; the
        // confirmation afterward carries the weight.
        WithTooltip(stringResource(R.string.alerts_delete_for, a.name ?: a.setNumber)) {
            IconButton(onClick = onDelete) {
                Icon(
                    Icons.Default.Delete,
                    stringResource(R.string.alerts_delete_for, a.name ?: a.setNumber),
                    tint = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }
    }
}

/** What of the account decides how its alerts read: the currency they are set in, and whether any can fire. */
private class AlertAccount(val currency: CurrencyCode, val marketPricesArrive: Boolean)

/** What the row shows for an alert; [number] is the typed amount, null while it is not one. */
private class AlertDraft(
    val direction: AlertDirection,
    val currency: CurrencyCode,
    val value: String,
    val number: Money?,
    /** The typed amount is what the server holds. */
    val saved: Boolean,
)

/** The threshold of one alert, in the account's currency. */
@Composable
private fun AlertThresholdField(
    a: PriceAlertView,
    draft: AlertDraft,
    actions: SettingsActions,
    onValue: (String) -> Unit,
) {
    OutlinedTextField(
        value = draft.value,
        onValueChange = { raw ->
            val price = NumericInput.price(raw)
            onValue(price)
            actions.setAlertThreshold(a.setNumber, a.condition, draft.direction, price)
        },
        singleLine = true,
        label = { Text(stringResource(R.string.alerts_threshold)) },
        // Prefixed like every amount in the app ("CHF 750.00").
        prefix = { Text(draft.currency.code + " ") },
        // Just "Saved": direction, amount and condition already sit in the field and
        // badge, repeating all of it below would double every line.
        supportingText = {
            if (draft.saved) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(Spacing.hairline)
                ) {
                    Icon(Icons.Default.Check, null, Modifier.size(withFont(14.dp)))
                    Text(stringResource(R.string.vm_saved))
                }
            } else if (a.currencyCode != draft.currency) {
                val side = if (a.direction == AlertDirection.OVER) R.string.detail_alert_above else R.string.detail_alert_below
                Text(
                    stringResource(
                        R.string.detail_alert_saved,
                        stringResource(side),
                        fmtMoney(a.threshold, a.currencyCode),
                        stringResource(if (a.triggered) R.string.detail_alert_fired else R.string.detail_alert_armed),
                    )
                )
            } else {
                Text(stringResource(R.string.detail_alert_hint))
            }
        },
        keyboardOptions = NumericInput.priceKeyboard(),
        // "Done" saves right away, without waiting for the quiet period.
        keyboardActions = KeyboardActions(onDone = {
            val number = draft.number
            if (number != null && !draft.saved) actions.changeAlertThreshold(a.setNumber, a.condition, draft.direction, number)
        }),
        shape = Shapes.field,
        // An amount, not a line of text: doesn't span the whole card on a tablet.
        modifier = Modifier.amountWidth(),
    )
}

/**
 * "Create price alert" as in the web app: set number, condition, direction and threshold. Never locked for what
 * is missing (INVARIANTS.md, “Interaction”): each field says it when left, and „Create“ moves the focus there.
 */
@Composable
private fun AlertCreate(created: Int, currency: CurrencyCode, actions: SettingsActions) {
    // Emptied only once the server has the alert: a refused one (unknown set) stays to be corrected.
    var number by rememberSaveable(created) { mutableStateOf("") }
    var condition by rememberSaveable { mutableStateOf(Condition.NEW) }
    var direction by rememberSaveable { mutableStateOf(AlertDirection.BELOW) }
    var threshold by rememberSaveable(created) { mutableStateOf("") }
    val checks = rememberFormChecks(created)
    val numberField = checks.required(number.isBlank(), stringResource(R.string.alerts_number_missing))
    val thresholdField = checks.required(AlertInput.number(threshold) == null, stringResource(R.string.alerts_threshold_missing))
    HorizontalDivider()
    Text(
        stringResource(R.string.alerts_create_title),
        style = MaterialTheme.typography.titleSmall,
        fontWeight = FontWeight.SemiBold,
        modifier = Modifier.semantics { heading() }
    )
    OutlinedTextField(
        value = number,
        onValueChange = { number = NumericInput.setNumber(it) },
        label = { Text(stringResource(R.string.gallery_set_number)) },
        singleLine = true,
        isError = numberField.showsError,
        supportingText = errorBelow(numberField),
        keyboardOptions = NumericInput.setNumberKeyboard(),
        shape = Shapes.field,
        modifier = Modifier.amountWidth().checked(numberField),
    )
    ConditionRow(condition = condition, onConditionChange = { condition = it }, modifier = Modifier.amountWidth())
    AlertDirectionChoice(
        chosen = direction,
        onChoice = { direction = it },
        modifier = Modifier.amountWidth(),
    )
    OutlinedTextField(
        value = threshold,
        onValueChange = { threshold = NumericInput.price(it) },
        label = { Text(stringResource(R.string.alerts_threshold)) },
        prefix = { Text(currency.code + " ") },
        singleLine = true,
        isError = thresholdField.showsError,
        supportingText = errorBelow(thresholdField),
        keyboardOptions = NumericInput.priceKeyboard(),
        shape = Shapes.field,
        modifier = Modifier.amountWidth().checked(thresholdField),
    )
    Button(
        onClick = {
            if (checks.submit()) actions.createAlert(number, condition, direction, threshold)
        },
        modifier = Modifier.amountWidth(),
    ) { Text(stringResource(R.string.alerts_create)) }
}

/**
 * Width of an alert's fields and choices: an amount across the whole tablet card would read
 * as a line of text, hence [AMOUNT_WIDTH]. If the card is barely wider (phone), they fill it
 * and end at the same edge as the header and divider, instead of a few dp before it.
 */
private fun Modifier.amountWidth(): Modifier = layout { measurable, limits ->
    val width = when {
        !limits.hasBoundedWidth -> AMOUNT_WIDTH.roundToPx()
        limits.maxWidth <= PHONE_CARD.roundToPx() -> limits.maxWidth
        else -> minOf(limits.maxWidth, AMOUNT_WIDTH.roundToPx())
    }
    val space = measurable.measure(limits.copy(minWidth = width, maxWidth = width))
    layout(space.width, space.height) { space.place(0, 0) }
}

private val AMOUNT_WIDTH = 320.dp
private val PHONE_CARD = 420.dp

/**
 * "Active" or "Triggered" readable without color: word and shape (filled/outlined) carry it each on their
 * own. Color only as an extra, and not green against red — with red-green color blindness that would be the
 * same thing twice. `secondaryContainer` brings every design its own "highlighted, not urgent" look.
 */
@Composable
private fun AlertConditionBadge(triggered: Boolean, marketPricesArrive: Boolean) {
    val text = stringResource(
        when {
            triggered -> R.string.alerts_fired
            marketPricesArrive -> R.string.alerts_armed
            else -> R.string.alerts_waiting
        }
    )
    val quiet = triggered || !marketPricesArrive
    // Filled = active, outlined = triggered or waiting for prices. The surface is the difference
    // you still see even when the two colors look the same.
    Surface(
        shape = Shapes.chip,
        color = if (quiet) {
            Color.Transparent
        } else {
            MaterialTheme.colorScheme.secondaryContainer
        },
        border = if (quiet) {
            BorderStroke(1.dp, MaterialTheme.colorScheme.outline)
        } else {
            null
        },
    ) {
        // One word, one line: the line below the field says what the triggered alert is waiting for.
        Text(
            text,
            maxLines = 1,
            style = MaterialTheme.typography.bodySmall,
            // The weight carries it too: an active alert is the state
            // that matters.
            fontWeight = if (quiet) FontWeight.Normal else FontWeight.SemiBold,
            color = if (quiet) {
                MaterialTheme.colorScheme.onSurfaceVariant
            } else {
                MaterialTheme.colorScheme.onSecondaryContainer
            },
            // Padding like a chip: at 4 dp "Triggered" touched the edge.
            modifier = Modifier.padding(
                horizontal = Spacing.small,
                vertical = Spacing.hairline
            ),
        )
    }
}
