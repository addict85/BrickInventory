package ch.brickinventoryapp.data.util

import java.io.File

/**
 * What to do next with a cached instruction.
 * The state depends on the file name: a download writes to `<name>.part` and is only renamed
 * at the end, so `<name>` present means = complete.
 */
internal sealed class PdfStep {
    /** The file is completely there. Fetch nothing. */
    object Done : PdfStep()

    /**
     * Fetch from this byte. `ab == 0` means „from the start, without a Range header" — a `Range: bytes=0-`
     * would be valid, but it asks for a partial piece and would get 206 instead of 200. For the first attempt
     * the plain request is the right one.
     */
    data class Fetch(val ab: Long) : PdfStep()
}

/**
 * @param finishedSize size of the finished file, 0 if it does not exist.
 * @param partSize    size of the partial file, 0 if it does not exist.
 */
internal fun pdfStep(finishedSize: Long, partSize: Long): PdfStep = when {
    // The finished file beats everything. If a partial file still lies next to it,
    // it is a leftover and gets disposed of at the next cleanup.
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

/**
 * The plaintext parts list of older versions. Its name only happens to equal the provider's display name
 * (what the target app sees); it must stay as it was on disk even if that display name changes.
 */
private const val LEGACY_PART_LIST_FILE = "teileliste.pdf"

/**
 * Where the parts list goes: it carries the inventory, so into filesDir. Copies
 * of older versions (externally readable below Android 8/9, internally in plaintext) are
 * removed in the process.
 */
internal fun partListsStore(intern: File, extern: File?): File {
    extern?.let { File(File(it, "pdf"), LEGACY_PART_LIST_FILE).delete() }
    val folder = File(intern, "pdf").apply { mkdirs() }
    File(folder, LEGACY_PART_LIST_FILE).delete()
    return File(folder, PART_LIST_FILE)
}

/**
 * How long the parts list stays: the notification „done, tap“ opens it
 * later still. It is encrypted then too, but the inventory should not lie on the
 * device longer than someone needs it.
 */
public const val PART_LIST_DEADLINE_MS: Long = 30L * 60 * 1000

/** Deletes the parts list if it is older than [deadline]; at start and in the job after the export. */
public fun cleanOldPartListOn(intern: File, now: Long, deadline: Long = PART_LIST_DEADLINE_MS): Boolean {
    File(File(intern, "pdf"), LEGACY_PART_LIST_FILE).delete()
    val file = File(File(intern, "pdf"), PART_LIST_FILE)
    return file.isFile && now - file.lastModified() >= deadline && file.delete()
}

/**
 * At sign-out: parts list (inventory) and shared PDFs in both roots. The cache
 * alone was not enough — filesDir survives sign-out, and the next user on the device would otherwise open the previous one's inventory.
 */
internal fun cleanUpAccountFiles(intern: File, extern: File?) {
    File(intern, "pdf").deleteRecursively()
    extern?.let { File(it, "pdf").deleteRecursively() }
}
