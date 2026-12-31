package ch.brickinventoryapp.collection.ui.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.collection.ui.WantedItemDetailUiState
import ch.brickinventoryapp.collection.ui.viewmodel.WantedListActions
import ch.brickinventoryapp.model.address.AddressRules
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.MemberView
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.WantedItemView
import ch.brickinventoryapp.model.util.resolveFullUrl
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.ui.StorageUiState
import ch.brickinventoryapp.ui.components.CatalogDetailRow
import ch.brickinventoryapp.ui.components.DetailTopAppBar
import ch.brickinventoryapp.ui.components.MessageHost
import ch.brickinventoryapp.ui.components.PartialLoadFailed
import ch.brickinventoryapp.ui.components.ProductImage
import ch.brickinventoryapp.ui.components.SectionTitle
import ch.brickinventoryapp.ui.components.WithTooltip
import ch.brickinventoryapp.ui.components.ZoomableImageDialog
import ch.brickinventoryapp.ui.components.rememberMessages
import ch.brickinventoryapp.ui.components.secondaryButtonBorder
import ch.brickinventoryapp.ui.components.secondaryButtonColors
import ch.brickinventoryapp.ui.components.withFont
import ch.brickinventoryapp.ui.theme.AppCard
import ch.brickinventoryapp.ui.theme.ReadingWidth
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.theme.centeredUntil
import ch.brickinventoryapp.ui.util.fmtDay
import ch.brickinventoryapp.ui.util.fmtInt
import ch.brickinventoryapp.ui.util.fmtMoney
import ch.brickinventoryapp.ui.util.openExtern
import ch.brickinventoryapp.uiinventory.ui.OwnerPicker
import ch.brickinventoryapp.uiinventory.ui.PriceChart
import ch.brickinventoryapp.uiinventory.ui.PriceLoadsRow
import ch.brickinventoryapp.uiinventory.ui.PriceSourceLine
import ch.brickinventoryapp.uistate.loading
import kotlinx.coroutines.launch

