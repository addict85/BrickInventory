package ch.brickinventoryapp.data.util

import java.io.File

/**
 * What to do next with a cached instruction. A download writes to `<name>.part` and renames it at the end,
 * so `<name>` present means complete.
 */
internal sealed class PdfStep {
    /** The file is complete; fetch nothing. */
    object Done : PdfStep()

    /** Fetch from byte [from]; 0 sends no Range header, since `bytes=0-` would get a 206 instead of the plain 200. */
    data class Fetch(val from: Long) : PdfStep()
}

/**
 * @param finishedSize size of the finished file, 0 if it does not exist.
 * @param partSize    size of the partial file, 0 if it does not exist.
 */
internal fun pdfStep(finishedSize: Long, partSize: Long): PdfStep = when {
    // A partial file next to a finished one is a leftover for the next cleanup.
    finishedSize > 0L -> PdfStep.Done
    partSize > 0L    -> PdfStep.Fetch(partSize)
    else                -> PdfStep.Fetch(0L)
}

/** Folder in which older versions stored voucher PDFs; only kept for cleaning up. */
public const val PDF_CONFIDENTIAL_FOLDER: String = "pdf_vertraulich"

/** Delete voucher PDFs of older versions: at start and at sign-out. */
public fun cleanUpConfidentialPdfs(cacheDir: File) {
    File(cacheDir, PDF_CONFIDENTIAL_FOLDER).deleteRecursively()
}

/** The plaintext parts list of older versions: the name it had on disk, even if the display name changes. */
private const val LEGACY_PART_LIST_FILE = "teileliste.pdf"

/** The parts list carries the inventory, so it goes into filesDir; older plaintext copies are removed on the way. */
internal fun partListsStore(internalDir: File, externalDir: File?): File {
    externalDir?.let { File(File(it, "pdf"), LEGACY_PART_LIST_FILE).delete() }
    val folder = File(internalDir, "pdf").apply { mkdirs() }
    File(folder, LEGACY_PART_LIST_FILE).delete()
    return File(folder, PART_LIST_FILE)
}

/** Long enough for the „done, tap“ notification to open it later; the inventory stays no longer than needed. */
public const val PART_LIST_DEADLINE_MS: Long = 30L * 60 * 1000

/** Deletes the parts list if it is older than [deadline]; at start and in the job after the export. */
public fun cleanOldPartListOn(internalDir: File, now: Long, deadline: Long = PART_LIST_DEADLINE_MS): Boolean {
    File(File(internalDir, "pdf"), LEGACY_PART_LIST_FILE).delete()
    val file = File(File(internalDir, "pdf"), PART_LIST_FILE)
    return file.isFile && now - file.lastModified() >= deadline && file.delete()
}

/** At sign-out, both roots: filesDir survives it, and the next user would otherwise open the previous inventory. */
internal fun cleanUpAccountFiles(internalDir: File, externalDir: File?) {
    File(internalDir, "pdf").deleteRecursively()
    externalDir?.let { File(it, "pdf").deleteRecursively() }
}
