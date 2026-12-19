package ch.brickinventoryapp.collection.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import ch.brickinventoryapp.collection.ui.SetDetailUiState
import ch.brickinventoryapp.collection.ui.viewmodel.INSTRUCTION_TYPES
import ch.brickinventoryapp.collection.ui.viewmodel.SetDetailActions
import ch.brickinventoryapp.collection.ui.viewmodel.SetDetailViewModel
import ch.brickinventoryapp.model.address.AddressRules
import ch.brickinventoryapp.model.domain.ItemKind
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.SetView
import ch.brickinventoryapp.model.file.FileRef
import ch.brickinventoryapp.model.util.resolveFullUrl
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.session.AppUiState
import ch.brickinventoryapp.state.ui.StorageUiState
import ch.brickinventoryapp.ui.components.DetailTopAppBar
import ch.brickinventoryapp.ui.components.ErrorHint
import ch.brickinventoryapp.ui.components.LoadCircle
import ch.brickinventoryapp.ui.components.MessageHost
import ch.brickinventoryapp.ui.components.Prompt
import ch.brickinventoryapp.ui.components.StateHint
import ch.brickinventoryapp.ui.components.WithTooltip
import ch.brickinventoryapp.ui.components.ZoomableImageDialog
import ch.brickinventoryapp.ui.components.rememberMessages
import ch.brickinventoryapp.ui.sentence
import ch.brickinventoryapp.ui.theme.LocalAccentSurfaces
import ch.brickinventoryapp.ui.title
import ch.brickinventoryapp.ui.util.fmtMoney
import ch.brickinventoryapp.ui.util.fmtTag
import ch.brickinventoryapp.uiinventory.setdetail.PriceFetch
import ch.brickinventoryapp.uiinventory.setdetail.SetDetailColumns
import ch.brickinventoryapp.uiinventory.setdetail.setDetailComparison
import ch.brickinventoryapp.uiinventory.setdetail.setDetailHeroImage
import ch.brickinventoryapp.uiinventory.setdetail.setDetailPriceSection
import ch.brickinventoryapp.uiinventory.setdetail.setDetailStatChips
import ch.brickinventoryapp.uiinventory.setdetail.setDetailValueTiles
import ch.brickinventoryapp.uistate.Load
import coil3.ImageLoader
import kotlinx.coroutines.launch
import java.time.Instant

/** The set detail at the navigation destination: gathers the flows and passes them to [SetDetailScreen]. */
@Composable
public fun SetDetailRoute(
    setNumber: String,
    vm: SetDetailViewModel,
    preview: SetView? = null,
    serverUrl: String,
    imageLoader: ImageLoader,
    onBack: () -> Unit,
    onDelete: (String) -> Unit,
    undoPossible: Boolean = false,
    onNavigateToAcqMgmt: (type: ItemKind, id: String, colorId: Int, title: String) -> Unit = { _, _, _, _ -> },
    onOpenPdf: (url: String, title: String) -> Unit = { _, _ -> },
    /** Which links may leave the app and which manual addresses are the server's own. */
    addresses: AddressRules,
) {
    val state by vm.state.collectAsStateWithLifecycle()
    val detailState by vm.setDetailState.collectAsStateWithLifecycle()
    val storageUiState by vm.storageState.collectAsStateWithLifecycle()
    SetDetailScreen(
        setNumber = setNumber, uiState = SetDetailState(state, detailState, storageUiState), actions = vm,
        preview = preview, serverUrl = serverUrl, imageLoader = imageLoader, onBack = onBack, onDelete = onDelete,
        undoPossible = undoPossible, onNavigateToAcqMgmt = onNavigateToAcqMgmt, onOpenPdf = onOpenPdf, addresses = addresses,
    )
}

