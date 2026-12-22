package ch.brickinventoryapp.finances.ui.screens

import android.view.WindowManager
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.Print
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.style.TextAlign
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import ch.brickinventoryapp.dataapi.instructions.InstructionFiles
import ch.brickinventoryapp.dataapi.share.SharedPdf
import ch.brickinventoryapp.finances.ui.pdf.PagesRenderer
import ch.brickinventoryapp.finances.ui.pdf.PdfError
import ch.brickinventoryapp.finances.ui.pdf.PdfLoadState
import ch.brickinventoryapp.finances.ui.pdf.PdfSource
import ch.brickinventoryapp.finances.ui.pdf.PdfWriter
import ch.brickinventoryapp.finances.ui.viewmodel.PdfViewerViewModel
import ch.brickinventoryapp.finances.ui.viewmodel.pdfMaySavedBecome
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.DetailTopAppBar
import ch.brickinventoryapp.ui.components.ErrorHint
import ch.brickinventoryapp.ui.components.MessageHost
import ch.brickinventoryapp.ui.components.StateHint
import ch.brickinventoryapp.ui.components.ThrottledAnnouncement
import ch.brickinventoryapp.ui.components.WithTooltip
import ch.brickinventoryapp.ui.components.rememberMessages
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.util.fmtShare
import ch.brickinventoryapp.uistate.ErrorAction
import ch.brickinventoryapp.uistate.ErrorClass
import kotlinx.coroutines.launch
import kotlin.math.ceil

/**
 * In-app PDF viewer: streamed and encrypted onto disk ([InstructionFiles]), shown from a nameless [PdfSource]. „Herunterladen“
 * copies the loaded file; a DownloadManager fetch would not know the bearer token.
 */
// Zoom factor relative to "page fills the width", so 1 is the lower limit (as in the web UI).
internal const val PDF_ZOOM_MIN = 1f
internal const val PDF_ZOOM_MAX = 5f
internal const val PDF_ZOOM_STEP = 1.25f      // one tap on + or −
internal const val PDF_ZOOM_DOUBLE_TAP = 2.5f    // double tap out of 1x

/**
 * At which step it is rendered — 1, 2 or 3 times the container width. Steps instead of stepless: the factor
 * changes with every frame of the gesture, and every change costs one PdfRenderer pass; this way it is at
 * most two on the way from 1x to 5x.
 */
internal fun renderLevel(zoom: Float): Int = ceil(zoom).toInt().coerceIn(1, 3)

/**
 * Keeps the screen on WHILE LOADING: if the display goes off, Android
 * briefly disconnects the network (depending on device/Wi-Fi sleep). Free again afterward (battery).
 */
@Composable
private fun KeepScreenOnWhile(isLoading: Boolean) {
    val ctx = LocalContext.current
    DisposableEffect(isLoading) {
        val window = ctx.findActivity()?.window
        if (isLoading) {
            window?.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        } else {
            window?.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
        onDispose { window?.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) }
    }
}

/**
 * The viewer at the navigation destination: fetches the ViewModel and triggers the loading.
 * The screen underneath now only gets the state.
 */
