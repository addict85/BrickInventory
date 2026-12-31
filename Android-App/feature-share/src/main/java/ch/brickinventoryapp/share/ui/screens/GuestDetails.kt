package ch.brickinventoryapp.share.ui.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import ch.brickinventoryapp.dataapi.share.SharedView
import ch.brickinventoryapp.dataapi.share.SharedWantedDetail
import ch.brickinventoryapp.model.address.AddressRules
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.ManualMinifigView
import ch.brickinventoryapp.model.domain.ManualPartView
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.WantedItemView
import ch.brickinventoryapp.model.util.resolveFullUrl
import ch.brickinventoryapp.model.util.resolveFullUrlViaProxy
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.share.ui.viewmodel.ComponentLoads
import ch.brickinventoryapp.share.ui.viewmodel.Loaded
import ch.brickinventoryapp.share.ui.viewmodel.ShareViewModel
import ch.brickinventoryapp.share.ui.viewmodel.WantedLoads
import ch.brickinventoryapp.ui.components.CatalogDetailRow
import ch.brickinventoryapp.ui.components.DetailTopAppBar
import ch.brickinventoryapp.ui.components.LoadCircle
import ch.brickinventoryapp.ui.components.PrivacyShield
import ch.brickinventoryapp.ui.components.ProductImage
import ch.brickinventoryapp.ui.components.SectionTitle
import ch.brickinventoryapp.ui.components.ZoomableImageDialog
import ch.brickinventoryapp.ui.components.colorTranslator
import ch.brickinventoryapp.ui.components.partNameTranslator
import ch.brickinventoryapp.ui.components.secondaryButtonBorder
import ch.brickinventoryapp.ui.components.secondaryButtonColors
import ch.brickinventoryapp.ui.theme.AppCard
import ch.brickinventoryapp.ui.theme.LocalAccentSurfaces
import ch.brickinventoryapp.ui.theme.ReadingWidth
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.theme.centeredUntil
import ch.brickinventoryapp.ui.util.fmtDay
import ch.brickinventoryapp.ui.util.fmtInt
import ch.brickinventoryapp.ui.util.fmtMoney
import ch.brickinventoryapp.ui.util.openExtern
import ch.brickinventoryapp.uiinventory.parts.ManualItemFacts
import ch.brickinventoryapp.uiinventory.parts.ManualItemHeader
import ch.brickinventoryapp.uiinventory.parts.ManualValueTiles
import ch.brickinventoryapp.uiinventory.parts.SetItemContent
import ch.brickinventoryapp.uiinventory.parts.SetItemDetail
import ch.brickinventoryapp.uiinventory.ui.DetailRow2
import ch.brickinventoryapp.uiinventory.ui.PriceChart
import ch.brickinventoryapp.uiinventory.ui.PriceSourceLine
import ch.brickinventoryapp.uiinventory.ui.SectionCard
import ch.brickinventoryapp.uistate.Load
import kotlinx.coroutines.launch

/** A part or figure from sets of a share as the owner's sheet (phone) or pane (wide window) shows it, without storage. */
@Composable
internal fun GuestSetItem(loads: ComponentLoads, env: GuestEnv, asDialog: Boolean, onClose: () -> Unit, onOpenSet: (String) -> Unit) {
    val usage by loads.usage.collectAsStateWithLifecycle()
    val failure = usage.failure
    val fetch: Load<Unit> = when {
        usage.value != null -> Load.Data(Unit)
        failure != null -> failure.asLoad()
        else -> Load.Loading
    }
    SetItemDetail(
        SetItemContent(loads.number, fetch, usage.value?.header, usage.value?.sets.orEmpty()),
        env.imageLoader,
        env.serverUrl,
        onClose = onClose,
        onOpenSet = onOpenSet,
        asDialog = asDialog,
    )
}

/** A manual entry's page (phone): the entry from the share's single parts ([colorId] set) or figures. */
@Composable
public fun GuestManualRoute(vm: ShareViewModel, number: String, colorId: Int?, env: GuestEnv, onBack: () -> Unit) {
    LaunchedEffect(colorId) { vm.prepare(if (colorId == null) SharedView.MINIFIGS else SharedView.PARTS) }
    if (colorId == null) {
        val manual by vm.minifigs.manual.state.collectAsStateWithLifecycle()
        GuestManualScreen(null, manual.value?.rows?.firstOrNull { it.figNumber == number }, number, env, onBack)
    } else {
        val manual by vm.parts.manual.state.collectAsStateWithLifecycle()
        GuestManualScreen(manual.value?.rows?.firstOrNull { it.partNumber == number && it.colorId == colorId }, null, number, env, onBack)
    }
}

