package ch.brickinventoryapp.catalog.ui.screens

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.OpenInNew
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Bookmark
import androidx.compose.material.icons.filled.BookmarkAdd
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.ShoppingCart
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.catalog.ui.WantedRequest
import ch.brickinventoryapp.model.address.AddressRules
import ch.brickinventoryapp.model.address.BrickLinkUrls
import ch.brickinventoryapp.model.domain.AlertDirection
import ch.brickinventoryapp.model.domain.CatalogDetailView
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.EntryRequest
import ch.brickinventoryapp.model.domain.MemberView
import ch.brickinventoryapp.model.domain.WantedItemView
import ch.brickinventoryapp.model.util.resolveFullUrl
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.CatalogDetailRow
import ch.brickinventoryapp.ui.components.DetailTopAppBar
import ch.brickinventoryapp.ui.components.ErrorHint
import ch.brickinventoryapp.ui.components.LoadCircle
import ch.brickinventoryapp.ui.components.MessageHost
import ch.brickinventoryapp.ui.components.ProductImage
import ch.brickinventoryapp.ui.components.StateHint
import ch.brickinventoryapp.ui.components.ZoomableImageDialog
import ch.brickinventoryapp.ui.components.movementReduced
import ch.brickinventoryapp.ui.components.rememberMessages
import ch.brickinventoryapp.ui.components.secondaryButtonBorder
import ch.brickinventoryapp.ui.components.secondaryButtonColors
import ch.brickinventoryapp.ui.components.withFont
import ch.brickinventoryapp.ui.sentence
import ch.brickinventoryapp.ui.theme.ReadingWidth
import ch.brickinventoryapp.ui.theme.Shapes
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.twoColumn
import ch.brickinventoryapp.ui.util.fmtInt
import ch.brickinventoryapp.ui.util.fmtMoney
import ch.brickinventoryapp.ui.util.openExtern
import ch.brickinventoryapp.uistate.Load
import ch.brickinventoryapp.uistate.dataOrNull
import coil3.ImageLoader
import coil3.request.ImageRequest
import coil3.request.crossfade
import kotlinx.coroutines.launch

/** What the catalog detail can trigger; every action does nothing unless overridden (preview, test). */
public interface CatalogDetailActions {
    /** Fetch the set anew after a failure; the first fetch starts with observing the state. */
    public fun retry(): Unit = Unit
    public fun addToGallery(request: EntryRequest): Unit = Unit

    /** Add to watchlist; the target account as in the entry dialog and the web app (cat-m-owner). */
    public fun addWanted(request: WantedRequest): Unit = Unit
    public fun openInGallery(setNumber: String): Unit = Unit
    public fun back(): Unit = Unit

    /** Open the watchlist item — set number and condition. */
    public fun openWantedItem(setNumber: String, condition: Condition): Unit = Unit
}