/** What the set detail shows. */
internal data class SetDetailState(
    val state: AppUiState,
    val detailState: SetDetailUiState,
    val storageUiState: StorageUiState,
)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
@Suppress("LongParameterList") // Stateless: what the route gathers comes in one by one, the address rules as a parameter, not a Local.
internal fun SetDetailScreen(
    setNumber: String,
    uiState: SetDetailState,
    actions: SetDetailActions,
    /** The set from the loaded gallery — visible right away, until the detail is there. */
    preview: SetView? = null,
    serverUrl: String,
    // The AsyncImage calls need this loader: Coil's default loader doesn't attach the
    // bearer token (only the client from di/NetworkModule.kt sets that), and the
    // server requires sign-in for every image — otherwise the dialog would silently
    // stay empty with a 401.
    imageLoader: ImageLoader,
    onBack: () -> Unit,
    onDelete: (String) -> Unit,
    /**
     * Does the list below catch the deletion with "Undo"? Then the trash icon deletes
     * without a confirmation — one safeguard is enough. Without a list (entry from outside), it asks.
     */
    undoPossible: Boolean = false,
    onNavigateToAcqMgmt: (type: ItemKind, id: String, colorId: Int, title: String) -> Unit = { _, _, _, _ -> },
    onOpenPdf: (url: String, title: String) -> Unit = { _, _ -> },
    addresses: AddressRules,
) {
    val state       = uiState.state
    val detailState = uiState.detailState
    // The gallery list only serves as a fallback here, while the detail is still
    // loading — hence its own flow instead of the whole app state.
    val set       = detailState.setDetail?.takeIf { it.setNumber == setNumber }
        ?: preview?.takeIf { it.setNumber == setNumber }
    val price     = detailState.setPrice?.takeIf { it.setNumber == setNumber }
    val history   = detailState.priceHistory
    val pnlPct    = history?.pnlPercent
    val currency  = detailState.setPrice?.currency?.takeIf { it.known } ?: state.currency
    val coroutineScope = rememberCoroutineScope()
    var showImageZoom by rememberSaveable { mutableStateOf(false) }
    var showSetDeleteConfirm by rememberSaveable { mutableStateOf(false) }

    val acquisitions = detailState.acquisitions

    fun fmtPrice(v: Money?) = if (v == null) {
        "—"
    } else {
        fmtMoney(v, currency)
    }

    // The shared helper (fmtTag): the same conversion once stood in
    // MinifigsScreen in a second, diverging version.
    fun fmtDate(time: Instant?) = fmtTag(time) ?: "—"

    // The app's message host instead of Toast: stays readable until TalkBack is done, and the ViewModel's
    // messages appear here instead of waiting for the next tab.
    val messages = rememberMessages()
    val noAppText = stringResource(R.string.common_no_app_to_open)
    Scaffold(
        snackbarHost = { MessageHost(messages) },
        topBar = {
            SetDetailTopBar(set?.name ?: setNumber, onBack) {
                if (undoPossible) onDelete(setNumber) else showSetDeleteConfirm = true
            }
        },
        containerColor = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.3f)
    ) { padding ->

        if (set == null) {
            SetDetailMissing(detailState.detailFetch, Modifier.padding(padding), actions::refresh)
            return@Scaffold
        }

        // Full resolution — like the web app's detail dialog (`admin.js`, "m-img",
        // fullUrl()). The preview card and zoom use the same address.
        val imageUrl = resolveFullUrl(serverUrl, set.imageLocal, set.imageUrl)

        // The file picker for a manual. Here and not in the section below: a
        // `LazyListScope` isn't a Composable context, and a launcher recreated on
        // scroll would lose its callback. The type list comes from
        // SetDetailFeature — the same one the server accepts.
        val instructionSelection = androidx.activity.compose.rememberLauncherForActivityResult(
            androidx.activity.result.contract.ActivityResultContracts.OpenDocument()
        ) { uri -> if (uri != null) actions.loadInstructionHigh(setNumber, FileRef(uri.toString())) }

        SetDetailColumns(Modifier.padding(padding), left = {
            setDetailHeroImage(set, imageUrl, imageLoader) { showImageZoom = true }
            setDetailStatChips(set)
            setDetailValueTiles(set, price, pnlPct, ::fmtPrice)
            setDetailPriceSection(PriceFetch(detailState.priceFetch, detailState.historyFetch), price, history, currency, actions::refresh)
            setDetailComparison(set, addresses) { coroutineScope.launch { messages.showSnackbar(noAppText) } }
        }) {
            setDetailDetailsSection(
                set,
                setNumber,
                uiState.storageUiState,
                actions,
                PurchaseSummary(acquisitions, currency, ::fmtDate),
                onNavigateToAcqMgmt
            )
            setDetailAlarmSection(setNumber, detailState.priceAlarms, currency, actions::setPriceAlert)
            setDetailInstructionsSection(
                set,
                detailState,
                serverUrl,
                addresses,
                onOpenPdf,
                onInstructionChoose = { instructionSelection.launch(INSTRUCTION_TYPES) },
                onInstructionDelete = { actions.deleteInstruction(setNumber, it) },
                onNoApp = { coroutineScope.launch { messages.showSnackbar(noAppText) } },
            )
        }

        if (showSetDeleteConfirm) {
            SetDeleteConfirm(
                set,
                {
                    showSetDeleteConfirm = false
                    onDelete(setNumber)
                }
            ) { showSetDeleteConfirm = false }
        }

        // Shared implementation with the catalog detail
        // (ui/components/ZoomableImageDialog.kt), so the gesture and state logic only exists once.
        if (showImageZoom && imageUrl != null) {
            ZoomableImageDialog(
                imageUrl = imageUrl,
                contentDescription = set.name,
                imageLoader = imageLoader,
                onDismiss = { showImageZoom = false }
            )
        }
    }
}

