package ch.brickinventoryapp.login.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.BrandsHeader
import ch.brickinventoryapp.ui.components.withFont
import ch.brickinventoryapp.ui.theme.Spacing

/** Brand, language and, for an http address left by an older version ([legacyUrl]), the way to https. */
@Composable
internal fun ColumnScope.SetupHeader(language: String, onLanguage: ((String) -> Unit)?, legacyUrl: String?) {
    BrandsHeader(subtitle = stringResource(R.string.setup_subtitle))
    onLanguage?.let { LanguageButton(language, it, Modifier.align(Alignment.CenterHorizontally)) }
    if (legacyUrl != null) {
        Spacer(Modifier.height(Spacing.large))
        LegacyStockCard(legacyUrl)
    }
}

/**
 * A hint with instructions, not an error: a neutral surface with a border and lock,
 * because it is about encryption. primaryContainer was pink in Noppe and looked
 * like a malfunction with the info icon. The steps as a list instead of flowing text.
 */
@Composable
private fun LegacyStockCard(currentUrl: String) {
    Card(
        modifier = Modifier.fillMaxWidth(),
        colors = CardDefaults.cardColors(
            containerColor = MaterialTheme.colorScheme.surface,
            contentColor = MaterialTheme.colorScheme.onSurface
        ),
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
    ) {
        Row(Modifier.padding(Spacing.large), horizontalArrangement = Arrangement.spacedBy(Spacing.medium)) {
            Icon(
                Icons.Default.Lock,
                null,
                Modifier.size(withFont(24.dp)),
                tint = MaterialTheme.colorScheme.primary
            )
            Column(verticalArrangement = Arrangement.spacedBy(Spacing.small)) {
                Text(stringResource(R.string.setup_legacy_stock_title), fontWeight = FontWeight.Bold)
                Text(
                    stringResource(R.string.setup_legacy_stock_text, currentUrl),
                    style = MaterialTheme.typography.bodyMedium
                )
                listOf(R.string.setup_legacy_stock_step_qr, R.string.setup_legacy_stock_step_address)
                    .forEachIndexed { i, step ->
                        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.small)) {
                            // A fixed digit column with tabular figures: "1." is narrower than
                            // "2.", and the steps started at different distances from the left.
                            Text(
                                "${i + 1}.",
                                Modifier.width(withFont(20.dp)),
                                style = MaterialTheme.typography.bodyMedium.copy(fontFeatureSettings = "tnum"),
                                fontWeight = FontWeight.SemiBold
                            )
                            Text(stringResource(step), style = MaterialTheme.typography.bodyMedium)
                        }
                    }
                Text(
                    stringResource(R.string.setup_legacy_stock_after),
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }
    }
}