/**
 * Catalog detail: image, metadata (year, theme, parts, minifigures) and
 * "Add to gallery" button with a quantity/price/condition dialog.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
public fun CatalogDetailScreen(
    setNumber: String,
    /** An error stands with "Try again" instead of the spinner. */
    loaded: Load<CatalogDetailView>,
    imageLoader: ImageLoader,
    serverUrl: String,
    actions: CatalogDetailActions,
    defaultCondition: Condition = Condition.NEW,
    /** Household members — the account picker hides itself without them. */
    householdMembers: List<MemberView> = emptyList(),
    /** Stock of storage locations for the entry dialog. */
    storageLocations: List<String> = emptyList(),
    /** The preselected storage location (star in settings). Empty means: no default. */
    locationDefault: String = "",
    /** The watchlist item for this set, if it's already on the watchlist. */
    wanted: WantedItemView? = null,
    /** Opened from a catalog card's plus: the add dialog is open from the start. */
    startAdding: Boolean = false,
    /** Which links may leave the app (price comparison); the route passes core-network's rules. */
    addresses: AddressRules,
) {
    val detail = loaded.dataOrNull()
    var open by rememberSaveable { mutableStateOf(if (startAdding) CatalogDialog.ADD else null) }
    val ctx = LocalContext.current
    // `stringResource` instead of `ctx.getString` in the callback: a context grabbed from
    // LocalContext.current can deliver stale values after a config change (language, dark mode,
    // rotation) (Lint: LocalContextGetResourceValueCall). In
    // the composition, Compose re-evaluates it on a change.
    val noAppText = stringResource(R.string.common_no_app_to_open)
    // The app's message host instead of Toast: stays readable until TalkBack is done, and the ViewModel's
    // messages appear here instead of waiting for the next tab.
    val messages = rememberMessages()
    val area = rememberCoroutineScope()

    val roles = rememberScrollState()

    Scaffold(
        snackbarHost = { MessageHost(messages) },
        // The name sits in the bar as in the set detail (DetailTopAppBar), not only in the content.
        topBar = { DetailTopAppBar(title = detail?.name ?: setNumber, onBack = actions::back) }
    ) { padding ->
        when {
            loaded is Load.Failure -> StateHint(Modifier.padding(padding)) {
                ErrorHint(loaded.message.sentence(), actions::retry, loaded.kind, loaded.action)
            }
            detail == null -> LoadCircle(Modifier.padding(padding))
            else -> CatalogDetailContent(
                detail,
                serverUrl,
                imageLoader,
                wanted,
                roles,
                Modifier.padding(padding),
                DetailEvents(
                    onZoom = { open = CatalogDialog.ZOOM },
                    onRemember = {
                        if (wanted != null) actions.openWantedItem(wanted.setNumber, wanted.condition) else open = CatalogDialog.WISH
                    },
                    captureOn = { open = CatalogDialog.ADD },
                    onOpenInGallery = actions::openInGallery,
                    onBrickLink = { url ->
                        // Don't swallow silently: with no browser present, otherwise nothing would happen.
                        if (!openExtern(ctx, addresses.external(url))) {
                            area.launch { messages.showSnackbar(noAppText) }
                        }
                    },
                ),
            )
        }
    }

    CatalogDetailDialogs(
        detail = detail,
        open = open,
        choices = EntryChoices(defaultCondition, householdMembers, storageLocations, locationDefault),
        serverUrl = serverUrl,
        imageLoader = imageLoader,
        actions = actions,
        onClose = { open = null },
    )
}

/** Which of the detail's dialogs is open: watchlist, add or image zoom. */
private enum class CatalogDialog { WISH, ADD, ZOOM }

/** What the entry dialogs preselect and offer. */
private class EntryChoices(
    val defaultCondition: Condition,
    val householdMembers: List<MemberView>,
    val storageLocations: List<String>,
    val locationDefault: String,
)

/** The taps of the detail content. */
private class DetailEvents(
    val onZoom: () -> Unit,
    val onRemember: () -> Unit,
    val captureOn: () -> Unit,
    val onOpenInGallery: (String) -> Unit,
    val onBrickLink: (String) -> Unit,
)

/** Image and details; two columns from "expanded" on. */
@Composable
private fun CatalogDetailContent(
    detail: CatalogDetailView,
    serverUrl: String,
    imageLoader: ImageLoader,
    wanted: WantedItemView?,
    roles: ScrollState,
    modifier: Modifier,
    events: DetailEvents,
) {
    val ctx = LocalContext.current
    BoxWithConstraints(modifier.fillMaxSize()) {
        // Via the server proxy — full resolution; the downloaded file takes
        // priority, the same server check as in the catalog list.
        val fullUrl = remember(detail.setNumber, serverUrl) {
            resolveFullUrl(serverUrl, detail.imageLocal, detail.imageUrl)
        }
        // Tapping opens the zoom as in the set detail. White image background, muted
        // in the dark — like the set detail, instead of a glaring surface.
        val image: @Composable (Modifier) -> Unit = { m ->
            ProductImage(
                model = fullUrl?.let { ImageRequest.Builder(ctx).data(it).crossfade(!movementReduced()).build() },
                imageLoader = imageLoader,
                contentDescription = detail.name,
                modifier = m.clip(Shapes.card)
                    .clickable(
                        enabled = fullUrl != null,
                        onClickLabel = stringResource(R.string.cd_image_enlarge),
                        role = Role.Button
                    ) { events.onZoom() },
                contentScale = androidx.compose.ui.layout.ContentScale.Fit,
                fallbackSize = 64.dp,
                imageBackground = true,
                innerGap = Spacing.medium,
            )
        }
        val info: @Composable ColumnScope.() -> Unit = {
            CatalogDetails(
                detail = detail,
                wanted = wanted,
                onRemember = events.onRemember,
                captureOn = events.captureOn,
                onOpenInGallery = events.onOpenInGallery,
                onBrickLink = events.onBrickLink,
            )
        }
        // Two columns from "expanded" on, like the set detail: image left, details and
        // actions right. Single-column, the table and buttons ran across the whole
        // tablet width, "Year" stood an arm's length from "2022".
        if (twoColumn(maxWidth.value)) {
            Row(
                Modifier.fillMaxSize().padding(horizontal = Spacing.large),
                horizontalArrangement = Arrangement.spacedBy(Spacing.veryLarge)
            ) {
                Box(
                    Modifier.weight(1f).fillMaxHeight().padding(vertical = Spacing.large),
                    contentAlignment = Alignment.TopCenter
                ) {
                    image(Modifier.widthIn(max = IMAGE_AT_MOST).fillMaxWidth().aspectRatio(IMAGE_RATIO))
                }
                Column(
                    Modifier.weight(1f).fillMaxHeight().verticalScroll(roles).padding(vertical = Spacing.large),
                    verticalArrangement = Arrangement.spacedBy(Spacing.medium),
                ) { info() }
            }
        } else {
            Column(
                Modifier.fillMaxSize().verticalScroll(roles).padding(Spacing.large),
                verticalArrangement = Arrangement.spacedBy(Spacing.medium),
            ) {
                image(Modifier.fillMaxWidth().height(220.dp))
                info()
            }
        }
    }
}

