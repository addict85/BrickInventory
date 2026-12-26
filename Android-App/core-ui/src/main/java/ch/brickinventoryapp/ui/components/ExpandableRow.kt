package ch.brickinventoryapp.ui.components

import androidx.compose.foundation.clickable
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.collapse
import androidx.compose.ui.semantics.expand
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import ch.brickinventoryapp.resources.R

/**
 * A row that folds a section open and shut: a button that says „eingeklappt“ or „ausgeklappt“ and offers both
 * actions. As a switch TalkBack read „ein“ or „aus“, as if a setting changed.
 */
@Composable
public fun Modifier.expandable(open: Boolean, onChange: (Boolean) -> Unit): Modifier {
    val state = stringResource(if (open) R.string.state_expanded else R.string.state_collapsed)
    val action = stringResource(if (open) R.string.common_collapse else R.string.common_expand)
    return clickable(role = Role.Button, onClickLabel = action) { onChange(!open) }.semantics {
        stateDescription = state
        val toggle = {
            onChange(!open)
            true
        }
        if (open) collapse(action = toggle) else expand(action = toggle)
    }
}
