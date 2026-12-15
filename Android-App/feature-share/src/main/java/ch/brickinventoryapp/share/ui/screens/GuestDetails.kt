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
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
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
import ch.brickinventoryapp.dataapi.share.SharedWantedDetail
import ch.brickinventoryapp.model.address.AddressRules
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.UsageView
import ch.brickinventoryapp.model.util.resolveFullUrl
import ch.brickinventoryapp.model.util.resolveFullUrlViaProxy
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.share.ui.viewmodel.Loaded
import ch.brickinventoryapp.ui.components.CatalogDetailRow
import ch.brickinventoryapp.ui.components.DetailTopAppBar
import ch.brickinventoryapp.ui.components.LoadCircle
import ch.brickinventoryapp.ui.components.ProductImage
import ch.brickinventoryapp.ui.components.SectionTitle
import ch.brickinventoryapp.ui.components.ZoomableImageDialog
import ch.brickinventoryapp.ui.components.categoryTranslator
import ch.brickinventoryapp.ui.components.colorTranslator
import ch.brickinventoryapp.ui.components.secondaryButtonColors
import ch.brickinventoryapp.ui.components.secondaryButtonRand
import ch.brickinventoryapp.ui.theme.AppCard
import ch.brickinventoryapp.ui.theme.ReadingWidth
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.theme.centeredUntil
import ch.brickinventoryapp.ui.util.fmtInt
import ch.brickinventoryapp.ui.util.fmtMoney
import ch.brickinventoryapp.ui.util.fmtTag
import ch.brickinventoryapp.ui.util.openExtern
import ch.brickinventoryapp.ui.util.rememberTileImageWithFallback
import ch.brickinventoryapp.uiinventory.parts.PartDetailHeader
import ch.brickinventoryapp.uiinventory.ui.PriceChart
import ch.brickinventoryapp.uiinventory.ui.TableRow
import ch.brickinventoryapp.uiinventory.ui.quantityFromSet
import kotlinx.coroutines.launch

/**
 * A part or minifigure of a share as the owner's detail sheet shows it: the header with image, zoom and figures,
 * and the owner's sets that hold it, each opening its set detail. No storage field: a guest changes nothing.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
public fun GuestComponentScreen(
    usage: Loaded<UsageView>,
    number: String,
    env: GuestEnv,
    onOpenSet: (String) -> Unit,
    onRetry: () -> Unit,
    onBack: () -> Unit,
) {
    val header = usage.value?.header
    var zoom by rememberSaveable { mutableStateOf(false) }
    val image = header?.let { resolveFullUrlViaProxy(env.serverUrl, it.imageLocal, it.imageUrl) }
    Scaffold(topBar = { DetailTopAppBar(header?.name ?: number, onBack, subtitle = number, close = false) }) { inner ->
        val value = usage.value
        val failure = usage.failure
        when {
            value == null && failure != null -> AreaFailure(failure, onRetry)
            value == null -> LoadCircle(Modifier.padding(inner))
            else -> LazyColumn(
                Modifier.fillMaxSize().padding(inner).testTag("guest-component"),
                contentPadding = PaddingValues(Spacing.large),
                verticalArrangement = Arrangement.spacedBy(Spacing.small),
            ) {
                item(key = "header") {
                    val color = colorTranslator()
                    val category = categoryTranslator()
                    val chips = buildList {
                        add(stringResource(R.string.setitem_total_qty) to quantityFromSet(header?.totalQuantity ?: 0))
                        header?.colorName?.let { add(stringResource(R.string.setitem_color) to color(it)) }
                        header?.categoryName?.let { add(stringResource(R.string.setitem_category) to category(it)) }
                        if (header?.isSpare == true) add(stringResource(R.string.parts_spare_tag) to "✓")
                    }
                    PartDetailHeader(image, env.imageLoader, header?.name, chips, onZoom = { zoom = true })
                    Spacer(Modifier.height(Spacing.medium))
                    Text(
                        stringResource(R.string.setitem_used_in),
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        style = MaterialTheme.typography.bodyMedium,
                    )
                    if (value.sets.isEmpty()) {
                        Text(
                            stringResource(R.string.setitem_used_in_none),
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            style = MaterialTheme.typography.bodySmall,
                        )
                    }
                }
                items(value.sets, key = { it.setNumber }) { s ->
                    val (imageUrl, onImageError) = rememberTileImageWithFallback(env.serverUrl, s.imageLocal, s.imageUrl)
                    TableRow(
                        imageUrl = imageUrl,
                        number = s.setNumber,
                        name = s.setName,
                        quantity = s.quantity,
                        imageLoader = env.imageLoader,
                        onImageError = onImageError,
                        onClickLabel = stringResource(R.string.setitem_open_set),
                        onClick = { onOpenSet(s.setNumber) },
                    )
                }
            }
        }
    }
    if (zoom && image != null) ZoomableImageDialog(image, header.name, env.imageLoader) { zoom = false }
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
        topBar = { DetailTopAppBar(item?.name ?: setNumber, onBack, close = false) },
    ) { inner ->
        val failure = detail.failure
        when {
            item == null && failure != null -> AreaFailure(failure, onRetry)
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
private fun WantedFacts(detail: SharedWantedDetail, item: ch.brickinventoryapp.model.domain.WantedItemView) {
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
            CatalogDetailRow(stringResource(R.string.wanted_since), fmtTag(item.createdAt) ?: "—")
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
                border = secondaryButtonRand(),
            ) {
                Text(stringResource(label), maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.labelMedium)
            }
        }
    }
}
