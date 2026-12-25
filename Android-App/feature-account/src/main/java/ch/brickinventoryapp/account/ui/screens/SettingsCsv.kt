package ch.brickinventoryapp.account.ui.screens

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.account.ui.CsvUploadUiState
import ch.brickinventoryapp.account.ui.viewmodel.CSV_MAX_BYTES
import ch.brickinventoryapp.model.domain.CsvFailedRowView
import ch.brickinventoryapp.model.domain.CsvImportKind
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.ErrorMessage
import ch.brickinventoryapp.ui.components.Section
import ch.brickinventoryapp.ui.components.rememberMessages
import ch.brickinventoryapp.ui.components.secondaryButtonColors
import ch.brickinventoryapp.ui.components.secondaryButtonRand
import ch.brickinventoryapp.ui.title
import ch.brickinventoryapp.uistate.errorMessage
import ch.brickinventoryapp.uistate.running
import kotlinx.coroutines.launch
import java.io.OutputStream

/**
 * Upload a CSV file — sets, parts, minifigures, watchlist or price alerts, via the same addresses as the web
 * app. The progress afterward comes over the existing channel: the import keeps running on the server even if
 * the app is closed.
 */
@Composable
internal fun CsvImportCard(
    csvState: CsvUploadUiState,
    onFile: (CsvImportKind, android.net.Uri) -> Unit,
    onClose: () -> Unit,
    /** Saves the whole collection; the argument opens the file the user picked. */
    onExport: (() -> OutputStream?) -> Unit = {},
) {
    // Which kind was meant by the tap — the file picker contract only delivers the
    // Uri, not the button. rememberSaveable, not remember: the file picker is
    // a foreign app, and the system may kill this process while it runs;
    // if the value fell back to SETS, a parts file would end up in the wrong table.
    var selectedKind by rememberSaveable { mutableStateOf(CsvImportKind.SETS) }
    val selection = androidx.activity.compose.rememberLauncherForActivityResult(
        androidx.activity.result.contract.ActivityResultContracts.OpenDocument()
    ) { uri -> if (uri != null) onFile(selectedKind, uri) }

    // `text/*` AND `text/comma-separated-values`: some file managers
    // give a .csv the type `application/vnd.ms-excel`, others none at all.
    // Filtered too tightly, the file would be grayed out in the picker with
    // no way to tell why.
    val types = arrayOf(
        "text/csv",
        "text/comma-separated-values",
        "text/plain",
        "application/vnd.ms-excel",
        "application/octet-stream"
    )

    Text(
        stringResource(
            R.string.csv_upload_hint,
            (CSV_MAX_BYTES / 1024 / 1024).toInt()
        ),
        style = MaterialTheme.typography.bodyMedium,
        color = MaterialTheme.colorScheme.onSurfaceVariant
    )

    Section(title = null, innerGap = false) {
        listOf(
            CsvKind(CsvImportKind.SETS, R.string.csv_upload_sets, R.string.csv_desc_sets, R.string.csv_format_sets),
            CsvKind(CsvImportKind.PARTS, R.string.csv_upload_parts, R.string.csv_desc_parts, R.string.csv_format_parts),
            CsvKind(CsvImportKind.MINIFIGS, R.string.csv_upload_figs, R.string.csv_desc_figs, R.string.csv_format_figs),
            CsvKind(CsvImportKind.WANTED_LIST, R.string.csv_upload_wanted, R.string.csv_desc_wanted, R.string.csv_format_wanted),
            CsvKind(CsvImportKind.PRICE_ALARMS, R.string.csv_upload_alerts, R.string.csv_desc_alerts, R.string.csv_format_alerts),
        ).forEachIndexed { i, (kind, title, content, _) ->
            if (i > 0) HorizontalDivider()
            ListItem(
                // What's inside in plain words; the file's column names stand folded below.
                supportingContent = { Text(stringResource(content), style = MaterialTheme.typography.bodySmall) },
                leadingContent = { Icon(Icons.Default.UploadFile, null, tint = MaterialTheme.colorScheme.primary) },
                // The spinner sits on the row whose import is running — the others stay still.
                trailingContent = if (csvState.upload.running && csvState.kind == kind) {
                    { CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp) }
                } else {
                    null
                },
                colors = ListItemDefaults.colors(containerColor = Color.Transparent),
                modifier = Modifier.clickable(
                    enabled = !csvState.upload.running,
                    role = Role.Button,
                    onClickLabel = stringResource(R.string.cd_csv_choose_file),
                ) {
                    selectedKind = kind
                    selection.launch(types)
                }.alpha(if (csvState.upload.running && csvState.kind != kind) 0.6f else 1f),
            ) { Text(stringResource(title)) }
        }
    }
    CsvFeedback(csvState, onClose)
    TechnicalColumns()
    Section(title = stringResource(R.string.csv_export_title)) {
        Text(stringResource(R.string.csv_export_hint), style = MaterialTheme.typography.bodyMedium)
        ExportButton(csvState, onExport)
    }
}

/**
 * The web's ZIP, saved where the user picks (Storage Access Framework): no storage permission, and the file
 * stays theirs, outside the app. The name carries the day, as the web's download does.
 */
@Composable
private fun ExportButton(csvState: CsvUploadUiState, onExport: (() -> OutputStream?) -> Unit) {
    val ctx = LocalContext.current
    val save = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/zip")) { uri ->
        if (uri != null) onExport { ctx.contentResolver.openOutputStream(uri) }
    }
    OutlinedButton(
        onClick = { save.launch("brickinventory-export-${java.time.LocalDate.now()}.zip") },
        enabled = !csvState.export.running,
        colors = secondaryButtonColors(),
        border = secondaryButtonRand(!csvState.export.running),
        modifier = Modifier.testTag(CSV_EXPORT),
    ) {
        Icon(Icons.Default.Download, null)
        Text(stringResource(R.string.csv_export_button))
    }
    when {
        csvState.export.running -> LinearProgressIndicator(Modifier.fillMaxWidth())
        csvState.exported -> Text(
            stringResource(R.string.csv_export_saved),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.primary,
        )
    }
    csvState.export.errorMessage?.let { ErrorMessage(it, style = MaterialTheme.typography.bodySmall) }
}

