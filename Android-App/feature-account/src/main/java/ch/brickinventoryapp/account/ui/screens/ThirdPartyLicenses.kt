package ch.brickinventoryapp.account.ui.screens

import android.content.Context
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.theme.windowSurface
import ch.brickinventoryapp.ui.util.openExtern
import org.json.JSONArray

/** One library the app ships, as the build's license report (build-logic, Licenses.kt) wrote it. */
internal data class ShippedLibrary(val name: String, val version: String, val licenses: List<String>, val url: String?)

/** The report of this build's distribution (src/<distribution>/assets); empty when a local build has none. */
internal fun shippedLibraries(ctx: Context): List<ShippedLibrary> =
    runCatching { ctx.assets.open(LICENSES_ASSET).bufferedReader().use { parseShippedLibraries(it.readText()) } }.getOrDefault(emptyList())

/** An SPDX id where there is one; Google's own terms have none and keep their name. */
internal fun parseShippedLibraries(json: String): List<ShippedLibrary> {
    val all = JSONArray(json)
    return (0 until all.length()).map { i ->
        val o = all.getJSONObject(i)
        val licenses = o.getJSONArray("licenses")
        ShippedLibrary(
            name = o.getString("name"),
            version = o.optString("version"),
            licenses = (0 until licenses.length()).map { j ->
                val l = licenses.getJSONObject(j)
                l.optString("id").takeIf { it.isNotEmpty() && !it.startsWith("LicenseRef-") } ?: l.optString("name")
            },
            url = o.optString("url").takeIf { it.startsWith("https://") },
        )
    }
}

/** „Open-Source-Lizenzen“: every shipped library with its license and, where known, its project page. */
@Composable
internal fun ThirdPartyLicensesDialog(libraries: List<ShippedLibrary>, onClose: () -> Unit) {
    val ctx = LocalContext.current
    val title = stringResource(R.string.licenses_title)
    AlertDialog(
        containerColor = windowSurface(),
        onDismissRequest = onClose,
        modifier = Modifier.semantics { paneTitle = title },
        title = { Text(title, Modifier.semantics { heading() }) },
        text = {
            LazyColumn(
                Modifier.fillMaxWidth().heightIn(max = 520.dp).testTag(LICENSES_LIST),
                verticalArrangement = Arrangement.spacedBy(Spacing.small),
            ) {
                item(key = "intro") { Text(stringResource(R.string.licenses_intro), style = MaterialTheme.typography.bodyMedium) }
                if (libraries.isEmpty()) {
                    item(key = "missing") { Text(stringResource(R.string.licenses_missing), style = MaterialTheme.typography.bodySmall) }
                }
                items(libraries, key = { "${it.name}:${it.version}" }) { lib ->
                    Column {
                        Text("${lib.name} ${lib.version}".trim(), fontWeight = FontWeight.Bold, style = MaterialTheme.typography.bodyMedium)
                        Text(
                            lib.licenses.joinToString(" / "),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        lib.url?.let { url ->
                            TextButton(onClick = { openExtern(ctx, url) }) {
                                Text(stringResource(R.string.licenses_project_page, lib.name))
                            }
                        }
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = onClose) { Text(stringResource(R.string.licenses_close)) } },
    )
}

internal const val LICENSES_ASSET = "third_party_licenses.json"
internal const val LICENSES_LIST = "licenses-list"
internal const val LICENSES_OPEN = "licenses-open"
