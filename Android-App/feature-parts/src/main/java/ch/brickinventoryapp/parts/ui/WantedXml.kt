package ch.brickinventoryapp.parts.ui

// Writes BrickLink wanted lists, byte for byte as the web app does (public/js/components/bricklink-xml.js).

/** BrickLink help 207: a larger upload is rejected whole. */
internal const val BL_UPLOAD_MAX_BYTES = 204_800

/** One entry of a wanted list; [figure]: a whole minifigure. [condition] „N“ or „U“, null: any. */
internal data class WantedXmlItem(
    val number: String,
    val quantity: Int,
    /** BrickLink's color number, null for an entry without one. */
    val color: Int? = null,
    val figure: Boolean = false,
    val condition: String? = null,
)

/** The entries as files of at most [limit] bytes each; none for an empty list. */
internal fun wantedXml(items: List<WantedXmlItem>, limit: Int = BL_UPLOAD_MAX_BYTES): List<String> {
    val files = mutableListOf<String>()
    val current = StringBuilder()
    var size = WRAPPER_BYTES
    fun close() {
        if (current.isNotEmpty()) files += "$HEAD$current$FOOT"
        current.clear()
        size = WRAPPER_BYTES
    }
    for (item in items) {
        val text = entry(item)
        val bytes = text.toByteArray().size
        if (size + bytes > limit) close()
        current.append(text)
        size += bytes
    }
    close()
    return files
}

private fun entry(item: WantedXmlItem): String = buildString {
    append("<ITEM>\n")
    append("  <ITEMTYPE>").append(if (item.figure) "M" else "P").append("</ITEMTYPE>\n")
    append("  <ITEMID>").append(escaped(item.number)).append("</ITEMID>\n")
    // COLOR only with a BrickLink number: 0 is "(Not Applicable)" at BrickLink but black at Rebrickable.
    if (item.color != null) append("  <COLOR>").append(item.color).append("</COLOR>\n")
    append("  <MINQTY>").append(item.quantity.coerceAtLeast(1)).append("</MINQTY>\n")
    if (item.condition != null) append("  <CONDITION>").append(item.condition).append("</CONDITION>\n")
    append("</ITEM>\n")
}

private fun escaped(text: String) =
    text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;").replace("'", "&#39;")

// Without an XML declaration, as BrickLink's own examples show it.
private const val HEAD = "<INVENTORY>\n"
private const val FOOT = "</INVENTORY>\n"
private const val WRAPPER_BYTES = HEAD.length + FOOT.length
