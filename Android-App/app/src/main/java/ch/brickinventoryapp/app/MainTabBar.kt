package ch.brickinventoryapp.app

import androidx.compose.foundation.layout.Box
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.TopAppBarScrollBehavior
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.navigation.NavDestination
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavGraph.Companion.findStartDestination
import ch.brickinventoryapp.collection.ui.CollectionTarget
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.CollectionSwitch
import ch.brickinventoryapp.ui.components.ListHeader
import ch.brickinventoryapp.ui.components.lowAndLarge
import ch.brickinventoryapp.ui.components.withBarCollapse

/** Sets | Parts | Minifigures above the collection's three destinations (CollectionSwitch). */
@Composable
internal fun CollectionToggle(current: Any, onChoice: (Any) -> Unit, modifier: Modifier = Modifier) {
    val texts = listOf(R.string.nav_sets, R.string.nav_parts, R.string.nav_minifigs)
    val targets = COLLECTION_TARGETS.zip(texts).map { (target, text) -> target to stringResource(text) }
    CollectionSwitch<Any?>(options = targets, chosen = current, onChoice = { if (it != null) onChoice(it) }, modifier = modifier)
}

/**
 * The switcher above the content, unless a ListAndDetail took it into its list column. On a narrow or low
 * window it yields with the app bar, or it and the search left room for hardly one set.
 */
@Composable
internal fun SwitcherAbove(switcher: ListHeader?, narrow: Boolean, collapsed: () -> Float) {
    if (switcher == null || switcher.placed) return
    Box(if (narrow || lowAndLarge()) Modifier.withBarCollapse(collapsed) else Modifier) { switcher.content() }
}

/**
 * A new destination starts with a visible app bar; a low window at large font starts with it yielded, so the
 * first set is visible on entry. Scrolling back brings it back (enterAlways).
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun CollapseOnEntry(collapse: TopAppBarScrollBehavior, destination: Int?) {
    val low = lowAndLarge()
    LaunchedEffect(destination, low) {
        collapse.state.heightOffset = 0f
        if (low) {
            // The limit is known only after the bar's first layout.
            withFrameNanos { }
            collapse.state.heightOffset = collapse.state.heightOffsetLimit
        }
    }
}

/** Which part of the collection is open; next to a set detail “Sets” stays selected. */
internal fun collectionTarget(target: NavDestination): Any =
    COLLECTION_TARGETS.firstOrNull { target.hasRoute(it::class) } ?: CollectionTarget.Gallery

/** Like a tab: save the state of the others, do not stack twice. */
internal fun androidx.navigation.NavController.toTab(target: Any) =
    navigate(target) {
        popUpTo(graph.findStartDestination().id) { saveState = true }
        launchSingleTop = true
        restoreState = true
    }