/** Without a detail and without a preview: loading or failed — never a spinner with no end. */
@Composable
private fun SetDetailMissing(fetch: Load<*>, modifier: Modifier, onRetry: () -> Unit) {
    val error = fetch as? Load.Failure
    if (error != null) {
        StateHint(modifier) {
            ErrorHint(error.message.sentence(), onRetry, error.kind)
        }
    } else {
        LoadCircle(modifier)
    }
}

/** The question before deleting; with several copies, the sentence says all of them are meant. */
@Composable
private fun SetDeleteConfirm(set: SetView, onConfirm: () -> Unit, onCancel: () -> Unit) {
    val name = set.name ?: set.setNumber
    Prompt(
        title = stringResource(R.string.gallery_delete_title),
        text = if (set.quantity > 1) {
            pluralStringResource(R.plurals.gallery_delete_text_copies, set.quantity, set.quantity, name)
        } else {
            stringResource(R.string.gallery_delete_text, name)
        },
        confirm = stringResource(R.string.common_delete),
        onConfirm = onConfirm,
        onCancel = onCancel,
        symbol = Icons.Default.Delete,
    )
}

/**
 * The same header as in catalog, watchlist and parts (DetailTopAppBar). Deleting sits in the overflow menu:
 * as the only icon in the bar it was the most prominent action of a page that is mostly read.
 */
@Composable
private fun SetDetailTopBar(title: String, onBack: () -> Unit, onDelete: () -> Unit) {
    val accent = LocalAccentSurfaces.current
    val haptics = LocalHapticFeedback.current
    var open by rememberSaveable { mutableStateOf(false) }
    val description = stringResource(R.string.set_detail_menu_cd, title)
    DetailTopAppBar(
        title = title,
        onBack = onBack,
        colors = TopAppBarDefaults.topAppBarColors(
            containerColor = accent.detailBar,
            titleContentColor = accent.onDetailBar,
            navigationIconContentColor = accent.onDetailBar,
            actionIconContentColor = accent.onDetailBar,
        ),
        actions = {
            // No move entry: moving happens via the purchase price, row by row —
            // a set with three entries is three purchases that can belong to different
            // children. The server enforces the same (move without acquisition_ids: 400).
            Box {
                WithTooltip(description) {
                    IconButton(onClick = { open = true }) { Icon(Icons.Default.MoreVert, description) }
                }
                DropdownMenu(open, { open = false }) {
                    DropdownMenuItem(
                        text = { Text(stringResource(R.string.cd_set_delete, title)) },
                        leadingIcon = { Icon(Icons.Default.Delete, null) },
                        onClick = {
                            open = false
                            haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                            onDelete()
                        },
                    )
                }
            }
        },
    )
}
