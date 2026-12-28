package ch.brickinventoryapp.collection.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.isTraversalGroup
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.traversalIndex
import androidx.compose.ui.text.style.TextAlign
import ch.brickinventoryapp.collection.ui.ALERT_CONDITION_DEFAULT
import ch.brickinventoryapp.collection.ui.viewmodel.SetDetailActions
import ch.brickinventoryapp.model.domain.AlertDirection
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.ItemKind
import ch.brickinventoryapp.model.domain.PriceAlertView
import ch.brickinventoryapp.model.domain.PurchaseView
import ch.brickinventoryapp.model.domain.SetView
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.ui.StorageUiState
import ch.brickinventoryapp.ui.components.CrossLink
import ch.brickinventoryapp.ui.components.QuantityStepper
import ch.brickinventoryapp.ui.components.SegmentChoice
import ch.brickinventoryapp.ui.components.largeFont
import ch.brickinventoryapp.ui.theme.Shapes
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.util.NumericInput
import ch.brickinventoryapp.ui.util.fmtInput
import ch.brickinventoryapp.ui.util.fmtInt
import ch.brickinventoryapp.ui.util.fmtMoney
import ch.brickinventoryapp.uiinventory.ui.AcquisitionSummarySection
import ch.brickinventoryapp.uiinventory.ui.AlertDirectionChoice
import ch.brickinventoryapp.uiinventory.ui.DetailRow2
import ch.brickinventoryapp.uiinventory.ui.LocationField
import ch.brickinventoryapp.uiinventory.ui.SectionCard
import java.time.Instant

// The set detail page's sections. Extensions on LazyListScope, not
// Composables, because they enter items into the page's LazyColumn; the
// content inside them are Composables.

/** What the details section shows of the purchases: rows, currency and the date format. */
internal class PurchaseSummary(val acquisitions: List<PurchaseView>, val currency: CurrencyCode, val fmtDate: (Instant?) -> String)

/** Core data: number, quantity (changeable), entry date. */
internal fun LazyListScope.setDetailDetailsSection(
    set: SetView,
    setNumber: String,
    storageUiState: StorageUiState,
    actions: SetDetailActions,
    purchases: PurchaseSummary,
    onNavigateToAcqMgmt: (type: ItemKind, id: String, colorId: Int, title: String) -> Unit,
) {
    val fmtDate = purchases.fmtDate
    // ── Set details section ────────────────────────────────────────────
    item {
        SectionCard(title = stringResource(R.string.detail_section_details)) {
            DetailRow2(stringResource(R.string.detail_set_number), setNumber)
            // Without a date, no row: "Added —" says nothing.
            if (set.addedAt != null) DetailRow2(stringResource(R.string.detail_added), fmtDate(set.addedAt))
            SetStorageRow(set, setNumber, storageUiState, actions)
            HorizontalDivider(
                Modifier.padding(vertical = Spacing.tiny),
                color = MaterialTheme.colorScheme.outlineVariant
            )
            SetQuantityRow(set, actions)

            // Purchase price — compact summary + button to manage
            val capturedSetNumber = set.setNumber
            val capturedSetTitle  = set.name ?: set.setNumber
            AcquisitionSummarySection(
                acquisitions = purchases.acquisitions,
                currency = purchases.currency,
                onEditPrices = {
                    onNavigateToAcqMgmt(ItemKind.SET, capturedSetNumber, 0, capturedSetTitle)
                }
            )
        }
    }
}

/**
 * The way to the set's parts, right below its figures: building from it is what most open a set for, and further down,
 * under tiles and price chart, a phone showed it only after scrolling.
 */
internal fun LazyListScope.setDetailContentsLink(set: SetView, onOpen: () -> Unit) {
    item(key = "contents") {
        Column(Modifier.padding(horizontal = Spacing.large).padding(bottom = Spacing.small)) {
            SetContentsRow(set.missingParts, onOpen)
        }
    }
}

