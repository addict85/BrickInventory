package ch.brickinventoryapp.management.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.dataapi.device.PrewarmNetwork
import ch.brickinventoryapp.management.ui.viewmodel.MonitoringUiState
import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.model.domain.ApiLimitsView
import ch.brickinventoryapp.model.domain.CacheMetricsView
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.PartialLoadFailed
import ch.brickinventoryapp.ui.components.SectionTitle
import ch.brickinventoryapp.ui.components.SelectionField
import ch.brickinventoryapp.ui.theme.AppCard
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.title
import ch.brickinventoryapp.uiinventory.ui.ConditionToggle

/** What the cache section triggers; MonitoringRoute wires up the ViewModels. */
@Suppress(
    "LongParameterList"
) // The parameter object that keeps the screen's signature short; splitting it would bring the loose values back.
public class CacheEvents(
    public val defaultState: (Condition) -> Unit,
    public val clearStore: () -> Unit,
    public val network: (PrewarmNetwork, Boolean) -> Unit,
    public val design: (Design) -> Unit,
    public val cacheDuration: (Int) -> Unit,
    public val cacheClear: (Boolean) -> Unit,
    public val limits: (ApiLimitsView) -> Unit,
    /** Fetch numbers and settings again after a failure. */
    public val retry: () -> Unit = {},
)

@Composable
internal fun CacheAndLimitsSection(
    monState: MonitoringUiState,
    /** The network permissions for pre-warming (Wi-Fi, mobile, roaming), device settings. */
    networks: Map<PrewarmNetwork, Boolean>,
    /** The effective theme when the server has not named a default yet. */
    effectiveDesign: Design,
    storeBytes: Long,
    events: CacheEvents,
) {
    // The same spacing and border as between the page's other cards.
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.medium)) {
        CacheCard(monState, networks, storeBytes, events)
        RenderingCard(monState.defaultDesign ?: effectiveDesign, events.design)
        QuotaSection(monState, events)
    }
}

/** Price cache: numbers, defaults, preview store, networks, duration and clearing. */
@Composable
private fun CacheCard(
    monState: MonitoringUiState,
    networks: Map<PrewarmNetwork, Boolean>,
    storeBytes: Long,
    events: CacheEvents,
) {
    var showClearQuestion by rememberSaveable { mutableStateOf(false) }
    var clearEverything by rememberSaveable { mutableStateOf(false) }
    val cacheStats = monState.cacheStats
    val cacheTtl   = monState.cacheTtl
    val defaultCondition = monState.defaultState

    // Editing state: what is currently being edited and half-typed. Stays here
    // and saveable — that survives a process death too, a ViewModel does not.
    var editingTtl by rememberSaveable { mutableStateOf(false) }
    var ttlInput   by rememberSaveable { mutableStateOf("24") }
    LaunchedEffect(cacheTtl, editingTtl) {
        if (!editingTtl) ttlInput = cacheTtl
    }

    // ── Price Cache ───────────────────────────────────────────────────────────
    AppCard {
        Column(Modifier.padding(Spacing.large), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            SectionTitle(stringResource(R.string.monitoring_price_cache))

            cacheStats?.let { cs -> CacheNumbers(cs) }
            PartialLoadFailed(monState.settingsFetch, events.retry)

            // Default condition (Neu/Gebraucht)
            DefaultStateRow(defaultCondition, events.defaultState)

            // The four blocks stack in the Column: in a Row they shared
            // the width, the FlowRows wrapped every chip, and large empty
            // gaps appeared.

            // ── Preview store ──
            //
            // It lives under filesDir and is not cleared by Android; that is why one must
            // be able to see and clear it here. `remember`, not `rememberSaveable`: the number
            // is a measurement of the disk and would be wrong after a process death.
            PreviewStoreRow(storeBytes, events.clearStore)

            // ── On which networks pre-warming is allowed ──
            //
            // Three independent switches, one per situation; the reasoning stands at the
            // keys in PrewarmPrefs (WARM_UP_*).
            PrewarmNetworkChoice(networks, events.network)

            // Cache TTL
            CacheDurationRow(
                duration = cacheTtl,
                edit = editingTtl,
                onEdit = { editingTtl = it },
                input = ttlInput,
                onInput = { ttlInput = it },
                onSave = {
                    events.cacheDuration(ttlInput.toIntOrNull() ?: 24)
                    editingTtl = false
                },
            )

            // ── Clearing ──
            //
            // With a confirmation prompt: every rebuild costs requests from the shared
            // daily quota; a mistake takes quota away from everyone else.
            CacheClearButtons(
                onPrices = {
                    clearEverything = false
                    showClearQuestion = true
                },
                onEverything = {
                    clearEverything = true
                    showClearQuestion = true
                },
            )
        }
    }

    if (showClearQuestion) {
        CacheClearQuestion(
            everything = clearEverything,
            onClose = { showClearQuestion = false },
            clearOn = {
                showClearQuestion = false
                events.cacheClear(clearEverything)
            },
        )
    }
}