internal const val CSV_EXPORT = "csv-export"

/**
 * The column names of the files, for whoever writes one by hand. Folded: raw, they read like program
 * code and pushed the plain description of each kind out of view.
 */
@Composable
private fun TechnicalColumns() {
    var open by rememberSaveable { mutableStateOf(false) }
    Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp)
            .toggleable(value = open, role = Role.Switch, onValueChange = { open = it }),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(stringResource(R.string.csv_columns_show), Modifier.weight(1f), style = MaterialTheme.typography.titleSmall)
        Icon(
            if (open) Icons.Default.ExpandLess else Icons.Default.ExpandMore,
            null,
            tint = MaterialTheme.colorScheme.onSurfaceVariant
        )
    }
    if (!open) return
    Text(
        stringResource(R.string.csv_columns_hint),
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant
    )
    for ((title, columns) in listOf(
        R.string.csv_upload_sets to R.string.csv_format_sets,
        R.string.csv_upload_parts to R.string.csv_format_parts,
        R.string.csv_upload_figs to R.string.csv_format_figs,
        R.string.csv_upload_wanted to R.string.csv_format_wanted,
        R.string.csv_upload_alerts to R.string.csv_format_alerts
    )) {
        Text(stringResource(title).trimEnd('…'), style = MaterialTheme.typography.labelLarge)
        Text(
            stringResource(columns),
            style = MaterialTheme.typography.bodySmall,
            fontFamily = FontFamily.Monospace,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
    }
}

/** What the last import brought in, or why it failed; either can be collapsed. */
@Composable
private fun CsvFeedback(csvState: CsvUploadUiState, onClose: () -> Unit) {
    val outcome = csvState.outcome
    if (outcome != null) {
        Text(
            // Four numbers, in English two of them coincide ("row/rows",
            // "error/errors"). A <plurals> only matches one, hence four
            // fragments in one frame — also "new" and "updated", so the frame
            // carries no %d that Lint would flag.
            stringResource(
                R.string.csv_upload_result,
                pluralStringResource(R.plurals.csv_upload_rows, outcome.total, outcome.total),
                pluralStringResource(R.plurals.csv_upload_new, outcome.newCreated, outcome.newCreated),
                pluralStringResource(R.plurals.csv_upload_updated, outcome.updated, outcome.updated),
                pluralStringResource(R.plurals.csv_upload_errors, outcome.errors, outcome.errors)
            ),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.primary
        )
        if (outcome.failed.isNotEmpty()) FailedRows(outcome.failed)
        TextButton(onClick = onClose) { Text(stringResource(R.string.csv_upload_close)) }
    }
    csvState.upload.errorMessage?.let { error ->
        ErrorMessage(error, style = MaterialTheme.typography.bodySmall)
        TextButton(onClick = onClose) { Text(stringResource(R.string.csv_upload_close)) }
    }
}

/** An import kind: what it is, what's inside (plain text) and what the file's columns are called. */
private data class CsvKind(
    val kind: CsvImportKind,
    val title: Int,
    val content: Int,
    val columns: Int,
)

/** The rows the server refused, a few named and all of them as a file to fix and read in again. */
@Composable
private fun FailedRows(rows: List<CsvFailedRowView>) {
    val ctx = LocalContext.current
    val saved = stringResource(R.string.csv_failed_rows_saved)
    val notSaved = stringResource(R.string.csv_failed_rows_not_saved)
    val messages = rememberMessages()
    val scope = rememberCoroutineScope()
    val save = rememberLauncherForActivityResult(
        ActivityResultContracts.CreateDocument("text/csv")
    ) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        // A provider without a stream fails just as one that throws: either way the file is not there.
        val written = runCatching {
            ctx.contentResolver.openOutputStream(uri)?.use { it.write(failedRowsCsv(rows).toByteArray()) } != null
        }.getOrDefault(false)
        scope.launch { messages.showSnackbar(if (written) saved else notSaved) }
    }
    Text(
        stringResource(R.string.csv_failed_rows_title),
        style = MaterialTheme.typography.titleSmall,
        modifier = Modifier.semantics { heading() }
    )
    rows.take(FAILED_ROWS_SHOWN).forEach {
        Text(
            stringResource(R.string.csv_failed_row, it.row, it.item.ifBlank { "—" }, it.reason),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.error
        )
    }
    if (rows.size > FAILED_ROWS_SHOWN) {
        Text(stringResource(R.string.csv_failed_rows_more, rows.size - FAILED_ROWS_SHOWN), style = MaterialTheme.typography.bodySmall)
    }
    OutlinedButton(
        onClick = { save.launch("failed-rows.csv") },
        colors = secondaryButtonColors(),
        border = secondaryButtonRand()
    ) { Text(stringResource(R.string.csv_failed_rows_save)) }
}

/** The same columns as the web's download: row, what it named, why it failed. */
internal fun failedRowsCsv(rows: List<CsvFailedRowView>): String {
    val cell = { v: String -> "\"" + v.replace("\"", "\"\"") + "\"" }
    return (listOf("\"row\",\"item\",\"error\"") + rows.map { "${it.row},${cell(it.item)},${cell(it.reason)}" })
        .joinToString("\n", postfix = "\n")
}

/** How many failed rows the page names before it only counts the rest. */
private const val FAILED_ROWS_SHOWN = 5