/**
 * A manually entered part ([part]) or figure ([fig]) of a share as the owner's detail shows it: header, value tiles
 * and the entry's quantity and colour. No quantity stepper, storage, purchases editor or delete.
 */
@Composable
public fun GuestManualScreen(part: ManualPartView?, fig: ManualMinifigView?, number: String, env: GuestEnv, onBack: () -> Unit) {
    // The owner's purchase prices: no screenshot or recording, as in the owner's own app.
    PrivacyShield()
    val isFig = fig != null
    val name = fig?.figName ?: part?.partName ?: number
    val title = if (isFig) name else partNameTranslator()(name)
    val imageUrl = resolveFullUrlViaProxy(env.serverUrl, fig?.imageLocal ?: part?.imageLocal, fig?.imageUrl ?: part?.imageUrl)
    var zoom by rememberSaveable { mutableStateOf(false) }
    val accent = LocalAccentSurfaces.current
    Scaffold(
        topBar = {
            DetailTopAppBar(
                title = title,
                onBack = onBack,
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = accent.detailBar,
                    titleContentColor = accent.onDetailBar,
                    navigationIconContentColor = accent.onDetailBar,
                    actionIconContentColor = accent.onDetailBar,
                ),
            )
        },
        containerColor = MaterialTheme.colorScheme.surfaceContainerLow,
    ) { padding ->
        LazyColumn(
            Modifier.fillMaxSize().padding(padding).testTag("guest-manual"),
            contentPadding = PaddingValues(bottom = Spacing.veryLarge),
        ) {
            item {
                ManualItemHeader(ManualItemFacts(isFig, number, name, part?.colorName, fig?.blFigNumber), imageUrl, env.imageLoader) {
                    zoom = true
                }
            }
            item { GuestManualTiles(part, fig, env) }
            item {
                SectionCard(title = stringResource(R.string.detail_section_item)) {
                    DetailRow2(
                        stringResource(R.string.common_quantity),
                        stringResource(R.string.gallery_quantity_badge, fig?.quantity ?: part?.quantity ?: 1)
                    )
                    part?.colorName?.let { DetailRow2(stringResource(R.string.detail_color), colorTranslator()(it)) }
                }
            }
        }
    }
    if (zoom && imageUrl != null) ZoomableImageDialog(imageUrl, title, env.imageLoader) { zoom = false }
}

/** The owner's tiles of a manual entry, in the order his tile reads the purchase price. */
@Composable
private fun GuestManualTiles(part: ManualPartView?, fig: ManualMinifigView?, env: GuestEnv) {
    val purchase = if (fig != null) {
        fig.avgPurchasePrice ?: fig.unitPrice ?: fig.purchasePrice
    } else {
        part?.avgPurchasePrice ?: part?.unitPrice ?: part?.purchasePrice
    }
    ManualValueTiles(fig?.avgPrice ?: part?.avgPrice, purchase, fig?.pnlPercent ?: part?.pnlPercent, env.currency)
}

/** A wishlist entry from its [loads]: a page of its own on the phone, the pane next to the list on a wide window. */
@Composable
public fun GuestWantedRoute(loads: WantedLoads, condition: Condition, env: GuestEnv, addresses: AddressRules, onBack: () -> Unit) {
    val detail by loads.detail.collectAsStateWithLifecycle()
    GuestWantedScreen(detail, loads.setNumber, condition, env, addresses, loads::retry, onBack)
}

/**
 * One set of the owner's wishlist as the owner's wishlist detail shows it: image with zoom, the facts, the market
 * prices with the history, BrickLink and price comparison. No price alert, owner change, take-over or delete.
 */
