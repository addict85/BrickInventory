package ch.brickinventoryapp.parts.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ListAlt
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.parts.ui.SetBuildListUiState
import ch.brickinventoryapp.parts.ui.SetBuildListUiState.Keeping
import ch.brickinventoryapp.parts.ui.WantedUiState
import ch.brickinventoryapp.parts.ui.viewmodel.SetBuildListActions
import ch.brickinventoryapp.parts.ui.viewmodel.SetBuildListViewModel
import ch.brickinventoryapp.parts.ui.viewmodel.WantedActions
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.DetailTopAppBar
import ch.brickinventoryapp.ui.components.ErrorHint
import ch.brickinventoryapp.ui.components.HintText
import ch.brickinventoryapp.ui.components.LoadCircle
import ch.brickinventoryapp.ui.components.MessageHost
import ch.brickinventoryapp.ui.components.StateHint
import ch.brickinventoryapp.ui.components.largeFont
import ch.brickinventoryapp.ui.components.rememberMessages
import ch.brickinventoryapp.ui.components.secondaryButtonBorder
import ch.brickinventoryapp.ui.components.secondaryButtonColors
import ch.brickinventoryapp.ui.sentence
import ch.brickinventoryapp.ui.theme.ReadingWidth
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.theme.centeredUntil
import ch.brickinventoryapp.uistate.Load
import ch.brickinventoryapp.uistate.running
import coil3.ImageLoader

/** The build list of one set at the navigation destination; back leads to the detail it was opened from. */
@Composable
public fun SetBuildListRoute(vm: SetBuildListViewModel, serverUrl: String, imageLoader: ImageLoader, onBack: () -> Unit) {
    val state by vm.state.collectAsStateWithLifecycle()
    val wanted by vm.wantedState.collectAsStateWithLifecycle()
    val messages = rememberMessages()
    // With the arrow as with the gesture: the detail underneath asks for its count as soon as it shows.
    LifecycleEventEffect(Lifecycle.Event.ON_PAUSE) { vm.saveNow() }
    WantedSaver(wanted, state.setNumber, messages, vm.wanted::handled)
    SetBuildListScreen(state, wanted, vm, vm.wanted, serverUrl, imageLoader, onBack)
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun SetBuildListScreen(
    state: SetBuildListUiState,
    wantedState: WantedUiState,
    actions: SetBuildListActions,
    wanted: WantedActions,
    serverUrl: String,
    imageLoader: ImageLoader,
    onBack: () -> Unit,
) {
    val listed = state.fetch is Load.Data && state.groups.isNotEmpty()
    Scaffold(
        topBar = { DetailTopAppBar(state.name, onBack, subtitle = state.setNumber.takeIf { it != state.name }) },
        // Always in reach: the way from a reduced row to the file is one tap, however long the list is.
        bottomBar = {
            if (listed) ExportBar(state.missing, wantedState.action.running) { wanted.create(state.groups.flatMap { it.parts }) }
        },
        snackbarHost = { MessageHost(rememberMessages()) },
        containerColor = MaterialTheme.colorScheme.surfaceContainerLow,
    ) { padding ->
        val fetch = state.fetch
        when {
            fetch is Load.Failure -> StateHint(Modifier.padding(padding)) {
                ErrorHint(fetch.message.sentence(), actions::refresh, fetch.kind, fetch.action)
            }
            fetch is Load.Loading -> LoadCircle(Modifier.padding(padding))
            !listed -> WithoutParts(state, Modifier.padding(padding), actions::importParts)
            else -> Column(Modifier.fillMaxSize().padding(padding).centeredUntil(ReadingWidth.list)) {
                BuildList(state.groups, serverUrl = serverUrl, imageLoader = imageLoader, onPresent = actions::setPresent) {
                    SetListHead(state.keeping, wantedState.condition, wanted::setCondition)
                }
            }
        }
    }
}

@Composable
private fun SetListHead(keeping: Keeping, condition: Condition?, onCondition: (Condition?) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.medium)) {
        Text(
            stringResource(
                when (keeping) {
                    Keeping.SAVED -> R.string.partslist_set_hint
                    Keeping.FOREIGN -> R.string.partslist_set_hint_foreign
                    Keeping.OLD_SERVER -> R.string.partslist_set_hint_unsaved
                    Keeping.INCOMPLETE -> R.string.partslist_set_hint_incomplete
                }
            ),
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        WantedCondition(condition, onCondition)
    }
}

/** What is missing and the file for it; above the keyboard, so typing hides neither. */
@Composable
private fun ExportBar(missing: Int, running: Boolean, onExport: () -> Unit) {
    val button: @Composable (Modifier) -> Unit = { m -> Button(onExport, m, enabled = !running) { WantedLabel(running) } }
    Surface(tonalElevation = 3.dp, shadowElevation = 3.dp) {
        val frame = Modifier.fillMaxWidth().windowInsetsPadding(WindowInsets.navigationBars.union(WindowInsets.ime))
            .centeredUntil(ReadingWidth.list).padding(PaddingValues(horizontal = Spacing.large, vertical = Spacing.small))
        if (largeFont()) {
            Column(frame, Arrangement.spacedBy(Spacing.tiny)) {
                MissingCount(missing)
                button(Modifier.fillMaxWidth())
            }
        } else {
            Row(frame, Arrangement.spacedBy(Spacing.medium), Alignment.CenterVertically) {
                MissingCount(missing, Modifier.weight(1f))
                button(Modifier)
            }
        }
    }
}

/** No parts list: for an owned set its import never came through and can be asked for again. */
@Composable
private fun WithoutParts(state: SetBuildListUiState, modifier: Modifier, onImport: () -> Unit) {
    StateHint(modifier) {
        HintText(
            Icons.AutoMirrored.Filled.ListAlt,
            stringResource(R.string.partslist_no_parts_title),
            stringResource(R.string.partslist_no_parts_text),
        )
        if (state.keeping == Keeping.FOREIGN) return@StateHint
        val running = state.importing.running
        OutlinedButton(onImport, enabled = !running, colors = secondaryButtonColors(), border = secondaryButtonBorder(!running)) {
            Text(stringResource(R.string.partslist_reimport))
        }
    }
}