/**
 * A watchlist item's detail — the same rows in the same order as the set detail, minus what a watchlist item
 * doesn't have (purchase price, quantity, storage location, manuals; "added" here means "on the list since").
 * Market price and history are drawn by the same PriceChart().
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun WantedItemDetailScreen(
    view: WantedListState,
    actions: WantedListActions,
    setNumber: String,
    condition: Condition,
    imageLoader: coil3.ImageLoader,
    onBack: () -> Unit,
    /** From one item's alert to all of them (Settings → Preisalarme). */
    onOpenPriceAlerts: (() -> Unit)? = null,
    /** Which links may leave the app. */
    addresses: AddressRules,
) {
    val appState = view.appState
    val glance = view.glance
    // The STOCK of storage locations for the take-over dialog.
    val storageUiState = view.storageUiState
    val list    = view.list
    val detail   = view.detail
    val ctx = LocalContext.current
    // stringResource instead of ctx.getString in the callback: a context grabbed from
    // LocalContext delivers stale values after a config change (Lint
    // LocalContextGetResourceValueCall).
    val noAppText = stringResource(R.string.common_no_app_to_open)
    // The app's message host instead of Toast: stays readable until TalkBack is done, and the ViewModel's
    // messages appear here instead of waiting for the next tab.
    val messages = rememberMessages()
    val area = rememberCoroutineScope()
    // The same dialog as in the list, not a second one: quantity, purchase price
    // and condition must be the same form here.
    var openTakeover by rememberSaveable { mutableStateOf(false) }
    // Zoom as in the set and catalog detail and in the web app. rememberSaveable: whoever
    // rotates the phone while zoomed should stay in it.
    var openZoom by rememberSaveable { mutableStateOf(false) }

    val wantedItem = list.wantedItem.firstOrNull {
        it.setNumber == setNumber && it.condition == condition
    }

    // The watchlist item is gone (deleted or taken over) — then this
    // screen should be gone too, instead of showing a corpse.
    LeaveWhenGone(wantedItem == null, list.fetch.loading, list.wantedItem.isNotEmpty(), onBack)

    Scaffold(
        snackbarHost = { MessageHost(messages) },
        topBar = { WantedItemTopBar(wantedItem?.name ?: setNumber, wantedItem, actions, onBack) },
    ) { padding ->
        if (wantedItem == null) {
            Box(Modifier.fillMaxSize().padding(padding), Alignment.Center) { CircularProgressIndicator() }
            return@Scaffold
        }
        // Determine the address ONCE: the preview image and zoom would otherwise possibly
        // show two different images — and `resolveFullUrl` already
        // delivers the full resolution anyway (no thumb).
        val imageUrl = resolveFullUrl(
            appState.serverUrl,
            detail.catalog?.imageLocal ?: wantedItem.imageLocal,
            wantedItem.imageUrl
        )

        LazyColumn(
            Modifier.fillMaxSize().padding(padding),
            contentPadding = PaddingValues(Spacing.large),
            verticalArrangement = Arrangement.spacedBy(Spacing.medium),
        ) {
            item { WantedItemImage(imageUrl, wantedItem.name, imageLoader) { openZoom = true } }

            // The cards limit the width (as in the set detail), not every element within them.
            item { WantedItemFacts(wantedItem, detail, glance.householdMembers, actions) }

            // ── The price alert, editable ──
            //
            // The same section as in the set detail: the same entry in price_alerts under the same
            // key, and /sets/:sn/alert requires no ownership.
            setDetailAlertSection(
                wantedItem.setNumber,
                detail.priceAlerts,
                appState.currency,
                actions::setPriceAlert,
                outerGap = false,
                onAllAlerts = onOpenPriceAlerts
            )

            item { WantedItemMarket(wantedItem, detail, appState.currency, actions) }

            item {
                WantedItemLinks(wantedItem, detail, onTakeOver = { openTakeover = true }) { url ->
                    if (!openExtern(ctx, addresses.external(url))) {
                        area.launch { messages.showSnackbar(noAppText) }
                    }
                }
            }
        }
    }

    // Outside the scaffold, so the dialogs sit above everything — and with
    // `let`, because `wantedItem` is nullable again here: whoever deletes the
    // last entry elsewhere while the dialog is open shouldn't get a crash,
    // just nothing.
    if (openZoom) {
        wantedItem?.let { w ->
            // The same address as the image above, recalculated here because `wantedItem`
            // is nullable again outside the scaffold body. Drawn by
            // ui/components/ZoomableImageDialog.kt as in the set and catalog detail.
            resolveFullUrl(appState.serverUrl, detail.catalog?.imageLocal ?: w.imageLocal, w.imageUrl)?.let { zoomUrl ->
                ZoomableImageDialog(
                    imageUrl = zoomUrl,
                    contentDescription = w.name,
                    imageLoader = imageLoader,
                    onDismiss = { openZoom = false }
                )
            }
        }
    }

    if (openTakeover) wantedItem?.let { w -> WantedTakeover(w, storageUiState, actions) { openTakeover = false } }
}

/** The same header as the set, catalog and parts detail (DetailTopAppBar), with the delete button. */
@Composable
private fun WantedItemTopBar(title: String, wantedItem: WantedItemView?, actions: WantedListActions, onBack: () -> Unit) {
    DetailTopAppBar(
        title = title,
        onBack = onBack,
        // Without a confirmation as in the web app: a watchlist item isn't owned and is quickly
        // re-added. `let`, because the watchlist item up here is still nullable.
        actions = {
            wantedItem?.let { w ->
                WithTooltip(stringResource(R.string.wanted_remove)) {
                    IconButton(onClick = {
                        actions.deleteWantedItem(w.setNumber, w.condition, w.userId)
                    }) {
                        Icon(Icons.Default.Delete, stringResource(R.string.wanted_remove))
                    }
                }
            }
        },
    )
}

