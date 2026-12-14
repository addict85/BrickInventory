package ch.brickinventoryapp.finances.ui

import ch.brickinventoryapp.dataapi.share.SharedPdf
import java.util.UUID

/**
 * Address and title of open PDFs, in the process rather than in the route: the route ends up in the
 * activity's saved state, a voucher address carries a ticket and its title the voucher number. After a
 * process death the item is gone, the viewer then goes back; an old ticket would no longer be valid anyway.
 */
internal object PdfSelection {
    /** [shared]: a share's instruction, loaded with the guest session instead of the account's client. */
    data class Pdf(val url: String, val title: String, val shared: SharedPdf? = null)

    private const val AT_MOST = 8
    private val open = object : LinkedHashMap<String, Pdf>() {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Pdf>?) = size > AT_MOST
    }

    /** Stores the PDF and returns the key for the route. */
    fun put(url: String, title: String, shared: SharedPdf? = null): String = synchronized(open) {
        UUID.randomUUID().toString().also { open[it] = Pdf(url, title, shared) }
    }

    fun fetch(key: String): Pdf? = synchronized(open) { open[key] }
}
