package ch.brickinventoryapp.dataapi.share

import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.Money
import kotlinx.coroutines.flow.StateFlow

/** The parts of a collection an owner can share; vouchers are never one of them. */
public enum class SharedView { SETS, PARTS, MINIFIGS, WANTED, FINANCES }

/**
 * A share this device has confirmed. [host] is `name[:port]` (always https), [fingerprint] the pinned root
 * from the link or null for system trust. Owner name and expiry only label the list; the data itself stays online.
 */
public data class ReceivedShare(
    val id: String,
    val host: String,
    val fingerprint: String?,
    val ownerName: String,
    val views: Set<SharedView>,
    val showPurchasePrices: Boolean,
    /** ISO date-time from the server. */
    val expiresAt: String,
)

/**
 * The answer of a share call. Its own type rather than Outcome: each case leads the guest somewhere else (remove,
 * confirm again, hide a tab, retry), and a certificate that does not match the link must never read as a network hiccup.
 */
public sealed interface ShareResult<out T> {
    public data class Ok<T>(val value: T) : ShareResult<T>

    /** 410: revoked by the owner, or [expired]. */
    public data class Ended(val expired: Boolean) : ShareResult<Nothing>

    /** 401: the guest session is gone; the code step starts again with the link. */
    public data object SessionInvalid : ShareResult<Nothing>

    /** 403: this view is no longer shared. */
    public data object ViewNotAllowed : ShareResult<Nothing>

    /** 400 on confirm: wrong or expired code. */
    public data object CodeInvalid : ShareResult<Nothing>

    /** 429: too many codes or attempts. */
    public data object TooMany : ShareResult<Nothing>

    /** The server's certificate does not carry the link's fingerprint, or (without one) no trusted CA. */
    public data class CertificateRejected(val pinned: Boolean) : ShareResult<Nothing>

    /** Unreachable or broken off: a retry may help. */
    public data object Network : ShareResult<Nothing>

    /** Any other answer, with the server's sentence if it sent one. */
    public data class Failed(val message: String) : ShareResult<Nothing>
}

/** One page of a list; [total] counts all rows the search finds; [currency] of its prices, where it has any. */
public data class SharePage<T>(val rows: List<T>, val total: Int, val currency: CurrencyCode = CurrencyCode.NONE)

public data class SharedSet(
    val setNumber: String,
    val name: String?,
    val year: Int?,
    val theme: String?,
    val pieces: Int?,
    val quantity: Int,
    val condition: String?,
    val image: String?,
)

public data class SharedPart(
    val partNumber: String,
    val name: String?,
    val colorName: String?,
    val colorHex: String?,
    val quantity: Int,
    val image: String?,
)

public data class SharedMinifig(
    val figNumber: String,
    val name: String?,
    val quantity: Int,
    val condition: String?,
    val image: String?,
)

public data class SharedWanted(
    val setNumber: String,
    val name: String?,
    val year: Int?,
    val condition: String,
    val marketPrice: Money?,
    val image: String?,
)

/**
 * An instruction of a shared set: [hasFile] when the owner's server holds the PDF, else [url] is its source page.
 * [manual] marks the owner's own one; its id is counted apart from the catalog's, so it has a route of its own.
 */
public data class SharedInstruction(
    val id: Int,
    val description: String?,
    val url: String,
    val hasFile: Boolean,
    val manual: Boolean = false,
)

/** One shared set as its detail shows it, with the instructions the catalog has for it. */
public data class SharedSetDetail(val set: SharedSet, val instructions: List<SharedInstruction>)

/** An instruction PDF of a share, for the app's PDF viewer: loaded with the guest session, never the account's. */
public data class SharedPdf(val share: String, val setNumber: String, val instruction: Int, val manual: Boolean = false)

/** Purchase price and total are null unless the share shows purchase prices. */
public data class SharedValuedSet(
    val setNumber: String,
    val name: String?,
    val quantity: Int,
    val condition: String,
    val marketPrice: Money?,
    val valueTotal: Money?,
    val purchasePrice: Money?,
    val purchaseTotal: Money?,
    val image: String?,
)

/** Cost basis and profit are null unless the share shows purchase prices. */
public data class SharedFinances(
    val currency: CurrencyCode,
    val marketValue: Money,
    val costBasis: Money?,
    val profit: Money?,
    val profitPercent: Double?,
    val sets: List<SharedValuedSet>,
)

/**
 * Read-only shares received as a guest, without an account or a configured server. Only the guest credential
 * is stored, encrypted; every list comes from the owner's server and lives in memory only.
 */
public interface ShareRepository {
    /** The confirmed shares of this device, newest first. */
    public val shares: StateFlow<List<ReceivedShare>>

    /** The id of the share this link was already confirmed for on this device, or null. */
    public suspend fun find(host: String, token: String): String?

    /** Mails the code to the invited address. [fingerprint] pins the server's root, null means system trust. */
    public suspend fun requestCode(host: String, fingerprint: String?, token: String): ShareResult<Unit>

    /** Exchanges token and code for a guest session and stores it; the share then appears in [shares]. */
    public suspend fun confirm(host: String, fingerprint: String?, token: String, code: String): ShareResult<ReceivedShare>

    /** Fresh views and expiry from the server; updates the stored label. */
    public suspend fun info(id: String): ShareResult<ReceivedShare>

    /** Ends the guest session at the server (best effort) and forgets the credential. */
    public suspend fun remove(id: String)
}

/** What a confirmed share shows, page by page from the owner's server; nothing of it is stored. */
public interface SharedContent {
    public suspend fun sets(id: String, search: String, page: Int): ShareResult<SharePage<SharedSet>>

    public suspend fun parts(id: String, search: String, page: Int): ShareResult<SharePage<SharedPart>>

    public suspend fun minifigs(id: String, search: String, page: Int): ShareResult<SharePage<SharedMinifig>>

    public suspend fun wanted(id: String, search: String, page: Int): ShareResult<SharePage<SharedWanted>>

    public suspend fun finances(id: String): ShareResult<SharedFinances>

    public suspend fun set(id: String, setNumber: String): ShareResult<SharedSetDetail>

    /**
     * The PDF of [pdf] into memory, as the viewer loads a voucher: nothing of a share stays on disk. Throws
     * DownloadFailed with the status, as the account's instruction download does.
     */
    public suspend fun instructionPdf(pdf: SharedPdf, progress: (loaded: Long, total: Long) -> Unit): ByteArray

    /** An image of the share's server (own path or through its proxy), held in memory; null if none. */
    public suspend fun image(id: String, address: String): ByteArray?
}
