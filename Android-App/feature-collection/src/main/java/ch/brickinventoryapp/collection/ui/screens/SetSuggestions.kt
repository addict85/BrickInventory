package ch.brickinventoryapp.collection.ui.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import ch.brickinventoryapp.model.domain.CatalogSetView
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.theme.Spacing
import kotlinx.coroutines.delay

/** Longest text the field takes by name; the server cuts its search there too. */
internal const val QUERY_MAX = 64

/** As on the web: fewer characters match half the catalog, and each keystroke would ask. */
private const val MIN_CHARS = 2
private const val PAUSE_MS = 200L

/**
 * The catalog's sets for [text] under the number field; a tap puts the number in. Once the
 * field holds a picked number, the list goes away instead of repeating that one set.
 */
@Composable
internal fun SetSuggestions(text: String, suggest: suspend (String) -> List<CatalogSetView>, onPick: (String) -> Unit) {
    var items by remember { mutableStateOf(emptyList<CatalogSetView>()) }
    val query = text.trim()
    LaunchedEffect(query) {
        items = emptyList()
        if (query.length < MIN_CHARS) return@LaunchedEffect
        delay(PAUSE_MS)
        items = suggest(query)
    }
    if (items.isEmpty() || items.any { it.setNumber.equals(query, ignoreCase = true) }) return
    Column(Modifier.fillMaxWidth()) {
        Text(stringResource(R.string.gallery_suggestions), style = MaterialTheme.typography.labelMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant)
        items.forEach { s ->
            Text(
                listOfNotNull(s.setNumber, s.name, s.year?.toString()).joinToString(" · "),
                modifier = Modifier.fillMaxWidth().clickable(role = Role.Button) { onPick(s.setNumber) }
                    .padding(vertical = Spacing.small),
                style = MaterialTheme.typography.bodyMedium,
            )
        }
    }
}
