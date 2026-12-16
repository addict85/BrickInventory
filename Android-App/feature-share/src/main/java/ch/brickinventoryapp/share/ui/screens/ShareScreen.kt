package ch.brickinventoryapp.share.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ShowChart
import androidx.compose.material.icons.filled.Bookmark
import androidx.compose.material.icons.filled.ViewInAr
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import ch.brickinventoryapp.dataapi.share.ReceivedShare
import ch.brickinventoryapp.dataapi.share.SharedView
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.share.ui.viewmodel.ShareProblem
import ch.brickinventoryapp.share.ui.viewmodel.ShareUiState
import ch.brickinventoryapp.ui.MIDDLE_WIDTH_DP
import ch.brickinventoryapp.ui.NavigationMode
import ch.brickinventoryapp.ui.components.CollectionSwitch
import ch.brickinventoryapp.ui.components.ErrorHint
import ch.brickinventoryapp.ui.components.HintText
import ch.brickinventoryapp.ui.components.ListHeader
import ch.brickinventoryapp.ui.components.LoadCircle
import ch.brickinventoryapp.ui.components.LocalListHeader
import ch.brickinventoryapp.ui.components.StateHint
import ch.brickinventoryapp.ui.components.Tab
import ch.brickinventoryapp.ui.components.TabBar
import ch.brickinventoryapp.ui.components.TabSidebar
import ch.brickinventoryapp.ui.components.TabTopBar
import ch.brickinventoryapp.ui.components.withBarCollapse
import ch.brickinventoryapp.ui.navigationMode
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.util.fmtTag
import ch.brickinventoryapp.uistate.ErrorClass

/** The owner's three parts of the collection, switched at the top as in the owner's app. */
private val COLLECTION = listOf(SharedView.SETS, SharedView.PARTS, SharedView.MINIFIGS)

/** A destination of the bar: the collection stands for whichever of its parts is open. */
private class BarItem(val views: List<SharedView>, val symbol: ImageVector, val label: Int)

/** The owner's bar in its order (collection, finances, wishlist), without catalog and „More“: a guest has neither. */
private val BAR = listOf(
    BarItem(COLLECTION, Icons.Default.ViewInAr, R.string.nav_collection),
    BarItem(listOf(SharedView.FINANCES), Icons.AutoMirrored.Filled.ShowChart, R.string.nav_finance),
    BarItem(listOf(SharedView.WANTED), Icons.Default.Bookmark, R.string.nav_wanted_short),
)

/**
 * One share in the owner's frame: his title bar, bottom or side bar and collection switcher, only with what is
 * shared. Below the title the one visible difference: who shares it, until when, and ending it on this device. A
 * share that ended, a session that is gone or a foreign certificate replaces everything below that banner.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
public fun ShareScreen(
    state: ShareUiState,
    onSelect: (SharedView) -> Unit,
    onRetry: () -> Unit,
    onRemove: () -> Unit,
    /** The open area, drawn with the owner's composables. */
    area: @Composable (SharedView) -> Unit,
) {
    var asking by rememberSaveable { mutableStateOf(false) }
    val owner = state.share?.ownerName.orEmpty()
    if (asking) {
        RemovePrompt(owner, onConfirm = {
            asking = false
            onRemove()
        }, onCancel = { asking = false })
    }
    val frame = GuestFrameParts(state, onSelect)
    val collapse = TopAppBarDefaults.enterAlwaysScrollBehavior()
    val listHeader = remember { ListHeader() }
    LaunchedEffect(state.view) { collapse.state.heightOffset = 0f }
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val kind = navigationMode(maxWidth.value, LocalDensity.current.fontScale)
        val narrow = maxWidth.value < MIDDLE_WIDTH_DP
        val railCap = maxWidth / 4
        Row(Modifier.fillMaxSize()) {
            val tabs = frame.tabs()
            if (kind == NavigationMode.SIDEBAR && tabs != null) {
                TabSidebar(tabs, frame::chosen, frame::choose, iconsOnly = narrow, widthCap = railCap)
            }
            Scaffold(
                modifier = Modifier.weight(1f).nestedScroll(collapse.nestedScrollConnection),
                topBar = {
                    Column {
                        TabTopBar(state.view?.let { titleOf(it) } ?: stringResource(R.string.share_redeem_title), collapse)
                        state.share?.let { GuestBanner(it) { asking = true } }
                        if (kind == NavigationMode.BAR_BOTTOM) frame.Switcher(Modifier.withBarCollapse { collapse.state.collapsedFraction })
                    }
                },
                bottomBar = { if (kind == NavigationMode.BAR_BOTTOM && tabs != null) TabBar(tabs, frame::chosen, frame::choose) },
                containerColor = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.3f),
            ) { inner ->
                Column(Modifier.fillMaxSize().padding(inner)) {
                    // As in the owner's frame: with the side bar the switcher belongs to the content, next to a
                    // detail in the list's column (ListAndDetail takes it), otherwise above, yielding on a narrow window.
                    val switcher = listHeader.takeIf { kind == NavigationMode.SIDEBAR }
                    switcher?.content = { frame.Switcher() }
                    if (switcher != null && !switcher.placed) {
                        Box(if (narrow) Modifier.withBarCollapse { collapse.state.collapsedFraction } else Modifier) {
                            switcher.content()
                        }
                    }
                    CompositionLocalProvider(LocalListHeader provides switcher) {
                        ShareContent(state, owner, onRetry, onRemove = { asking = true }, area)
                    }
                }
            }
        }
    }
}