/** The set image; tapping opens the zoom — the same behavior as in the set and catalog detail. */
@Composable
private fun WantedItemImage(imageUrl: String?, name: String?, imageLoader: coil3.ImageLoader, onZoom: () -> Unit) {
    ProductImage(
        model = imageUrl,
        contentDescription = name,
        imageLoader = imageLoader,
        // As wide as the cards below it: on the tablet their edges did not line up.
        modifier = Modifier.centeredUntil(ReadingWidth.form).height(Spacing.huge * 5)
            .clip(MaterialTheme.shapes.medium)
            .clickable(
                enabled = imageUrl != null,
                onClickLabel = stringResource(R.string.cd_image_enlarge),
                role = Role.Button
            ) { onZoom() },
        fallbackSize = Spacing.huge * 2,
        imageBackground = true,
        innerGap = Spacing.medium,
    )
}

/** The same take-over dialog as in the list: quantity, purchase price and condition in the same form. */
@Composable
private fun WantedTakeover(w: WantedItemView, storageUiState: StorageUiState, actions: WantedListActions, onClose: () -> Unit) {
    AdoptionDialog(
        wantedItem = w,
        storageLocations = storageUiState.own.map { it.name },
        locationDefault = storageUiState.default?.name ?: "",
        onDismiss = onClose,
        onAdopt = { count, priceRaw, stateChoice, location ->
            actions.adoptWantedItem(
                w.setNumber,
                w.condition,
                w.userId,
                count,
                priceRaw,
                stateChoice,
                location
            )
            onClose()
        },
    )
}

/**
 * BrickLink and price comparison side by side, with spacing below them the
 * take-over: on top the paths outward, below the controls that change
 * something. If one address drops out, the other takes the whole row.
 */
@Composable
private fun WantedItemLinks(
    wantedItem: WantedItemView,
    detail: WantedItemDetailUiState,
    onTakeOver: () -> Unit,
    onOpenUrl: (String) -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.small)) {
        // BrickLink and price comparison side by side, with spacing below them the
        // take-over: on top the paths outward, below the controls that change
        // something. If one address drops out, the other takes the whole row.
        val addresses = listOfNotNull(
            detail.catalog?.bricklink?.url?.takeIf { it.isNotBlank() }
                ?.let { R.string.catalog_buy_bricklink to it },
            // The catalog delivers the same address, only with the name
            // in it ("LEGO 75192 Millennium Falcon" instead of just the
            // number). If it doesn't come back — 404 for a set that
            // rb_sets doesn't know — the watchlist item's own is ready.
            (detail.catalog?.priceComparisonUrl ?: wantedItem.priceComparisonUrl)
                ?.takeIf { it.isNotBlank() }
                ?.let { R.string.detail_compare to it },
        )
        val width = Modifier.fillMaxWidth()
        if (addresses.isNotEmpty()) {
            Row(
                width,
                horizontalArrangement = Arrangement.spacedBy(Spacing.small),
            ) {
                for ((label, url) in addresses) {
                    OutlinedButton(
                        onClick = { onOpenUrl(url) },
                        modifier = Modifier.weight(1f),
                        contentPadding = PaddingValues(
                            horizontal = Spacing.small,
                            vertical = Spacing.small
                        ),
                        colors = secondaryButtonColors(),
                        border = secondaryButtonBorder(),
                    ) {
                        // One step smaller, for the same reason as in the
                        // catalog detail: two buttons share the width of one.
                        Text(
                            stringResource(label),
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            style = MaterialTheme.typography.labelMedium
                        )
                    }
                }
            }
            Spacer(Modifier.height(Spacing.small))
        }

        Button(
            onClick = onTakeOver,
            modifier = width,
        ) {
            Icon(Icons.Default.Add, null, Modifier.size(withFont(18.dp)))
            Spacer(Modifier.width(Spacing.tiny))
            Text(stringResource(R.string.wanted_take))
        }
    }
}

