package ch.brickinventoryapp.account.ui.screens

import android.content.Context
import android.content.Intent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.BugReport
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import ch.brickinventoryapp.auth.SecretClipboard
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.LocalCrashReports
import ch.brickinventoryapp.ui.components.Prompt
import ch.brickinventoryapp.ui.components.SettingsCard
import ch.brickinventoryapp.ui.components.windowEdge
import ch.brickinventoryapp.ui.theme.Spacing
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * „Letzter Absturz“: only when this device kept a report. The person reads, copies or shares it themselves; the app
 * never sends it anywhere. Read off the main thread, the file holds up to 64 KB.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun CrashReportCard() {
    val reports = LocalCrashReports.current
    var version by rememberSaveable { mutableIntStateOf(0) }
    val report by produceState<String?>(null, reports, version) { value = withContext(Dispatchers.IO) { reports.latest() } }
    val text = report ?: return
    var shown by rememberSaveable { mutableStateOf(false) }
    var deleteAsk by rememberSaveable { mutableStateOf(false) }
    val ctx = LocalContext.current
    val title = stringResource(R.string.crash_report_title)
    SettingsCard(title = title, icon = Icons.Default.BugReport) {
        Text(stringResource(R.string.crash_report_hint), style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(text.lineSequence().firstOrNull { it.startsWith("Time:") }.orEmpty(), style = MaterialTheme.typography.bodyMedium)
        FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Spacing.small)) {
            TextButton(onClick = { shown = true }) { Text(stringResource(R.string.crash_report_show)) }
            TextButton(onClick = { SecretClipboard.copy(ctx, title, text) }) { Text(stringResource(R.string.crash_report_copy)) }
            TextButton(onClick = { shareReport(ctx, title, text) }) { Text(stringResource(R.string.crash_report_share)) }
            TextButton(onClick = { deleteAsk = true }) { Text(stringResource(R.string.crash_report_delete)) }
        }
    }
    if (shown) {
        AlertDialog(
            onDismissRequest = { shown = false },
            modifier = Modifier.windowEdge(),
            title = { Text(title) },
            text = { Text(text, Modifier.verticalScroll(rememberScrollState()), fontFamily = FontFamily.Monospace,
                style = MaterialTheme.typography.bodySmall) },
            confirmButton = { TextButton(onClick = { shown = false }) { Text(stringResource(R.string.detail_close)) } },
        )
    }
    if (deleteAsk) {
        Prompt(
            title = stringResource(R.string.crash_report_delete_title),
            text = stringResource(R.string.crash_report_delete_text),
            confirm = stringResource(R.string.crash_report_delete),
            onConfirm = { deleteAsk = false; reports.delete(); version++ },
            onCancel = { deleteAsk = false },
            symbol = Icons.Default.Delete,
        )
    }
}

/** Only on tap and through the system's chooser: the person decides where the report goes. */
private fun shareReport(ctx: Context, title: String, text: String) {
    val send = Intent(Intent.ACTION_SEND).apply {
        type = "text/plain"
        putExtra(Intent.EXTRA_SUBJECT, title)
        putExtra(Intent.EXTRA_TEXT, text)
    }
    runCatching { ctx.startActivity(Intent.createChooser(send, title)) }
}