/**
 * The link with how many of the parts are marked missing there. TalkBack orders by position, and the link's
 * touch area starts above the label; without an index it would name the button before what it belongs to.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun SetContentsRow(missing: Int, onOpen: () -> Unit) {
    FlowRow(
        Modifier.fillMaxWidth().semantics { isTraversalGroup = true },
        horizontalArrangement = Arrangement.SpaceBetween,
        itemVerticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            stringResource(R.string.detail_contents),
            Modifier.semantics { traversalIndex = -1f },
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            style = MaterialTheme.typography.bodyMedium
        )
        CrossLink(stringResource(R.string.detail_show_contents), onOpen)
    }
    if (missing > 0) {
        Text(
            pluralStringResource(R.plurals.parts_missing, missing, fmtInt(missing)),
            Modifier.fillMaxWidth(),
            color = MaterialTheme.colorScheme.error,
            style = MaterialTheme.typography.bodyMedium,
            // Under the link: at large font that stands on the left, in a line of its own.
            textAlign = if (largeFont()) TextAlign.Start else TextAlign.End
        )
    }
}

/**
 * The storage location: a picker field with the option to add new locations. The list belongs to
 * the set's owner; SetDetailViewModel fetches it with the detail.
 */
@Composable
private fun SetStorageRow(set: SetView, setNumber: String, storageUiState: StorageUiState, actions: SetDetailActions) {
    // At large font size, the field sits below the label at full width:
    // 180 dp next to "Storage location" wasn't even enough for the placeholder at 200%.
    val storageLabel: @Composable () -> Unit = {
        Text(
            stringResource(R.string.detail_storage),
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            style = MaterialTheme.typography.bodyMedium
        )
    }
    if (largeFont()) {
        Column(
            Modifier.fillMaxWidth().padding(vertical = Spacing.hairline),
            verticalArrangement = Arrangement.spacedBy(Spacing.tiny)
        ) {
            storageLabel()
            LocationField(
                value = set.storage ?: "",
                stock = storageUiState.stock.map { it.name },
                onValue = { actions.setSetLocation(setNumber, it) },
                modifier = Modifier.fillMaxWidth(),
            )
        }
    } else {
        Row(
            Modifier.fillMaxWidth()
                .padding(vertical = Spacing.hairline),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            storageLabel()
            LocationField(
                value = set.storage ?: "",
                stock = storageUiState.stock.map { it.name },
                onValue = { actions.setSetLocation(setNumber, it) },
                // The rest of the row: at a fixed width, "No storage location" was
                // cut off, and on the tablet the field stood half as wide as the card.
                modifier = Modifier.padding(start = Spacing.large).weight(1f),
            )
        }
    }
}

/** Quantity stepper with a quiet tick per step. */
@Composable
private fun SetQuantityRow(set: SetView, actions: SetDetailActions) {
    // Quantity stepper, tied to set.quantity: the server can cap a decrease
    // and reports back the real quantity; without the link, the stepper would keep
    // its own assumption.
    var qty by remember(set.setNumber, set.quantity) { mutableIntStateOf(set.quantity) }
    // A quiet tick per step: the number changes without needing to look.
    val haptics = LocalHapticFeedback.current
    val tick = { haptics.performHapticFeedback(HapticFeedbackType.SegmentTick) }
    QuantityStepper(
        qty,
        onFewer = {
            if (qty > 1) {
                qty--
                tick()
                actions.changeQuantityBy(set.setNumber, -1)
            }
        },
        onMore = {
            qty++
            tick()
            actions.changeQuantityBy(set.setNumber, 1)
        }
    )
}

/**
 * Price alert — "let me know when this set falls below X". Its own card, because the alert belongs to the account, not
 * the set, and doesn't move with it on a move. Saved on typing after a quiet period (AlertInput.QUIET_MS, in the
 * ViewModel so it survives leaving): on the phone the focus change often never happens.
 */