/**
 * The theme that applies to everyone who has not chosen one — a card of its own: in
 * the price cache it stood between networks and cache duration, where nobody looks for it.
 * loadSettings() afterward pulls the effective theme anew.
 */
@Composable
private fun RenderingCard(chosen: Design, onChoice: (Design) -> Unit) {
    AppCard {
        Column(Modifier.padding(Spacing.large), verticalArrangement = Arrangement.spacedBy(Spacing.medium)) {
            SectionTitle(stringResource(R.string.monitoring_appearance_default))
            // A choice of six: a field with a menu, as in the settings.
            SelectionField(
                label = stringResource(R.string.monitoring_theme),
                modifier = Modifier.fillMaxWidth(),
                options = Design.entries.map { it to stringResource(it.title()) },
                chosen = chosen,
                onChoice = onChoice,
            )
        }
    }
}

/** How much is in the cache: prices, how many stale, parts lists, catalog. */
@Composable
private fun CacheNumbers(cs: CacheMetricsView) {
    Row(Modifier.fillMaxWidth(), Arrangement.SpaceAround) {
        CacheStatCell(stringResource(R.string.monitoring_cache_prices), "${cs.prices}")
        CacheStatCell(stringResource(R.string.monitoring_cache_stale), "${cs.priceStale}")
        CacheStatCell(stringResource(R.string.monitoring_cache_subsets), "${cs.subsets}")
        CacheStatCell(stringResource(R.string.monitoring_cache_catalog), "${cs.catalog}")
    }
}

/** The condition new entries start with (new or used). */
@Composable
private fun DefaultStateRow(defaultCondition: Condition, onSelect: (Condition) -> Unit) {
    // Label above the choice: next to it, the choice had so little width left that
    // „Gebraucht“ wrapped mid-word.
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Spacing.small)) {
        Text(
            stringResource(R.string.monitoring_default_condition),
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        ConditionToggle(selected = defaultCondition, onSelect = onSelect)
    }
}

/**
 * The preview store's usage in MB and the button to clear it. The button wraps below the text, because
 * next to it a 200 % font leaves the label too narrow for its longest word.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun PreviewStoreRow(storeBytes: Long, clearOn: () -> Unit) {
    FlowRow(
        Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        itemVerticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            stringResource(
                R.string.monitoring_preview_store,
                storeBytes / (1024 * 1024)
            ),
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(end = Spacing.small),
        )
        TextButton(
            onClick = clearOn
        ) { Text(stringResource(R.string.monitoring_preview_clear), style = MaterialTheme.typography.labelMedium) }
    }
}

/**
 * One switch per network situation, whether pre-warming is allowed there, and the note about the measured
 * Wi-Fi. Switches instead of chips: three unselected chips looked like three buttons, and whether a
 * network was allowed could not be seen.
 */
@Composable
private fun PrewarmNetworkChoice(networks: Map<PrewarmNetwork, Boolean>, onNetwork: (PrewarmNetwork, Boolean) -> Unit) {
    Text(
        stringResource(R.string.monitoring_prewarm_network),
        style = MaterialTheme.typography.bodyMedium,
        color = MaterialTheme.colorScheme.onSurfaceVariant
    )
    for ((network, text) in listOf(
        PrewarmNetwork.WIFI to R.string.monitoring_prewarm_wifi,
        PrewarmNetwork.MOBILE to R.string.monitoring_prewarm_mobile,
        PrewarmNetwork.ROAMING to R.string.monitoring_prewarm_roaming,
    )) {
        val allowed = networks[network] == true
        Row(
            Modifier.fillMaxWidth().heightIn(min = 48.dp)
                .toggleable(value = allowed, role = Role.Switch, onValueChange = { onNetwork(network, it) }),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(stringResource(text), style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f))
            Switch(checked = allowed, onCheckedChange = null)
        }
    }
    // A measured Wi-Fi — another phone's hotspot —
    // counts as mobile data. This is stated here because otherwise it
    // looks like a broken switch: "But I'm on Wi-Fi."
    Text(
        stringResource(R.string.monitoring_prewarm_hint),
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant
    )
}
