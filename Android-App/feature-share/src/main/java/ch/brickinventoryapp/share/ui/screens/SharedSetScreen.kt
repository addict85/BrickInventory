package ch.brickinventoryapp.share.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.material3.Card
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import ch.brickinventoryapp.dataapi.share.SharedInstruction
import ch.brickinventoryapp.dataapi.share.SharedSetDetail
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.share.ui.viewmodel.ShareProblem
import ch.brickinventoryapp.share.ui.viewmodel.SharedSetState
import ch.brickinventoryapp.ui.components.DetailTopAppBar
import ch.brickinventoryapp.ui.components.ErrorHint
import ch.brickinventoryapp.ui.components.HintText
import ch.brickinventoryapp.ui.components.LoadCircle
import ch.brickinventoryapp.ui.theme.ReadingWidth
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.theme.centeredUntil
import ch.brickinventoryapp.ui.util.openExtern
import ch.brickinventoryapp.uiinventory.ui.InstructionLine
import ch.brickinventoryapp.uiinventory.ui.SectionCard
import ch.brickinventoryapp.uistate.ErrorClass
import kotlinx.coroutines.launch

/**
 * One shared set, view only: its figures and the instructions the catalog has for it, drawn as in the owner's set
 * detail. A PDF opens in the app's viewer with the guest session; a source page without a file in the browser.
 */
@Composable
public fun SharedSetScreen(
    state: SharedSetState,
    setNumber: String,
    image: suspend (String) -> ImageBitmap?,
    /** What may go to the browser (AddressRules.external); null keeps the address in the app. */
    external: (String) -> String?,
    onOpenPdf: (SharedInstruction) -> Unit,
    onRetry: () -> Unit,
    onBack: () -> Unit,
) {
    val snackbar = remember { SnackbarHostState() }
    val scope = rememberCoroutineScope()
    val ctx = LocalContext.current
    val noApp = stringResource(R.string.common_no_app_to_open)
    val open: (SharedInstruction) -> Unit = { i ->
        if (i.hasFile) {
            onOpenPdf(i)
        } else if (!openExtern(ctx, external(i.url))) {
            scope.launch { snackbar.showSnackbar(noApp) }
        }
    }
    val title = (state as? SharedSetState.Ready)?.detail?.set?.name ?: setNumber
    Scaffold(
        snackbarHost = { SnackbarHost(snackbar) },
        topBar = { DetailTopAppBar(title, onBack, subtitle = setNumber, close = false) },
    ) { inner ->
        LazyColumn(
            Modifier.fillMaxSize().padding(inner).testTag("shared-set"),
            contentPadding = PaddingValues(vertical = Spacing.large),
            verticalArrangement = Arrangement.spacedBy(Spacing.medium),
        ) {
            when (state) {
                SharedSetState.Loading -> item(key = "loading") { LoadCircle() }
                is SharedSetState.Failure -> item(key = "failure") { Failure(state.problem, onRetry) }
                is SharedSetState.Ready -> detail(state.detail, image, open)
            }
        }
    }
}

private fun LazyListScope.detail(
    detail: SharedSetDetail,
    image: suspend (String) -> ImageBitmap?,
    open: (SharedInstruction) -> Unit,
) {
    val set = detail.set
    item(key = "head") {
        Card(Modifier.centeredUntil(ReadingWidth.form).padding(horizontal = Spacing.large)) {
            Row(Modifier.fillMaxWidth().padding(Spacing.medium), horizontalArrangement = Arrangement.spacedBy(Spacing.medium)) {
                SharedImage(set.image, image, Modifier.testTag("shared-set-image"), zoomName = set.name ?: set.setNumber)
                Column(Modifier.weight(1f)) {
                    Text(set.name ?: set.setNumber, fontWeight = FontWeight.SemiBold)
                    val condition = Condition.from(set.condition)?.let {
                        stringResource(if (it == Condition.USED) R.string.condition_used else R.string.condition_new)
                    }
                    val line = listOfNotNull(set.setNumber, set.year?.toString(), set.theme, condition)
                    Text(line.joinToString(" · "), style = MaterialTheme.typography.bodySmall)
                    set.pieces?.let { Text("${stringResource(R.string.detail_pieces)}: $it", style = MaterialTheme.typography.bodySmall) }
                }
                Text(stringResource(R.string.share_quantity, set.quantity), style = MaterialTheme.typography.titleSmall)
            }
        }
    }
    item(key = "instructions") {
        val list = detail.instructions
        SectionCard(
            if (list.isEmpty()) {
                stringResource(R.string.detail_instructions)
            } else {
                stringResource(R.string.detail_instructions_with_count, list.size)
            },
        ) {
            if (list.isEmpty()) {
                Text(
                    stringResource(R.string.share_no_instructions),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            list.forEachIndexed { index, i ->
                if (index > 0) {
                    HorizontalDivider(Modifier.padding(vertical = Spacing.tiny), color = MaterialTheme.colorScheme.outlineVariant)
                }
                InstructionLine(
                    i.description ?: stringResource(R.string.detail_instruction_default),
                    i.url,
                    onOpen = { open(i) },
                    modifier = Modifier.testTag("shared-instruction-${if (i.manual) "own-" else ""}${i.id}"),
                )
            }
        }
    }
}

@Composable
private fun Failure(problem: ShareProblem, onRetry: () -> Unit) {
    if (problem == ShareProblem.Offline) {
        ErrorHint(null, onRetry, ErrorClass.OFFLINE)
        return
    }
    val text = problemText(problem, "")
    Column(
        Modifier.fillMaxWidth().padding(horizontal = Spacing.large),
        verticalArrangement = Arrangement.spacedBy(Spacing.medium),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        HintText(text.symbol, text.title, text.text.ifBlank { null })
        OutlinedButton(onClick = onRetry) { Text(stringResource(R.string.common_retry)) }
    }
}