/** What stands below the banner: the share's problem, its loading, or the open area. */
@Composable
private fun ShareContent(
    state: ShareUiState,
    owner: String,
    onRetry: () -> Unit,
    onRemove: () -> Unit,
    area: @Composable (SharedView) -> Unit,
) {
    val problem = state.problem
    val view = state.view
    when {
        problem != null -> WholeProblem(problem, owner, onRetry, onRemove)
        view == null && state.loading -> LoadCircle(Modifier.fillMaxSize())
        view == null -> StateHint { HintText(EMPTY_SYMBOL, stringResource(R.string.share_empty)) }
        else -> area(view)
    }
}

/** The owner's bar and collection switcher, reduced to what [state] shares. */
private class GuestFrameParts(private val state: ShareUiState, private val onSelect: (SharedView) -> Unit) {
    private val shown = COLLECTION.filter { it in state.views }

    /** One area needs no bar, as the owner's app has none on a page without siblings. */
    @Composable
    fun tabs(): List<Tab>? = BAR.filter { item -> item.views.any { it in state.views } }.takeIf { state.problem == null && it.size > 1 }
        ?.map { item -> Tab(item.views, { Icon(item.symbol, null) }, stringResource(item.label)) }

    fun chosen(target: Any): Boolean = state.view in (target as List<*>)

    fun choose(target: Any) {
        (target as List<*>).firstOrNull { it in state.views }?.let { onSelect(it as SharedView) }
    }

    @Composable
    fun Switcher(modifier: Modifier = Modifier) {
        val view = state.view
        if (view in COLLECTION && shown.size > 1 && state.problem == null && view != null) Switcher(shown, view, onSelect, modifier)
    }
}

@Composable
private fun Switcher(shown: List<SharedView>, view: SharedView, onSelect: (SharedView) -> Unit, modifier: Modifier = Modifier) {
    val names = mapOf(
        SharedView.SETS to R.string.nav_sets,
        SharedView.PARTS to R.string.nav_parts,
        SharedView.MINIFIGS to R.string.nav_minifigs
    )
    CollectionSwitch(shown.map { it to stringResource(names.getValue(it)) }, view, onSelect, modifier.testTag("guest-collection"))
}

private val EMPTY_SYMBOL = Icons.Default.ViewInAr

/** The owner's titles: each part of the collection is its own destination there. */
@Composable
private fun titleOf(view: SharedView): String = when (view) {
    SharedView.SETS -> stringResource(R.string.nav_collection)
    SharedView.PARTS -> stringResource(R.string.nav_parts)
    SharedView.MINIFIGS -> stringResource(R.string.nav_minifigs)
    SharedView.FINANCES -> stringResource(R.string.nav_finance)
    SharedView.WANTED -> stringResource(R.string.nav_wanted)
}

/** Who shares, until when, and ending it here: one line under the title, what tells the guest's app from the owner's. */
@Composable
private fun GuestBanner(share: ReceivedShare, onEnd: () -> Unit) {
    Surface(color = MaterialTheme.colorScheme.secondaryContainer, modifier = Modifier.fillMaxWidth().testTag("share-banner")) {
        Row(
            Modifier.padding(start = Spacing.large, end = Spacing.small),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.small),
        ) {
            val until = fmtTag(share.expiresAt)?.let { " · " + stringResource(R.string.share_until, it) }.orEmpty()
            Text(
                stringResource(R.string.share_banner, share.ownerName) + until,
                Modifier.weight(1f),
                style = MaterialTheme.typography.labelMedium,
            )
            val end = stringResource(R.string.share_end_here)
            TextButton(onClick = onEnd, modifier = Modifier.testTag("share-end").semantics { contentDescription = end }) {
                Text(stringResource(R.string.share_end_short), maxLines = 1)
            }
        }
    }
}

@Composable
private fun WholeProblem(problem: ShareProblem, owner: String, onRetry: () -> Unit, onRemove: () -> Unit) {
    if (problem == ShareProblem.Offline) {
        StateHint { ErrorHint(null, onRetry, ErrorClass.OFFLINE) }
        return
    }
    val text = problemText(problem, owner)
    StateHint {
        HintText(text.symbol, text.title, text.text.ifBlank { null })
        if (problem is ShareProblem.Ended || problem == ShareProblem.SessionInvalid || problem is ShareProblem.Certificate) {
            Button(onClick = onRemove, modifier = Modifier.testTag("share-remove")) { Text(stringResource(R.string.share_remove)) }
        } else {
            OutlinedButton(onClick = onRetry) { Text(stringResource(R.string.common_retry)) }
        }
    }
}
