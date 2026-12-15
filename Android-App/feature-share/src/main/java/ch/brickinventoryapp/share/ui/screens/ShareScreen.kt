package ch.brickinventoryapp.share.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.ShowChart
import androidx.compose.material.icons.filled.Bookmark
import androidx.compose.material.icons.filled.ViewInAr
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import ch.brickinventoryapp.dataapi.share.ReceivedShare
import ch.brickinventoryapp.dataapi.share.SharedView
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.share.ui.viewmodel.ShareProblem
import ch.brickinventoryapp.share.ui.viewmodel.ShareUiState
import ch.brickinventoryapp.ui.components.ErrorHint
import ch.brickinventoryapp.ui.components.HintText
import ch.brickinventoryapp.ui.components.LoadCircle
import ch.brickinventoryapp.ui.components.StateHint
import ch.brickinventoryapp.ui.components.ViewToggle
import ch.brickinventoryapp.ui.components.WithTooltip
import ch.brickinventoryapp.ui.theme.LocalAccentSurfaces
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.theme.tabColors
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
    BarItem(listOf(SharedView.WANTED), Icons.Default.Bookmark, R.string.nav_wanted),
)

/**
 * One share as the owner's app shows it: the bar, the collection switcher and the owner's screens, only with what
 * is shared. Above it the one visible difference: who shares it, until when, and ending it on this device. A share
 * that ended, a session that is gone or a foreign certificate replaces everything below that banner.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
public fun ShareScreen(
    state: ShareUiState,
    onSelect: (SharedView) -> Unit,
    onRetry: () -> Unit,
    onRemove: () -> Unit,
    onBack: () -> Unit,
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
    val view = state.view
    val bar = BAR.filter { item -> item.views.any { it in state.views } }
    Scaffold(
        topBar = { GuestTopBar(view?.let { titleOf(it) } ?: stringResource(R.string.share_redeem_title), onBack) },
        bottomBar = {
            // One area needs no bar, as the owner's app has none on a page without siblings.
            if (state.problem == null && bar.size > 1) GuestBar(bar, view, state.views, onSelect)
        },
    ) { inner ->
        Column(Modifier.fillMaxSize().padding(inner)) {
            state.share?.let { GuestBanner(it) { asking = true } }
            val problem = state.problem
            when {
                problem != null -> WholeProblem(problem, owner, onRetry) { asking = true }
                view == null && state.loading -> LoadCircle(Modifier.fillMaxSize())
                view == null -> StateHint { HintText(EMPTY_SYMBOL, stringResource(R.string.share_empty)) }
                else -> {
                    val shown = COLLECTION.filter { it in state.views }
                    if (view in COLLECTION && shown.size > 1) {
                        ViewToggle(
                            options = shown.map { it to viewName(it) },
                            chosen = view,
                            onChoice = onSelect,
                            modifier = Modifier.padding(horizontal = Spacing.medium, vertical = Spacing.tiny).testTag("guest-collection"),
                        )
                    }
                    area(view)
                }
            }
        }
    }
}

private val EMPTY_SYMBOL = Icons.Default.ViewInAr

@Composable
private fun titleOf(view: SharedView): String = when (view) {
    SharedView.SETS, SharedView.PARTS, SharedView.MINIFIGS -> stringResource(R.string.nav_collection)
    SharedView.FINANCES -> stringResource(R.string.nav_finance)
    SharedView.WANTED -> stringResource(R.string.nav_wanted)
}

/** The owner's top bar in the accent colours; the arrow leaves the share for „Shared with me“. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun GuestTopBar(title: String, onBack: () -> Unit) {
    val accent = LocalAccentSurfaces.current
    TopAppBar(
        title = { Text(title, fontWeight = FontWeight.SemiBold, modifier = Modifier.semantics { heading() }) },
        navigationIcon = {
            WithTooltip(stringResource(R.string.common_back)) {
                IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, stringResource(R.string.common_back)) }
            }
        },
        colors = TopAppBarDefaults.topAppBarColors(
            containerColor = accent.bar,
            titleContentColor = accent.onBar,
            navigationIconContentColor = accent.onBar,
            actionIconContentColor = accent.onBar,
        ),
    )
}

/** Who shares, until when, and ending it here: what tells the guest's app from the owner's. */
@Composable
private fun GuestBanner(share: ReceivedShare, onEnd: () -> Unit) {
    Surface(color = MaterialTheme.colorScheme.secondaryContainer, modifier = Modifier.fillMaxWidth().testTag("share-banner")) {
        Row(
            Modifier.padding(horizontal = Spacing.large, vertical = Spacing.small),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(Spacing.small),
        ) {
            Column(Modifier.weight(1f)) {
                Text(stringResource(R.string.share_banner, share.ownerName), fontWeight = FontWeight.SemiBold)
                fmtTag(share.expiresAt)?.let { Text(stringResource(R.string.share_until, it), style = MaterialTheme.typography.bodySmall) }
            }
            TextButton(onClick = onEnd, modifier = Modifier.testTag("share-end")) { Text(stringResource(R.string.share_end_here)) }
        }
    }
}

/** The owner's bottom bar with only the shared destinations, in the owner's colours. */
@Composable
private fun GuestBar(items: List<BarItem>, view: SharedView?, views: List<SharedView>, onSelect: (SharedView) -> Unit) {
    val colors = tabColors(MaterialTheme.colorScheme)
    NavigationBar(containerColor = colors.bar) {
        for (item in items) {
            val selected = view in item.views
            val label = stringResource(item.label)
            NavigationBarItem(
                selected = selected,
                onClick = { if (!selected) item.views.firstOrNull { it in views }?.let(onSelect) },
                icon = { Icon(item.symbol, null) },
                label = { Text(label, fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium, maxLines = 1) },
                modifier = Modifier.testTag("guest-bar-${item.views.first().name.lowercase()}"),
                colors = NavigationBarItemDefaults.colors(
                    selectedIconColor = colors.onDisplay,
                    selectedTextColor = colors.chosen,
                    indicatorColor = colors.display,
                    unselectedIconColor = colors.unselected,
                    unselectedTextColor = colors.unselected,
                ),
            )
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
