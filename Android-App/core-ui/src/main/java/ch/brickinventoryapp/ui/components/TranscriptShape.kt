package ch.brickinventoryapp.ui.components

/** What counts while typing it in: letters and digits, without colons and spaces (like Transcript.of). */
internal fun transcriptChars(text: String): Int = text.count { it.isLetterOrDigit() }

/**
 * The transcript in blocks of four, like the web app's check code („3FA2 81C0 …“): 32 characters
 * stay readable and one does not lose one's place. The cursor stays right after the same typed
 * character. Text with other characters (a pasted Base64) is left as it is.
 */
internal fun groupTranscriptIn(text: String, cursor: Int): Pair<String, Int> {
    if (text.any { it.uppercaseChar() !in HEX && it != ':' && !it.isWhitespace() }) return text to cursor
    val before = text.take(cursor.coerceIn(0, text.length)).count { it.uppercaseChar() in HEX }
    val grouped = text.uppercase().filter { it in HEX }.chunked(GROUP).joinToString(" ")
    return grouped to if (before == 0) 0 else before + (before - 1) / GROUP
}

private const val HEX = "0123456789ABCDEF"
private const val GROUP = 4
