package ch.brickinventoryapp.collection.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.outlined.Circle
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.withFont
import ch.brickinventoryapp.ui.theme.AppCard
import ch.brickinventoryapp.ui.theme.Spacing

/**
 * The first steps on an empty collection, the same three as in the web app (components/first-steps.js): the
 * Rebrickable key for an administrator, the first set (the buttons above) and the app, which is paired by
 * being signed in here. The app cannot read the key's state, so that step names where it is set.
 */
@Composable
internal fun GalleryFirstSteps(admin: Boolean) {
    AppCard(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(Spacing.large), verticalArrangement = Arrangement.spacedBy(Spacing.small)) {
            Text(
                stringResource(R.string.first_steps_title),
                Modifier.semantics { heading() },
                style = MaterialTheme.typography.titleSmall,
                fontWeight = FontWeight.SemiBold,
            )
            if (admin) FirstStep(stringResource(R.string.first_steps_key), done = false, stringResource(R.string.first_steps_key_where))
            FirstStep(stringResource(R.string.first_steps_first_set), done = false)
            FirstStep(stringResource(R.string.first_steps_pair), done = true)
        }
    }
}

/** One step: a ring while open, a check mark when done; TalkBack hears „erledigt“ instead of the icon. */
@Composable
private fun FirstStep(text: String, done: Boolean, hint: String? = null) {
    val doneText = stringResource(R.string.first_steps_done)
    Row(
        Modifier.fillMaxWidth().semantics(mergeDescendants = true) { if (done) stateDescription = doneText },
        horizontalArrangement = Arrangement.spacedBy(Spacing.small),
        verticalAlignment = Alignment.Top,
    ) {
        Icon(
            if (done) Icons.Default.CheckCircle else Icons.Outlined.Circle,
            null,
            Modifier.size(withFont(20.dp)),
            tint = if (done) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Column {
            Text(text, color = if (done) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onSurface)
            if (hint != null) {
                Text(hint, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}