/** Watchlist, add and zoom of the catalog detail; [onClose] closes whatever is open. */
@Composable
private fun CatalogDetailDialogs(
    detail: CatalogDetailView?,
    open: CatalogDialog?,
    choices: EntryChoices,
    serverUrl: String,
    imageLoader: ImageLoader,
    actions: CatalogDetailActions,
    onClose: () -> Unit,
) {
    if (open == CatalogDialog.WISH && detail != null) {
        WantedItemDialog(
            setName = detail.name ?: detail.setNumber,
            defaultCondition = choices.defaultCondition,
            householdMembers = choices.householdMembers,
            onDismiss = onClose,
            onWish = { condition, direction, threshold, account ->
                actions.addWanted(WantedRequest(detail.setNumber, condition, direction, threshold, account))
                onClose()
            },
        )
    }

    if (open == CatalogDialog.ADD && detail != null) {
        CatalogAddDialog(
            setName = detail.name ?: detail.setNumber,
            defaultCondition = choices.defaultCondition,
            householdMembers = choices.householdMembers,
            storageLocations = choices.storageLocations,
            locationDefault = choices.locationDefault,
            onDismiss = onClose,
            onAdd = { request ->
                onClose()
                actions.addToGallery(request.copy(setNumber = detail.setNumber))
            }
        )
    }

    if (open == CatalogDialog.ZOOM) {
        // The same address as the preview image above: resolveFullUrl() already
        // delivers the full resolution (no thumb) — a second call with
        // different values would only drift apart.
        val zoomUrl = resolveFullUrl(serverUrl, detail?.imageLocal, detail?.imageUrl)
        if (zoomUrl != null) {
            ZoomableImageDialog(
                imageUrl = zoomUrl,
                contentDescription = detail?.name,
                imageLoader = imageLoader,
                onDismiss = onClose
            )
        }
    }
}

/** Aspect ratio of set images; on the tablet the image has its own column this way. */
private const val IMAGE_RATIO = 4f / 3f

/** Larger than the source, a set image only gets blurry; next to it there's room for the details. */
private val IMAGE_AT_MOST = 480.dp

/** The set's details as a table, with ownership and the watchlist item, when they exist. */
@Composable
private fun CatalogTable(detail: CatalogDetailView, wanted: WantedItemView?) {
    Card(
        shape = Shapes.card,
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainerHigh)
    ) {
        Column(Modifier.padding(Spacing.edge), verticalArrangement = Arrangement.spacedBy(Spacing.small)) {
            CatalogDetailRow(stringResource(R.string.catalog_detail_year),   detail.year?.toString() ?: "—")
            CatalogDetailRow(stringResource(R.string.catalog_detail_theme),  detail.themeName ?: "—")
            CatalogDetailRow(stringResource(R.string.catalog_detail_parts),  detail.numParts?.takeIf { it > 0 }?.let { fmtInt(it) } ?: "—")
            CatalogDetailRow(stringResource(R.string.catalog_detail_minifigs), if (detail.minifigs > 0) detail.minifigs.toString() else "—")
            if (detail.owned) {
                CatalogDetailRow(stringResource(R.string.catalog_owned), "✓ ×${detail.ownedQuantity}")
            }
            // If the set is already on the watchlist, the table says so — with condition and alert.
            if (wanted != null) CatalogDetailRow(stringResource(R.string.catalog_on_wanted_list), wantedItemText(wanted))
        }
    }
}

