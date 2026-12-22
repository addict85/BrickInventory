package ch.brickinventoryapp.parts.ui.dialogs

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.model.domain.ComponentHeaderView
import ch.brickinventoryapp.parts.ui.SetItemUiState
import ch.brickinventoryapp.parts.ui.viewmodel.SetItemActions
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.ui.StorageUiState
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.uiinventory.parts.SetItemContent
import ch.brickinventoryapp.uiinventory.parts.SetItemDetail
import ch.brickinventoryapp.uiinventory.ui.LocationField
import coil3.ImageLoader

/**
 * Detail for a part / figure from a set, on the phone as a sheet from the bottom: a sheet instead of a dialog,
 * because storage location and list need room and swiping down closes it as everywhere else.
 */
@Composable
internal fun SetItemDetailDialog(
    uiState: SetItemUiState,
    storageUiState: StorageUiState,
    actions: SetItemActions,
    imageLoader: ImageLoader,
    serverUrl: String,
    onOpenSet: (String) -> Unit,
) {
    SetItemOf(uiState, storageUiState, actions, imageLoader, serverUrl, onOpenSet, asDialog = true)
}

/** The same detail as the right half next to the list (tablet, list-detail as in the wishlist). */
@Composable
internal fun SetItemDetailArea(
    uiState: SetItemUiState,
    storageUiState: StorageUiState,
    actions: SetItemActions,
    imageLoader: ImageLoader,
    serverUrl: String,
    onOpenSet: (String) -> Unit,
) {
    SetItemOf(uiState, storageUiState, actions, imageLoader, serverUrl, onOpenSet, asDialog = false)
}

@Composable
private fun SetItemOf(
    uiState: SetItemUiState,
    storageUiState: StorageUiState,
    actions: SetItemActions,
    imageLoader: ImageLoader,
    serverUrl: String,
    onOpenSet: (String) -> Unit,
    asDialog: Boolean,
) {
    if (!uiState.open) return
    SetItemDetail(
        SetItemContent(uiState.number, uiState.fetch, uiState.header, uiState.sets),
        imageLoader,
        serverUrl,
        onClose = actions::closeSetItem,
        onOpenSet = onOpenSet,
        asDialog = asDialog,
    ) { header -> SetItemStorageRow(header, storageUiState, actions) }
}

/**
 * Only for parts (header.colorId is null for figures): a minifigure is stuck in its set, whose
 * location stands in the set detail — a second location could drift apart. Editable as in the
 * web app; the field writes to every row of this part-color pair.
 */
@Composable
private fun SetItemStorageRow(header: ComponentHeaderView, storageUiState: StorageUiState, actions: SetItemActions) {
    val headerColor = header.colorId ?: return
    Row(
        Modifier.fillMaxWidth().padding(vertical = Spacing.hairline),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(
            stringResource(R.string.detail_storage),
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            style = MaterialTheme.typography.bodyMedium
        )
        LocationField(
            value = header.storage ?: "",
            stock = storageUiState.stock.map { it.name },
            onValue = { actions.setPartLocation(header.number, headerColor, it) },
            modifier = Modifier.padding(start = Spacing.large)
                .weight(1f).widthIn(max = 320.dp),
        )
    }
}