@Composable
public fun GuestWantedScreen(
    detail: Loaded<SharedWantedDetail>,
    setNumber: String,
    condition: Condition,
    env: GuestEnv,
    addresses: AddressRules,
    onRetry: () -> Unit,
    onBack: () -> Unit,
) {
    val value = detail.value
    val item = value?.items?.firstOrNull { it.condition == condition } ?: value?.items?.firstOrNull()
    val snackbar = remember { SnackbarHostState() }
    val scope = rememberCoroutineScope()
    val ctx = LocalContext.current
    val noApp = stringResource(R.string.common_no_app_to_open)
    var zoom by rememberSaveable { mutableStateOf(false) }
    val imageUrl = item?.let { resolveFullUrl(env.serverUrl, it.imageLocal, it.imageUrl) }
    Scaffold(
        snackbarHost = { SnackbarHost(snackbar) },
        topBar = { DetailTopAppBar(item?.name ?: setNumber, onBack) },
    ) { inner ->
        val failure = detail.failure
        when {
            item == null && failure != null -> AreaFailure(failure, onRetry, Modifier.padding(inner))
            item == null || value == null -> LoadCircle(Modifier.padding(inner))
            else -> LazyColumn(
                Modifier.fillMaxSize().padding(inner).testTag("guest-wanted-detail"),
                contentPadding = PaddingValues(Spacing.large),
                verticalArrangement = Arrangement.spacedBy(Spacing.medium),
            ) {
                item(key = "image") {
                    ProductImage(
                        model = imageUrl,
                        contentDescription = item.name,
                        imageLoader = env.imageLoader,
                        modifier = Modifier.centeredUntil(ReadingWidth.form).height(Spacing.huge * IMAGE_STEPS)
                            .clip(MaterialTheme.shapes.medium)
                            .clickable(
                                enabled = imageUrl != null,
                                onClickLabel = stringResource(R.string.cd_image_enlarge),
                                role = Role.Button
                            ) {
                                zoom = true
                            },
                        fallbackSize = Spacing.huge * 2,
                        imageBackground = true,
                        innerGap = Spacing.medium,
                    )
                }
                item(key = "facts") { WantedFacts(value, item) }
                item(key = "market") { WantedMarket(value) }
                item(key = "links") {
                    WantedLinks(value, item.priceComparisonUrl) { url ->
                        if (!openExtern(ctx, addresses.external(url))) scope.launch { snackbar.showSnackbar(noApp) }
                    }
                }
            }
        }
    }
    if (zoom && imageUrl != null) ZoomableImageDialog(imageUrl, item.name, env.imageLoader) { zoom = false }
}

private const val IMAGE_STEPS = 5

@Composable
private fun WantedFacts(detail: SharedWantedDetail, item: WantedItemView) {
    val catalog = detail.catalog
    AppCard(Modifier.centeredUntil(ReadingWidth.form)) {
        Column(Modifier.padding(Spacing.medium), verticalArrangement = Arrangement.spacedBy(Spacing.small)) {
            CatalogDetailRow(stringResource(R.string.detail_set_number), item.setNumber)
            item.year?.let { CatalogDetailRow(stringResource(R.string.detail_year), it.toString()) }
            catalog?.themeName?.let { CatalogDetailRow(stringResource(R.string.detail_theme), it) }
            (catalog?.numParts ?: item.numParts)?.let { CatalogDetailRow(stringResource(R.string.detail_pieces), fmtInt(it)) }
            catalog?.minifigs?.let { CatalogDetailRow(stringResource(R.string.detail_minifigs), fmtInt(it)) }
            CatalogDetailRow(
                stringResource(R.string.common_condition),
                stringResource(if (item.condition == Condition.USED) R.string.condition_used else R.string.condition_new),
            )
            CatalogDetailRow(stringResource(R.string.wanted_since), fmtDay(item.createdAt) ?: "—")
        }
    }
}

/** Market price per condition and the history, from the one answer the guest route gives. */
@Composable
private fun WantedMarket(detail: SharedWantedDetail) {
    val history = detail.history
    val currency = history.currency
    val noPrice = stringResource(R.string.detail_price_none_yet)
    fun price(v: Money?) = if (v == null) noPrice else fmtMoney(v, currency)
    AppCard(Modifier.centeredUntil(ReadingWidth.form)) {
        Column(Modifier.padding(Spacing.medium)) {
            SectionTitle(stringResource(R.string.detail_section_market))
            Spacer(Modifier.height(Spacing.small))
            CatalogDetailRow(stringResource(R.string.condition_new), price(history.byCondition.new?.marketPrice))
            CatalogDetailRow(stringResource(R.string.condition_used), price(history.byCondition.used?.marketPrice))
            if (history.chart.values.isNotEmpty()) {
                Spacer(Modifier.height(Spacing.small))
                PriceChart(history.chart, currency)
            }
            PriceSourceLine(history.priceService, history.olderPriceService)
        }
    }
}

/** BrickLink and the price comparison side by side, as the owner's detail; the take-over below them is the owner's. */
@Composable
private fun WantedLinks(detail: SharedWantedDetail, ownComparison: String?, onOpenUrl: (String) -> Unit) {
    val links = listOfNotNull(
        detail.catalog?.bricklinkUrl?.takeIf { it.isNotBlank() }?.let { R.string.catalog_buy_bricklink to it },
        (detail.catalog?.priceComparisonUrl ?: ownComparison)?.takeIf { it.isNotBlank() }?.let { R.string.detail_compare to it },
    )
    if (links.isEmpty()) return
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Spacing.small)) {
        for ((label, url) in links) {
            OutlinedButton(
                onClick = { onOpenUrl(url) },
                modifier = Modifier.weight(1f),
                contentPadding = PaddingValues(horizontal = Spacing.small, vertical = Spacing.small),
                colors = secondaryButtonColors(),
                border = secondaryButtonBorder(),
            ) {
                Text(stringResource(label), maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.labelMedium)
            }
        }
    }
}
