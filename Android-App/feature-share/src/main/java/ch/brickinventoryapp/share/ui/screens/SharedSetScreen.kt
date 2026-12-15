package ch.brickinventoryapp.share.ui.screens

import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import ch.brickinventoryapp.dataapi.share.SharedInstruction
import ch.brickinventoryapp.dataapi.share.SharedSetDetail
import ch.brickinventoryapp.model.address.AddressRules
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.util.resolveFullUrl
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.share.ui.viewmodel.Loaded
import ch.brickinventoryapp.share.ui.viewmodel.SharedSetState
import ch.brickinventoryapp.ui.components.DetailTopAppBar
import ch.brickinventoryapp.ui.components.LoadCircle
import ch.brickinventoryapp.ui.components.ZoomableImageDialog
import ch.brickinventoryapp.ui.theme.LocalAccentSurfaces
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.util.fmtMoney
import ch.brickinventoryapp.ui.util.fmtTag
import ch.brickinventoryapp.ui.util.openExtern
import ch.brickinventoryapp.uiinventory.setdetail.PriceComparisonButton
import ch.brickinventoryapp.uiinventory.setdetail.PriceFetch
import ch.brickinventoryapp.uiinventory.setdetail.setComparisonUrl
import ch.brickinventoryapp.uiinventory.setdetail.setDetailHeroImage
import ch.brickinventoryapp.uiinventory.setdetail.setDetailPriceSection
import ch.brickinventoryapp.uiinventory.setdetail.setDetailStatChips
import ch.brickinventoryapp.uiinventory.setdetail.setDetailValueTiles
import ch.brickinventoryapp.uiinventory.ui.AcquisitionSummarySection
import ch.brickinventoryapp.uiinventory.ui.DetailRow2
import ch.brickinventoryapp.uiinventory.ui.InstructionLine
import ch.brickinventoryapp.uiinventory.ui.LocalColumnMap
import ch.brickinventoryapp.uiinventory.ui.SectionCard
import ch.brickinventoryapp.uistate.Load
import kotlinx.coroutines.launch

