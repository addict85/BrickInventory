package ch.brickinventoryapp.data.util

import ch.brickinventoryapp.data.LegacyNames
import ch.brickinventoryapp.security.StoreCipher
import ch.brickinventoryapp.security.StoreKey
import java.io.File
import java.io.IOException
import java.io.RandomAccessFile
import javax.inject.Inject

/** The encrypted parts list in filesDir/pdf; older versions stored `teileliste.pdf` in plaintext. */
internal const val PART_LIST_FILE = LegacyNames.PART_LIST_FILE

/**
 * The parts list carries the whole inventory. On disk it therefore lies only AES-GCM encrypted; plaintext
 * exists only in memory while an app reads it via the PartListsProvider. The binding to the purpose lets no
 * other store under this name count as the parts list.
 */
public class PartListVault(private val cipher: StoreCipher) {
    @Inject public constructor(store: StoreKey) : this(StoreCipher { store.forTarget(PURPOSE) })

    /** Stores [pdf] encrypted; only the renaming makes the new list visible. */
    public fun put(internalDir: File, externalDir: File?, pdf: ByteArray): File {
        val target = partListsStore(internalDir, externalDir)
        val tmp = File(target.parentFile, target.name + ".tmp")
        tmp.writeBytes(cipher.encrypt(pdf, PURPOSE))
        if (!tmp.renameTo(target)) {
            tmp.delete()
            throw IOException("Part list not stored")
        }
        return target
    }

    /** The plaintext or null if there is no (readable) parts list. */
    public fun read(internalDir: File): ByteArray? {
        val file = File(File(internalDir, "pdf"), PART_LIST_FILE)
        if (!file.isFile) return null
        // A locked keystore throws (StoreCipher): the provider then reports „no file“ instead of crashing.
        return runCatching { cipher.decrypt(file.readBytes(), PURPOSE) }.getOrNull()
    }

    /**
     * The plaintext's size without decrypting: a target app asks for it before opening, and decrypting the whole
     * inventory twice per hand-off only to count bytes cost memory and time. Null if there is no list.
     */
    public fun size(internalDir: File): Long? {
        val file = File(File(internalDir, "pdf"), PART_LIST_FILE)
        if (!file.isFile) return null
        return runCatching {
            RandomAccessFile(file, "r").use { f ->
                val header = ByteArray(StoreCipher.HEADER_LENGTH).also(f::readFully)
                StoreCipher.plaintextLength(header, f.length())
            }
        }.getOrNull()
    }

    private companion object {
        const val PURPOSE = LegacyNames.PART_LIST_PURPOSE
    }
}

/** Whether a parts list lies on the device; without one no app needs the read grant any more. */
public fun hasPartList(internalDir: File): Boolean = File(File(internalDir, "pdf"), PART_LIST_FILE).isFile

/**
 * Copies at most [length] bytes from [content] starting at [offset] into [target] and returns
 * the count, 0 at the end. That is how the provider's proxy descriptor reads: the
 * target app may seek, the list lies only in memory meanwhile.
 */
public fun readFromStorage(content: ByteArray, offset: Long, length: Int, target: ByteArray): Int {
    if (offset < 0 || length < 0) throw IOException("Invalid read range")
    if (offset >= content.size) return 0
    val n = minOf(length.toLong(), content.size - offset, target.size.toLong()).toInt()
    System.arraycopy(content, offset.toInt(), target, 0, n)
    return n
}
