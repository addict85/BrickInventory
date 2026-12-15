package ch.brickinventoryapp.app

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.navigation.NavDestination
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavGraph.Companion.findStartDestination
import ch.brickinventoryapp.collection.ui.CollectionTarget
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.CollectionSwitch

/** Sets | Parts | Minifigures above the collection's three destinations (CollectionSwitch). */
@Composable
internal fun CollectionToggle(current: Any, onChoice: (Any) -> Unit, modifier: Modifier = Modifier) {
    val texts = listOf(R.string.nav_sets, R.string.nav_parts, R.string.nav_minifigs)
    val targets = COLLECTION_TARGETS.zip(texts).map { (target, text) -> target to stringResource(text) }
    CollectionSwitch<Any?>(options = targets, chosen = current, onChoice = { if (it != null) onChoice(it) }, modifier = modifier)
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
