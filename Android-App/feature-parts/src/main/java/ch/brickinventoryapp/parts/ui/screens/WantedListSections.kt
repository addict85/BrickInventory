package ch.brickinventoryapp.parts.ui.screens

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.parts.ui.WantedFiles
import ch.brickinventoryapp.parts.ui.WantedUiState
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.SegmentChoice
import ch.brickinventoryapp.ui.components.announce
import ch.brickinventoryapp.ui.components.withFont
import ch.brickinventoryapp.ui.theme.LocalStatusColors
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.theme.windowSurface
import ch.brickinventoryapp.ui.util.fmtInt
import kotlinx.coroutines.launch

/** How many pieces are missing right now, announced as it changes; the sign too, not only the color. */
@Composable
internal fun MissingCount(missing: Int, modifier: Modifier = Modifier) {
    val color = if (missing > 0) MaterialTheme.colorScheme.error else LocalStatusColors.current.success
    Row(modifier, Arrangement.spacedBy(Spacing.tiny), Alignment.CenterVertically) {
        Icon(if (missing > 0) Icons.Default.Warning else Icons.Default.Check, null, Modifier.size(withFont(18.dp)), color)
        Text(
            missingText(missing),
            Modifier.announce(),
            color = color,
            style = MaterialTheme.typography.titleSmall,
            fontWeight = FontWeight.SemiBold,
        )
    }
}

@Composable
internal fun missingText(missing: Int): String =
    if (missing > 0) pluralStringResource(R.plurals.parts_missing, missing, fmtInt(missing)) else stringResource(R.string.partslist_all_present)

/** The condition every entry of the wanted list asks for. */
@Composable
internal fun WantedCondition(chosen: Condition?, onChoice: (Condition?) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(Spacing.tiny)) {
        Text(stringResource(R.string.partslist_bl_condition), style = MaterialTheme.typography.labelLarge)
        SegmentChoice(
            options = listOf(
                null to stringResource(R.string.partslist_bl_any),
                Condition.NEW to stringResource(R.string.condition_new),
                Condition.USED to stringResource(R.string.condition_used),
            ),
            chosen = chosen,
            onChoice = onChoice,
        )
    }
}

/** Icon and label of the export's button; only the icon turns into a spinner, so the row does not jump. */
@Composable
internal fun WantedLabel(running: Boolean) {
    if (running) {
        CircularProgressIndicator(Modifier.size(16.dp), color = LocalContentColor.current, strokeWidth = 2.dp)
    } else {
        Icon(Icons.Default.Download, null, Modifier.size(withFont(16.dp)))
    }
    Spacer(Modifier.width(Spacing.tiny))
    Text(stringResource(R.string.partslist_bl_xml))
}

/**
 * Saves a finished wanted list where the person picks, one system dialog per file, then says what is in it and names
 * what is not. A device without a document provider shares the text instead.
 */
@Composable
internal fun WantedSaver(state: WantedUiState, setNumber: String?, messages: SnackbarHostState, onHandled: () -> Unit) {
    val ctx = LocalContext.current
    val words = LocalResources.current
    val scope = rememberCoroutineScope()
    // Which file the open dialog is for; survives the system dialog's rotation.
    var at by rememberSaveable { mutableIntStateOf(0) }
    var left by rememberSaveable { mutableStateOf(emptyList<String>()) }
    val files = state.files

    fun say(text: String) { scope.launch { messages.showSnackbar(text) } }

    fun finished(saved: WantedFiles) {
        say(words.getQuantityString(R.plurals.partslist_bl_exported, saved.entries, saved.entries))
        left = saved.withoutColor
        onHandled()
    }
    val save = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument(XML)) { target ->
        when {
            target == null || files == null -> onHandled()
            !written(ctx, target, files.files[at]) -> {
                say(words.getString(R.string.csv_failed_rows_not_saved))
                onHandled()
            }
            at < files.files.lastIndex -> at++
            else -> finished(files)
        }
    }
    LaunchedEffect(files) {
        at = 0
        if (files == null || files.files.isNotEmpty()) {
            if ((files?.files?.size ?: 0) > 1) say(words.getString(R.string.partslist_bl_split, files?.files?.size))
            return@LaunchedEffect
        }
        // Nothing to save: either nothing is missing, or no color of what is missing is known.
        if (files.withoutColor.isEmpty()) say(words.getString(R.string.partslist_bl_none_missing))
        left = files.withoutColor
        onHandled()
    }
    var asked by rememberSaveable { mutableStateOf<Int?>(null) }
    LaunchedEffect(files, at) {
        if (files == null) asked = null
        if (files == null || files.files.isEmpty() || asked == at) return@LaunchedEffect
        // A rotation under the open dialog must not open it a second time.
        asked = at
        val name = fileName(setNumber, at, files.files.size)
        if (runCatching { save.launch(name) }.isSuccess) return@LaunchedEffect
        shared(ctx, name, files.files[at])
        if (at < files.files.lastIndex) at++ else finished(files)
    }
    if (left.isNotEmpty()) WithoutColor(left) { left = emptyList() }
}

/** What had to stay out of the file, until it has been read: a message would pass by next to „exported“. */
@Composable
private fun WithoutColor(parts: List<String>, onSeen: () -> Unit) {
    val title = stringResource(R.string.partslist_bl_no_color_title)
    AlertDialog(
        containerColor = windowSurface(),
        onDismissRequest = onSeen,
        modifier = Modifier.semantics { paneTitle = title },
        confirmButton = { TextButton(onClick = onSeen) { Text(stringResource(R.string.common_ok)) } },
        title = { Text(title, Modifier.semantics { heading() }) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), Arrangement.spacedBy(Spacing.tiny)) {
                Text(pluralStringResource(R.plurals.partslist_bl_no_color, parts.size, parts.size))
                parts.forEach { Text(it, style = MaterialTheme.typography.bodySmall) }
            }
        },
    )
}

private fun fileName(setNumber: String?, at: Int, of: Int) =
    "bricklink-wanted" + (setNumber?.let { "-$it" } ?: "") + (if (of > 1) "-${at + 1}" else "") + ".xml"

private fun written(ctx: Context, target: Uri, text: String): Boolean = runCatching {
    ctx.contentResolver.openOutputStream(target, "wt")?.use { it.write(text.toByteArray()) } != null
}.getOrDefault(false)

private fun shared(ctx: Context, title: String, text: String) {
    val send = Intent(Intent.ACTION_SEND).apply {
        type = "text/plain"
        putExtra(Intent.EXTRA_TEXT, text)
        putExtra(Intent.EXTRA_TITLE, title)
    }
    runCatching { ctx.startActivity(Intent.createChooser(send, title)) }
}

private const val XML = "text/xml"
