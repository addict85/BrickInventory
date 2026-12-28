package ch.brickinventoryapp.finances.ui.screens

import android.app.Activity
import android.content.ContentValues
import android.content.Context
import android.content.ContextWrapper
import android.print.PrintAttributes
import android.print.PrintManager
import android.provider.MediaStore
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import ch.brickinventoryapp.finances.ui.pdf.PdfPrintAdapter
import ch.brickinventoryapp.finances.ui.pdf.PdfSource
import ch.brickinventoryapp.finances.ui.pdf.PdfWriter
import ch.brickinventoryapp.model.util.catchUnlessCancelled
import ch.brickinventoryapp.resources.R
import kotlinx.coroutines.CoroutineScope

// Prints the already loaded PDF file via the system print framework. On an
// error returns the message; success is shown by the print dialog itself.
internal fun printPdf(ctx: Context, source: PdfSource, title: String, writer: PdfWriter, scope: CoroutineScope): String? {
    return catchUnlessCancelled {
        val printManager = ctx.getSystemService(Context.PRINT_SERVICE) as PrintManager
        val jobName = title.ifBlank { ctx.getString(R.string.pdfview_default_name) }
        printManager.print(jobName, PdfPrintAdapter(source, jobName, writer, scope), PrintAttributes.Builder().build())
        null
    }.getOrElse { e ->
        withCause(ctx.getString(R.string.pdfview_print_failed), e)
    }
}

/**
 * Copy the loaded PDF file into the Downloads folder — without a second download: the DownloadManager does
 * not know our bearer token and would store the 401 answer as „anleitung.pdf“. Copying also works offline.
 * Via the MediaStore, which needs no permission. Returns the message for the snackbar.
 */
internal fun savePdfToDownloads(ctx: Context, source: PdfSource, title: String): String {
    return catchUnlessCancelled {
        val safe = (title.ifBlank { "anleitung" }).replace(Regex("[^A-Za-z0-9._-]"), "_")
        val name = if (safe.endsWith(".pdf", true)) safe else "$safe.pdf"

        // IS_PENDING hides the file
        // while it is being written — otherwise another app could
        // open it half-finished.
        val values = ContentValues().apply {
            put(MediaStore.Downloads.DISPLAY_NAME, name)
            put(MediaStore.Downloads.MIME_TYPE, "application/pdf")
            put(MediaStore.Downloads.IS_PENDING, 1)
        }
        val resolver = ctx.contentResolver
        val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
            ?: throw IllegalStateException(ctx.getString(R.string.pdfview_no_target))
        resolver.openOutputStream(uri)?.use { out -> source.inbox().use { it.copyTo(out) } }
            ?: throw IllegalStateException(ctx.getString(R.string.pdfview_write_failed))
        values.clear()
        values.put(MediaStore.Downloads.IS_PENDING, 0)
        resolver.update(uri, values, null, null)
        ctx.getString(R.string.pdfview_saved, name)
    }.getOrElse { e ->
        withCause(ctx.getString(R.string.pdfview_save_failed), e)
    }
}

/** The sentence comes first; the exception's text only as an addition, it is often technical („EACCES“). */
private fun withCause(sentence: String, e: Throwable): String =
    e.message?.takeIf { it.isNotBlank() }?.let { "$sentence ($it)" } ?: sentence

internal fun Context.findActivity(): Activity? {
    var c: Context = this
    while (c is ContextWrapper) {
        if (c is Activity) return c
        c = c.baseContext
    }
    return null
}

internal fun formatMb(bytes: Long): String {
    if (bytes <= 0) return "0 MB"
    val mb = bytes / 1_048_576.0
    // Locale EXPLICITLY: `String.format` without a Locale takes the
    // default one anyway — Lint flags that this is not written out, and it is
    // right to. Here getDefault() is also the correct choice: the number is being
    // DISPLAYED, and a German-speaking user expects „1,5 MB" with a comma.
    return if (mb >= 1024) {
        String.format(java.util.Locale.getDefault(), "%.2f GB", mb / 1024)
    } else {
        String.format(java.util.Locale.getDefault(), "%.1f MB", mb)
    }
}