// A deliberate exception to LoadInComposable: a download of up to 300 MB must not stop five seconds
// after the screen goes to the background (WHILE_SHOWN); open() loads each address once per ViewModel.
@Suppress("LoadInComposable")
@Composable
internal fun PdfViewerRoute(
    pdfUrl: String,
    title: String,
    /** The viewer loads only addresses of this server (pdfInViewer). */
    serverUrl: String,
    onBack: () -> Unit,
    /** A share's instruction: loaded with the guest session, not from [serverUrl]. */
    shared: SharedPdf? = null,
    vm: PdfViewerViewModel = hiltViewModel(),
) {
    LaunchedEffect(pdfUrl, serverUrl, shared) { vm.open(pdfUrl, serverUrl, shared) }
    val state by vm.state.collectAsStateWithLifecycle()
    PdfViewerScreen(
        state = state,
        title = title,
        savable = remember(pdfUrl) { pdfMaySavedBecome(pdfUrl) },
        onBack = onBack,
        renderPage = vm.pages::page,
        write = vm.writer,
        onAgain = vm::again,
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun PdfViewerScreen(
    state: PdfLoadState,
    title: String,
    /** Download and print only where the file may leave the device (no vouchers). */
    savable: Boolean,
    onBack: () -> Unit,
    /** Renders a page off the main thread (PdfPagesSource). */
    renderPage: PagesRenderer,
    /** Writes the file for printing, off the main thread (PdfViewerViewModel's writer). */
    write: PdfWriter,
    /** „Erneut versuchen“ in the error state (PdfViewerViewModel's retry). */
    onAgain: () -> Unit,
) {
    val ctx = LocalContext.current
    // Feedback from printing and downloading on the app's message host: a
    // Toast disappeared before TalkBack had finished reading it, and carried no design.
    val messages = rememberMessages()
    val area = rememberCoroutineScope()
    val report: (String?) -> Unit = { text -> if (text != null) area.launch { messages.showSnackbar(text) } }
    // The zoom belongs here and not in PdfPages: the buttons sit in the
    // header, the gesture in the list, and the factor is shown at the bottom —
    // three places, one truth.
    var zoom by remember { mutableFloatStateOf(PDF_ZOOM_MIN) }
    val anchor = remember { ZoomAnchor() }
    // Gesture and double tap zoom around their point, the buttons (null) around the center.
    val setZoom = { newValue: Float, point: Offset? ->
        anchor.point = point
        zoom = newValue.coerceIn(PDF_ZOOM_MIN, PDF_ZOOM_MAX)
    }

    KeepScreenOnWhile(state is PdfLoadState.Downloading || state is PdfLoadState.Rendering)

    Scaffold(
        snackbarHost = { MessageHost(messages) },
        topBar = {
            // The set name as the heading, two lines at large font.
            DetailTopAppBar(
                title = title.ifBlank { "PDF" },
                onBack = onBack,
                close = false,
                actions = {
                    // Only in state Ready: both buttons work on the loaded
                    // file, a download of its own would not know the bearer token. Both only
                    // where saving is allowed: the print dialog offers „Als PDF speichern“.
                    val s = state
                    if (s is PdfLoadState.Ready) {
                        if (savable) {
                            WithTooltip(stringResource(R.string.pdfview_download)) {
                                IconButton(onClick = { report(savePdfToDownloads(ctx, s.source, title)) }) {
                                    Icon(Icons.Default.Download, contentDescription = stringResource(R.string.pdfview_download))
                                }
                            }
                            WithTooltip(stringResource(R.string.pdfview_print)) {
                                IconButton(onClick = { report(printPdf(ctx, s.source, title, write, area)) }) {
                                    Icon(Icons.Default.Print, contentDescription = stringResource(R.string.pdfview_print))
                                }
                            }
                        }
                    }
                }
            )
        }
    ) { padding ->
        Box(
            Modifier
                .fillMaxSize()
                .padding(padding)
                .background(MaterialTheme.colorScheme.surfaceVariant)
        ) {
            when (val s = state) {
                is PdfLoadState.Downloading -> DownloadProgress(s)
                is PdfLoadState.Rendering -> CenteredLoading(stringResource(R.string.pdfview_rendering))
                is PdfLoadState.Ready -> PdfPages(s.source, s.pageCount, zoom, anchor, setZoom, renderPage)
                is PdfLoadState.Error -> PdfErrorDisplay(s, onAgain)
            }
            if (state is PdfLoadState.Ready) {
                ZoomBar(
                    zoom = zoom,
                    setZoom = { setZoom(it, null) },
                    modifier = Modifier
                        .align(Alignment.BottomCenter)
                        .padding(bottom = Spacing.large)
                )
            }
        }
    }
}

@Composable
private fun DownloadProgress(s: PdfLoadState.Downloading) {
    Box(Modifier.fillMaxSize(), Alignment.Center) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(Spacing.medium),
            modifier = Modifier.padding(Spacing.veryLarge)
        ) {
            if (s.total > 0) {
                CircularProgressIndicator(progress = { s.pct / 100f })
                Text(stringResource(R.string.pdfview_loading_pct, fmtShare(s.pct / 100.0)), Modifier.clearAndSetSemantics {})
                // The percentage ticks; it is announced every ten seconds.
                ThrottledAnnouncement(stringResource(R.string.pdfview_loading_pct, fmtShare(s.pct / 100.0)))
                Text(
                    "${formatMb(s.bytes)} / ${formatMb(s.total)}",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            } else {
                CircularProgressIndicator()
                Text(stringResource(R.string.pdfview_loading_bytes, formatMb(s.bytes)), Modifier.clearAndSetSemantics {})
                ThrottledAnnouncement(stringResource(R.string.pdfview_loading_bytes, formatMb(s.bytes)))
            }
        }
    }
}

@Composable
private fun CenteredLoading(text: String) {
    Box(Modifier.fillMaxSize(), Alignment.Center) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(Spacing.medium)
        ) {
            CircularProgressIndicator()
            Text(text)
        }
    }
}

/**
 * Heading and advice by error class as everywhere in the app, the exception's
 * text („HTTP 503“) only as a cause underneath. A foreign address does not load on the
 * second try either: there only the sentence, without „Erneut versuchen“.
 */
@Composable
private fun PdfErrorDisplay(s: PdfLoadState.Error, onAgain: () -> Unit) {
    if (s.reason == PdfError.FOREIGN_HOST) {
        StateHint { Text(errorText(s.reason), textAlign = TextAlign.Center) }
    } else {
        StateHint {
            val text = s.message?.let { stringResource(R.string.pdfview_cause, it) } ?: errorText(s.reason)
            ErrorHint(text, onAgain, s.kind, s.kind.wayOut())
        }
    }
}

/** Error without a cause text: the sentence in the app's language. */
@Composable
private fun errorText(reason: PdfError): String = when (reason) {
    PdfError.FOREIGN_HOST -> stringResource(R.string.pdfview_foreign_host)
    PdfError.DOWNLOAD -> stringResource(R.string.pdfview_download_failed)
    PdfError.UNKNOWN -> stringResource(R.string.pdfview_unknown_error)
}

/** An expired download link needs a new sign-in; every other failure passes with another attempt. */
private fun ErrorClass?.wayOut(): ErrorAction = if (this == ErrorClass.LOGIN) ErrorAction.LOGIN else ErrorAction.RETRY
