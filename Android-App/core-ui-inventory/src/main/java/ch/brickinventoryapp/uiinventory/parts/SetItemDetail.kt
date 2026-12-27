package ch.brickinventoryapp.uiinventory.parts

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.ProvideTextStyle
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.model.domain.ComponentHeaderView
import ch.brickinventoryapp.model.domain.UsingSetView
import ch.brickinventoryapp.model.util.resolveFullUrlViaProxy
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.BackButton
import ch.brickinventoryapp.ui.components.DetailTopAppBar
import ch.brickinventoryapp.ui.components.ErrorMessage
import ch.brickinventoryapp.ui.components.ZoomableImageDialog
import ch.brickinventoryapp.ui.components.categoryTranslator
import ch.brickinventoryapp.ui.components.colorTranslator
import ch.brickinventoryapp.ui.components.partNameTranslator
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.util.rememberTileImageWithFallback
import ch.brickinventoryapp.uiinventory.ui.TableRow
import ch.brickinventoryapp.uiinventory.ui.quantityFromSet
import ch.brickinventoryapp.uistate.Load
import ch.brickinventoryapp.uistate.loading
import coil3.ImageLoader

/** A part or figure from sets as its detail shows it: [number], the [header] and the [sets] that use it. */
public class SetItemContent(
    public val number: String,
    public val fetch: Load<*>,
    public val header: ComponentHeaderView?,
    public val sets: List<UsingSetView>,
)

/**
 * Detail for a part / figure from a set: on the phone a sheet from the bottom ([asDialog]), next to the list the
 * pane with a close button. An image with zoom and the sets that use it, each opening its set detail. Owner and a
 * share's guest see it alike; only the owner has a [storage] row.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
public fun SetItemDetail(
    item: SetItemContent,
    imageLoader: ImageLoader,
    serverUrl: String,
    onClose: () -> Unit,
    onOpenSet: (String) -> Unit,
    asDialog: Boolean,
    storage: (@Composable (ComponentHeaderView) -> Unit)? = null,
) {
    val color = colorTranslator()
    // rememberSaveable, not remember: the opened zoom is a decision of the user and must survive a rotation.
    var showZoom by rememberSaveable { mutableStateOf(false) }
    val header = item.header
    // Full resolution via the server's proxy, so that no device talks to the CDN past the server.
    val image = header?.let { resolveFullUrlViaProxy(serverUrl, it.imageLocal, it.imageUrl) }
    val partNames = partNameTranslator()
    // Only a part has a colour (ComponentHeaderView); a figure's name stays as in the catalog.
    val title = header?.let { h -> h.name?.let { if (h.colorId != null) partNames(it) else it } } ?: item.number
    val content: @Composable () -> Unit = {
        Column(Modifier.fillMaxWidth()) {
            when {
                item.fetch.loading -> Box(Modifier.fillMaxWidth().padding(Spacing.veryLarge), Alignment.Center) {
                    CircularProgressIndicator(Modifier.size(28.dp))
                }
                item.fetch is Load.Failure -> ErrorMessage(item.fetch.message, style = LocalTextStyle.current)
                else -> SetItemBody(item, imageLoader, serverUrl, onClose, onOpenSet, storage) { showZoom = true }
            }
        }
    }
    SetItemFrame(
        asDialog,
        title,
        item.number + (header?.colorName?.let { " · " + color(it) } ?: ""),
        onClose,
        content
    )
    if (showZoom && image != null) ZoomableImageDialog(image, title, imageLoader) { showZoom = false }
}

/** A sheet over the list, or the pane next to it; close on the left as in every detail header. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun SetItemFrame(asDialog: Boolean, title: String, subtitle: String, close: () -> Unit, content: @Composable () -> Unit) {
    if (asDialog) {
        ModalBottomSheet(onDismissRequest = close) {
            Column(
                Modifier.padding(start = Spacing.large, end = Spacing.veryLarge, bottom = Spacing.veryLarge)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(Spacing.medium),
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    BackButton(close, close = true)
                    Box(Modifier.weight(1f)) {
                        ProvideTextStyle(MaterialTheme.typography.titleLarge) {
                            Column {
                                Text(title, fontWeight = FontWeight.SemiBold)
                                Text(
                                    subtitle,
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant
                                )
                            }
                        }
                    }
                }
                content()
            }
        }
    } else {
        Column(Modifier.fillMaxSize()) {
            DetailTopAppBar(title = title, subtitle = subtitle, onBack = close, close = true)
            Column(
                Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(Spacing.large),
                verticalArrangement = Arrangement.spacedBy(Spacing.medium),
            ) { content() }
        }
    }
}

/** Header with image and figures, the owner's storage row and the sets the item is in. */
@Composable
private fun SetItemBody(
    item: SetItemContent,
    imageLoader: ImageLoader,
    serverUrl: String,
    onClose: () -> Unit,
    onOpenSet: (String) -> Unit,
    storage: (@Composable (ComponentHeaderView) -> Unit)?,
    onZoom: () -> Unit,
) {
    val color = colorTranslator()
    val category = categoryTranslator()
    val header = item.header
    val image = header?.let { resolveFullUrlViaProxy(serverUrl, it.imageLocal, it.imageUrl) }
    val chips = buildList {
        add(stringResource(R.string.setitem_total_qty) to quantityFromSet(header?.totalQuantity ?: 0))
        header?.colorName?.let { add(stringResource(R.string.setitem_color) to color(it)) }
        header?.categoryName?.let { add(stringResource(R.string.setitem_category) to category(it)) }
        if (header?.isSpare == true) add(stringResource(R.string.parts_spare_tag) to "✓")
    }
    PartDetailHeader(image, imageLoader, header?.name, isPart = header?.colorId != null, chips, onZoom = onZoom)
    Spacer(Modifier.height(Spacing.small))
    if (header != null && storage != null) storage(header)
    Spacer(Modifier.height(Spacing.medium))
    Text(
        stringResource(R.string.setitem_used_in),
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        style = MaterialTheme.typography.bodyMedium
    )
    if (item.sets.isEmpty()) {
        Text(
            stringResource(R.string.setitem_used_in_none),
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            style = MaterialTheme.typography.bodySmall,
        )
    } else {
        UsedInSets(item.sets, serverUrl, imageLoader) { sn ->
            // Close first, then open: otherwise the sheet would lie over the set detail.
            onClose()
            onOpenSet(sn)
        }
    }
}

/**
 * The sets this item is in. LazyColumn with a height limit: a part can be stuck in dozens of
 * sets, and a sheet that grows beyond the screen edge can no longer be closed.
 */
@Composable
private fun UsedInSets(sets: List<UsingSetView>, serverUrl: String, imageLoader: ImageLoader, onOpenSet: (String) -> Unit) {
    val openLabel = stringResource(R.string.setitem_open_set)
    LazyColumn(Modifier.fillMaxWidth().heightIn(max = 220.dp)) {
        items(sets, key = { it.setNumber + "-" + it.ownerUserId }) { s ->
            val (imageUrl, onImageError) = rememberTileImageWithFallback(serverUrl, s.imageLocal, s.imageUrl)
            TableRow(
                imageUrl = imageUrl,
                number = s.setNumber,
                name = s.setName,
                quantity = s.quantity,
                imageLoader = imageLoader,
                onImageError = onImageError,
                // Without the label the screen reader would only read out the set number.
                onClickLabel = openLabel,
                onClick = { onOpenSet(s.setNumber) },
            )
        }
    }
}