internal fun LazyListScope.setDetailAlertSection(
    setNumber: String,
    alerts: List<PriceAlertView>,
    /** The account's currency: the server saves a threshold in it; a saved alert keeps the one it was set in. */
    currency: CurrencyCode,
    onSet: (setNumber: String, direction: AlertDirection, raw: String, condition: Condition) -> Unit,
    /** Off, where the list itself already has a margin (watchlist-item detail). */
    outerGap: Boolean = true,
    /** The overview of all alerts; null hides the link. */
    onAllAlerts: (() -> Unit)? = null,
) {
    item {
        // For WHICH condition the alert applies. New and used often sit
        // far apart; whoever is looking for a used copy had no way
        // to wait for it until now.
        var condition by rememberSaveable {
            mutableStateOf(ALERT_CONDITION_DEFAULT)
        }
        val alert = alerts.firstOrNull { it.condition == condition }
        SectionCard(title = stringResource(R.string.detail_alert), outerGap = outerGap) {
            // The condition switch only LOADING — it doesn't save. A switch
            // is the question "what's set for used?", not an input. If
            // it saved here, switching alone would already create an alert in the
            // new condition. That `alert` hangs on the condition above
            // takes care of this on its own via loading: the list carries both.
            SegmentChoice(
                options = listOf(
                    Condition.NEW to stringResource(R.string.condition_new),
                    Condition.USED to stringResource(R.string.condition_used)
                ),
                chosen = condition,
                onChoice = { condition = it },
            )
            Spacer(Modifier.height(Spacing.small))
            // Key is the alert itself: if one comes from the server (loaded
            // or just saved), the field should show it instead of keeping
            // the old text. An amount in another currency (set before the account's changed) only stands in the
            // row below: in the field it would be read, and with a new direction saved, as the account's currency.
            var direction by rememberSaveable(alert?.direction) {
                mutableStateOf(alert?.direction ?: AlertDirection.BELOW)
            }
            var threshold by rememberSaveable(alert?.threshold, alert?.currencyCode, currency) {
                val editable = alert?.takeIf { it.threshold.positive && it.currencyCode == currency }
                mutableStateOf(editable?.let { fmtInput(it.threshold) }.orEmpty())
            }

            // Segments instead of a picker field: exactly two options, both readable
            // without expanding. The direction only goes along if a threshold is given — otherwise
            // the call would amount to a delete.
            AlertDirectionChoice(
                chosen = direction,
                onChoice = { newValue ->
                    direction = newValue
                    if (threshold.isNotBlank()) onSet(setNumber, newValue, threshold, condition)
                },
            )
            // Below the chips at full width: next to them there was no room left at large font size.
            // Saved after the quiet period in the ViewModel (one call, not per keystroke); the
            // row below confirms what the server accepted.
            OutlinedTextField(
                value = threshold,
                onValueChange = { raw ->
                    val g = NumericInput.price(raw)
                    threshold = g
                    onSet(setNumber, direction, g, condition)
                },
                singleLine = true,
                label = { Text(stringResource(R.string.detail_alert_threshold, currency)) },
                supportingText = {
                    Text(
                        if (alert == null) {
                            stringResource(R.string.detail_alert_hint)
                        } // The marker says whether it's already been reported — otherwise you'd wonder why no more mail arrives.
                        else {
                            stringResource(
                                R.string.detail_alert_saved,
                                stringResource(
                                    if (alert.direction == AlertDirection.OVER) R.string.detail_alert_above else R.string.detail_alert_below
                                ),
                                fmtMoney(alert.threshold, alert.currencyCode),
                                stringResource(if (alert.triggered) R.string.detail_alert_fired else R.string.detail_alert_armed),
                            )
                        }
                    )
                },
                keyboardOptions = NumericInput.priceKeyboard(),
                shape = Shapes.field,
                modifier = Modifier.fillMaxWidth(),
            )
            if (onAllAlerts != null) CrossLink(stringResource(R.string.wanted_all_alerts), onAllAlerts)
        }
    }
}

// Buy and price comparison don't sit on the set detail: it shows a set you
// own; both buttons live in the catalog and watchlist-item detail. The fields
// stay in the model because the server sends them and the watchlist reads them.
