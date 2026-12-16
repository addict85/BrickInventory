package ch.brickinventoryapp.app

import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.navigation.NavDestination
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavGraph.Companion.findStartDestination
import ch.brickinventoryapp.collection.ui.CollectionTarget
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.CollectionSwitch
import ch.brickinventoryapp.ui.components.ListHeader
import ch.brickinventoryapp.ui.components.withBarCollapse

/** Sets | Parts | Minifigures above the collection's three destinations (CollectionSwitch). */
@Composable
internal fun CollectionToggle(current: Any, onChoice: (Any) -> Unit, modifier: Modifier = Modifier) {
    val texts = listOf(R.string.nav_sets, R.string.nav_parts, R.string.nav_minifigs)
    val targets = COLLECTION_TARGETS.zip(texts).map { (target, text) -> target to stringResource(text) }
    CollectionSwitch<Any?>(options = targets, chosen = current, onChoice = { if (it != null) onChoice(it) }, modifier = modifier)
}

/**
 * The switcher above the content, unless a ListAndDetail took it into its list column. On a phone at large font
 * the side bar is forced: there it yields with the app bar, or it and the search left room for hardly one set.
 */
@Composable
internal fun SwitcherAbove(switcher: ListHeader?, narrow: Boolean, collapsed: () -> Float) {
    if (switcher == null || switcher.placed) return
    Box(if (narrow) Modifier.withBarCollapse(collapsed) else Modifier) { switcher.content() }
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
