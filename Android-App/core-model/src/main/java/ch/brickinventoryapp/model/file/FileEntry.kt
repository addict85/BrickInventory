package ch.brickinventoryapp.model.file

/**
 * A file chosen by the user, as the UI names it (the string
 * of a content:// address). No android.net.Uri: the ViewModel only passes it on to
 * the [FileReader] and thus stays testable without Android types.
 */
@JvmInline
public value class FileRef(public val value: String)

/** What [FileReader.readAtMost] found: media type and content, or a file that is too large. */
public sealed interface Read {
    public class Content(public val type: String?, public val bytes: ByteArray) : Read
    public data object TooLarge : Read
}

/** Reads a file chosen by the user: media type and content, or null. */
public interface FileReader {
    public suspend fun read(file: FileRef): Pair<String?, ByteArray>?

    /** At most [limit] bytes; a larger file never comes into memory completely. null: not readable. */
    public suspend fun readAtMost(file: FileRef, limit: Long): Read? =
        read(file)?.let { (type, bytes) -> if (bytes.size > limit) Read.TooLarge else Read.Content(type, bytes) }

    /** The displayed file name, or null if the source does not name it. */
    public suspend fun name(file: FileRef): String? = null
}