/**
 * One shared set as the owner's set detail shows it: image with zoom, figures, value tiles, price history, the
 * price comparison, the details with the purchases and the instructions, the catalog's and the owner's own. No
 * delete, quantity stepper, storage, price alert or instruction upload: a guest changes nothing.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
public fun SharedSetScreen(
    state: SharedSetState,
    setNumber: String,
    env: GuestEnv,
    addresses: AddressRules,
    onOpenPdf: (SharedInstruction) -> Unit,
    onRetry: () -> Unit,
    onBack: () -> Unit,
) {
    val snackbar = remember { SnackbarHostState() }
    val scope = rememberCoroutineScope()
    val ctx = LocalContext.current
    val noApp = stringResource(R.string.common_no_app_to_open)
    val sayNoApp: () -> Unit = { scope.launch { snackbar.showSnackbar(noApp) } }
    val open: (SharedInstruction) -> Unit = { i ->
        if (i.hasFile) onOpenPdf(i) else if (!openExtern(ctx, addresses.external(i.url))) sayNoApp()
    }
    val detail = state.detail.value
    val accent = LocalAccentSurfaces.current
    Scaffold(
        snackbarHost = { SnackbarHost(snackbar) },
        topBar = {
            DetailTopAppBar(
                detail?.set?.name ?: setNumber,
                onBack,
                close = false,
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = accent.detailBar,
                    titleContentColor = accent.onDetailBar,
                    navigationIconContentColor = accent.onDetailBar,
                    actionIconContentColor = accent.onDetailBar,
                ),
            )
        },
        containerColor = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.3f),
    ) { inner ->
        val failure = state.detail.failure
        when {
            detail == null && failure != null -> AreaFailure(failure, onRetry)
            detail == null -> LoadCircle(Modifier.padding(inner))
            else -> DetailBody(state, detail, env, addresses, open, sayNoApp, onRetry, Modifier.padding(inner))
        }
    }
}

@Composable
private fun DetailBody(
    state: SharedSetState,
    detail: SharedSetDetail,
    env: GuestEnv,
    addresses: AddressRules,
    open: (SharedInstruction) -> Unit,
    onNoApp: () -> Unit,
    onRetry: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val set = detail.set
    val imageUrl = resolveFullUrl(env.serverUrl, set.imageLocal, set.imageUrl)
    val retry = remember(set.setNumber, imageUrl) { mutableIntStateOf(0) }
    val retryScope = rememberCoroutineScope()
    var zoom by rememberSaveable { mutableStateOf(false) }
    val currency = detail.price.currency.takeIf { it.known } ?: env.currency
    val fmtPrice: (Money?) -> String = { v -> if (v == null) "—" else fmtMoney(v, currency) }
    CompositionLocalProvider(LocalColumnMap provides true) {
        LazyColumn(
            modifier.fillMaxSize().testTag("shared-set"),
            contentPadding = PaddingValues(bottom = Spacing.veryLarge),
        ) {
            setDetailHeroImage(set, imageUrl, env.imageLoader, retry, retryScope) { zoom = true }
            setDetailStatChips(set)
            setDetailValueTiles(set, detail.price, detail.pnlPercent, fmtPrice)
            // The owner's price card stands for a market price with its history; without either a guest sees no empty card.
            val history = state.history
            if (history.loading || history.failure != null || history.value?.chart?.values?.isNotEmpty() == true) {
                setDetailPriceSection(PriceFetch(Load.Data(detail.price), history.asLoad()), detail.price, history.value, currency, onRetry)
            }
            setComparisonUrl(set.setNumber, set.name)?.let { url ->
                item(key = "comparison") {
                    PriceComparisonButton(
                        url,
                        addresses,
                        onNoApp,
                        Modifier.padding(horizontal = Spacing.large, vertical = Spacing.tiny).fillMaxWidth(),
                    )
                }
            }
            details(detail, state, currency)
            instructions(detail.instructions, open)
        }
    }
    if (zoom && imageUrl != null) ZoomableImageDialog(imageUrl, set.name, env.imageLoader) { zoom = false }
}

/** The owner's details card: number, entry date, the quantity as a figure, the purchases without editing. */
private fun LazyListScope.details(detail: SharedSetDetail, state: SharedSetState, currency: CurrencyCode) {
    val set = detail.set
    item(key = "details") {
        SectionCard(title = stringResource(R.string.detail_section_details)) {
            DetailRow2(stringResource(R.string.detail_set_number), set.setNumber)
            fmtTag(set.addedAt)?.let { DetailRow2(stringResource(R.string.detail_added), it) }
            DetailRow2(stringResource(R.string.common_quantity), stringResource(R.string.gallery_quantity_badge, set.quantity))
            HorizontalDivider(Modifier.padding(vertical = Spacing.tiny), color = MaterialTheme.colorScheme.outlineVariant)
            AcquisitionSummarySection(state.purchases.value.orEmpty(), currency, onEditPrices = null)
        }
    }
}

/** The instructions in the owner's order: the catalog's, then the owner's own uploads and links. */
private fun LazyListScope.instructions(list: List<SharedInstruction>, open: (SharedInstruction) -> Unit) {
    item(key = "instructions") {
        SectionCard(
            if (list.isEmpty()) {
                stringResource(
                    R.string.detail_instructions
                )
            } else {
                stringResource(R.string.detail_instructions_with_count, list.size)
            },
        ) {
            if (list.isEmpty()) {
                Text(
                    stringResource(R.string.share_no_instructions),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            list.forEachIndexed { index, i ->
                if (index > 0) {
                    HorizontalDivider(
                        Modifier.padding(vertical = Spacing.tiny),
                        color = MaterialTheme.colorScheme.outlineVariant
                    )
                }
                InstructionLine(
                    i.description ?: stringResource(R.string.detail_instruction_default),
                    i.url,
                    onOpen = { open(i) },
                    modifier = Modifier.testTag("shared-instruction-${if (i.manual) "own-" else ""}${i.id}"),
                )
            }
        }
    }
}

/** A single answer as the owner's price section takes its fetches. */
private fun <T> Loaded<T>.asLoad(): Load<T> {
    val v = value
    val f = failure
    return when {
        v != null -> Load.Data(v)
        f != null -> f.asLoad()
        else -> Load.Loads
    }
}