/**
 * Number, details and actions; the name sits in the bar. The app's own actions
 * first (add, watchlist), the path outward as a text button with an arrow below:
 * above them it would look like the main action.
 */
@Composable
private fun ColumnScope.CatalogDetails(
    detail: CatalogDetailView,
    wanted: WantedItemView?,
    onRemember: () -> Unit,
    captureOn: () -> Unit,
    onOpenInGallery: (String) -> Unit,
    onBrickLink: (String) -> Unit,
) {
    // Not tappable, hence not in the color of links and buttons.
    Text(
        detail.setNumber,
        fontFamily = FontFamily.Monospace,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        fontWeight = FontWeight.SemiBold,
        style = MaterialTheme.typography.bodyMedium
    )

    CatalogTable(detail, wanted)

    // Stacked at full width as in the watchlist-item detail: side by side,
    // "Add to collection" was already truncated at normal font size. Adding is the
    // more frequent action and sits on top, filled, watchlisting below, outlined.
    // At most control width: on the tablet the buttons otherwise ran across the whole column.
    val button = Modifier.widthIn(max = ReadingWidth.controls).fillMaxWidth()
    Button(onClick = captureOn, modifier = button) {
        Icon(Icons.Default.Add, null, Modifier.size(withFont(18.dp)))
        Spacer(Modifier.width(Spacing.small))
        Text(
            stringResource(if (detail.owned) R.string.catalog_add_again else R.string.catalog_add_to_gallery),
            textAlign = TextAlign.Center
        )
    }
    // Watchlisted: go to the watchlist item instead of watchlisting a second time.
    OutlinedButton(onClick = onRemember, modifier = button, colors = secondaryButtonColors(), border = secondaryButtonBorder()) {
        Icon(if (wanted != null) Icons.Default.Bookmark else Icons.Default.BookmarkAdd, null, Modifier.size(withFont(18.dp)))
        Spacer(Modifier.width(Spacing.small))
        Text(
            stringResource(if (wanted != null) R.string.catalog_wanted_item_open else R.string.wanted_add_submit),
            textAlign = TextAlign.Center
        )
    }
    if (detail.owned) {
        OutlinedButton(onClick = {
            onOpenInGallery(detail.setNumber)
        }, modifier = button, colors = secondaryButtonColors(), border = secondaryButtonBorder()) {
            Icon(Icons.Default.Check, null, Modifier.size(withFont(18.dp)))
            Spacer(Modifier.width(Spacing.small))
            Text(stringResource(R.string.catalog_open_in_gallery))
        }
    }

    // The buy URL comes ready-made from the server — for gear and books the parameters and
    // number would differ from sets; the fallback stays for older servers. For
    // collectible minifigures the server delivers a search URL and exact = false.
    val bl = detail.bricklink
    val blUrl = bl?.url ?: BrickLinkUrls.searchFor(detail.setNumber)
    val blLabel = if (bl != null && !bl.exact) R.string.catalog_search_bricklink else R.string.catalog_buy_bricklink
    // Same shape as the buttons above, not a TextButton: it stood out as a plain link instead
    // of a third action of equal weight.
    OutlinedButton(
        onClick = { onBrickLink(blUrl) },
        modifier = button,
        colors = secondaryButtonColors(),
        border = secondaryButtonBorder(),
    ) {
        Icon(Icons.Default.ShoppingCart, null, Modifier.size(withFont(18.dp)))
        Spacer(Modifier.width(Spacing.small))
        Text(stringResource(blLabel))
        Spacer(Modifier.width(Spacing.tiny))
        Icon(Icons.AutoMirrored.Filled.OpenInNew, null, Modifier.size(withFont(16.dp)))
    }
}

/** "New, alert below CHF 349.00" — condition and alert of a watchlist item in one line. */
@Composable
private fun wantedItemText(m: WantedItemView): String {
    val condition = stringResource(if (m.condition == Condition.USED) R.string.condition_used else R.string.condition_new)
    val alert = m.alert?.let { a ->
        stringResource(
            if (a.direction == AlertDirection.OVER) R.string.wanted_alert_above else R.string.wanted_alert_below,
            fmtMoney(a.threshold, m.currency)
        )
    }
    return listOfNotNull(condition, alert).joinToString(", ")
}