/** Number, year, theme, parts, figures, condition and date of the item, and its owner. */
@Composable
private fun WantedItemFacts(
    wantedItem: WantedItemView,
    detail: WantedItemDetailUiState,
    members: List<MemberView>,
    actions: WantedListActions
) {
    AppCard(Modifier.centeredUntil(ReadingWidth.form)) {
        // With spacing between the rows as in the catalog detail: stacked tightly,
        // the card read as one block.
        Column(Modifier.padding(Spacing.medium), verticalArrangement = Arrangement.spacedBy(Spacing.small)) {
            // Only rows with a value: four dashes in a row only said
            // that the catalog doesn't know the set.
            CatalogDetailRow(stringResource(R.string.detail_set_number), wantedItem.setNumber)
            wantedItem.year?.let { CatalogDetailRow(stringResource(R.string.detail_year), it.toString()) }
            detail.catalog?.themeName?.let { CatalogDetailRow(stringResource(R.string.detail_theme), it) }
            (detail.catalog?.numParts ?: wantedItem.numParts)?.let {
                CatalogDetailRow(stringResource(R.string.detail_pieces), fmtInt(it))
            }
            detail.catalog?.minifigs?.let {
                CatalogDetailRow(stringResource(R.string.detail_minifigs), fmtInt(it))
            }
            CatalogDetailRow(
                stringResource(R.string.common_condition),
                stringResource(
                    if (wantedItem.condition == Condition.USED) {
                        R.string.condition_used
                    } else {
                        R.string.condition_new
                    }
                )
            )
            CatalogDetailRow(
                stringResource(R.string.wanted_since),
                fmtDay(wantedItem.createdAt) ?: "—"
            )

            // ── The owner, changeable ──
            //
            // The same picker as in the entry forms; on a single account
            // it hides itself.
            if (members.size > 1) {
                Spacer(Modifier.height(Spacing.small))
                OwnerPicker(
                    members = members,
                    selected = wantedItem.userId,
                    onSelect = {
                        actions.moveWantedItem(
                            wantedItem.setNumber,
                            wantedItem.condition,
                            wantedItem.userId,
                            it
                        )
                    },
                )
            }
        }
    }
}

/** Market prices from the price response and the history chart. */
@Composable
private fun WantedItemMarket(
    wantedItem: WantedItemView,
    detail: WantedItemDetailUiState,
    currency: CurrencyCode,
    actions: WantedListActions
) {
    val noPrice = stringResource(R.string.detail_price_none_yet)
    fun price(v: Money?) = if (v == null) noPrice else fmtMoney(v, currency)
    AppCard(Modifier.centeredUntil(ReadingWidth.form)) {
        Column(Modifier.padding(Spacing.medium)) {
            SectionTitle(stringResource(R.string.detail_section_market))
            Spacer(Modifier.height(Spacing.small))
            // From the PRICE response, not from the history: that
            // fetches fresh, the history only reads the cache.
            CatalogDetailRow(
                stringResource(R.string.condition_new),
                price(detail.prices?.current?.new?.avgPrice)
            )
            CatalogDetailRow(
                stringResource(R.string.condition_used),
                price(detail.prices?.current?.used?.avgPrice)
            )

            val chart = detail.history?.chart
            if (chart != null && chart.values.isNotEmpty()) {
                Spacer(Modifier.height(Spacing.small))
                PriceChart(chart, currency)
            } else if (detail.fetch.loading) {
                Spacer(Modifier.height(Spacing.small))
                PriceLoadsRow()
            }
            detail.history?.let { PriceSourceLine(it.priceService, it.olderPriceService) }
            PartialLoadFailed(detail.fetch, { actions.loadWantedItemDetail(wantedItem.setNumber) })
        }
    }
}

/** Goes back once the item is missing from a loaded, non-empty list. */
@Composable
private fun LeaveWhenGone(missing: Boolean, loading: Boolean, listFilled: Boolean, onBack: () -> Unit) {
    LaunchedEffect(missing, loading) {
        if (missing && !loading && listFilled) onBack()
    }
}
