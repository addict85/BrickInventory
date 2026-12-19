package ch.brickinventoryapp.dataapi.share

import ch.brickinventoryapp.model.data.SparePartChoice
import ch.brickinventoryapp.model.domain.CategoryView
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.FigureView
import ch.brickinventoryapp.model.domain.FiguresValuationView
import ch.brickinventoryapp.model.domain.FilterColorView
import ch.brickinventoryapp.model.domain.FinanceOverviewView
import ch.brickinventoryapp.model.domain.ManualMinifigView
import ch.brickinventoryapp.model.domain.ManualPartView
import ch.brickinventoryapp.model.domain.MetricsView
import ch.brickinventoryapp.model.domain.MinifigsMetricsView
import ch.brickinventoryapp.model.domain.Origin
import ch.brickinventoryapp.model.domain.PartView
import ch.brickinventoryapp.model.domain.PartsMetricsView
import ch.brickinventoryapp.model.domain.PartsValuationView
import ch.brickinventoryapp.model.domain.PriceHistoryView
import ch.brickinventoryapp.model.domain.PurchaseView
import ch.brickinventoryapp.model.domain.SetPriceView
import ch.brickinventoryapp.model.domain.SetSort
import ch.brickinventoryapp.model.domain.SetView
import ch.brickinventoryapp.model.domain.TilePrice
import ch.brickinventoryapp.model.domain.UsageView
import ch.brickinventoryapp.model.domain.ValuationView
import ch.brickinventoryapp.model.domain.WantedItemView
import ch.brickinventoryapp.model.domain.WantedSort
import ch.brickinventoryapp.model.outcome.Outcome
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
    /** The owner's currency, from the latest info only; not stored with the label. */
    val currency: CurrencyCode = CurrencyCode.NONE,
)

/**
 * The answer of a share call: the account's error core ([Failure] with an [Outcome.Failure]) and the cases only a
 * share has. Each of those leads the guest somewhere else (remove, confirm again, hide a tab), and a certificate
 * that does not match the link must never read as a network hiccup.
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

    /** Everything else, in the account's terms: unreachable, timed out, another status with the server's sentence. */
    public data class Failure(val cause: Outcome.Failure) : ShareResult<Nothing>
}

/** One page of a list; [total] counts all rows the search finds; [currency] of its prices, where it has any. */
public data class SharePage<T>(val rows: List<T>, val total: Int, val currency: CurrencyCode = CurrencyCode.NONE)

/** The owner's gallery filters, as the guest route takes them. */
public data class SharedSetsQuery(val search: String = "", val theme: String = "", val sort: SetSort = SetSort.DEFAULT)

/** A page of the owner's sets with their tile prices; [themes] for the filter, filled on the first page. */
public data class SharedSetsPage(
    val sets: List<SetView>,
    val prices: Map<String, TilePrice>,
    val total: Int,
    val themes: List<String>,
    val currency: CurrencyCode,
)

/** The owner's parts filters; [order] is the server's word (`color`, `name`, `quantity`). */
public data class SharedPartsQuery(
    val search: String = "",
    val color: String = "",
    val category: String = "",
    val spare: SparePartChoice = SparePartChoice.ALL,
    val order: String = "color",
    val excludeManual: Boolean = false,
    val withSets: Boolean = false,
)

/** What the parts filter sheet and its counters show. */
public data class SharedPartsFacts(
    val stats: PartsMetricsView,
    val colors: List<FilterColorView>,
    val categories: List<CategoryView>,
)

/** What the catalog says about a wanted set, from the share server's own tables. */
public data class SharedCatalogFacts(
    val themeName: String?,
    val numParts: Int?,
    val minifigs: Int?,
    val bricklinkUrl: String?,
    val priceComparisonUrl: String?,
)

/** One set of the wanted list: its entries per condition, the price history and the catalog's facts. */
public data class SharedWantedDetail(
    val items: List<WantedItemView>,
    val history: PriceHistoryView,
    val catalog: SharedCatalogFacts?,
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

/**
 * One shared set as the owner's detail shows it: the set, its market price as the value tiles take it, the P&L
 * (null unless the share shows purchase prices) and the instructions in the owner's order.
 */
public data class SharedSetDetail(
    val set: SetView,
    val price: SetPriceView,
    val pnlPercent: Double?,
    val instructions: List<SharedInstruction>,
)

/** An instruction PDF of a share, for the app's PDF viewer: loaded with the guest session, never the account's. */
public data class SharedPdf(val share: String, val setNumber: String, val instruction: Int, val manual: Boolean = false)

/**
 * Read-only shares received as a guest, without an account or a configured server. Only the guest credential
 * is stored, encrypted; every list comes from the owner's server and lives in memory only.
 */
public interface ShareRepository {
    /** The confirmed shares of this device, newest first. */
    public val shares: StateFlow<List<ReceivedShare>>

    /** The id of the share this link was already confirmed for on this device, or null. */
    public suspend fun find(host: String, token: String): String?

    /**
     * Does the link's [fingerprint] wait to be typed in ([typePin])? Anyone can make a link, so only a system root or
     * the root of a share already stored for [host] counts as it is; until then the code step sends nothing.
     */
    public suspend fun pinPending(host: String, fingerprint: String?): Boolean = false

    /** Takes [input] as the check code of [fingerprint] for [host]; true if it matches, and the root then counts. */
    public fun typePin(host: String, fingerprint: String, input: String): Boolean = false

    /**
     * May the code step talk to [host] without asking: the signed-in account's own server, a host a stored share
     * lives on, or one the guest confirmed before ([trustHost])? A link picks its server freely; an unknown one is
     * first named as a foreign server, so its pages cannot pass for the user's own collection.
     */
    public suspend fun hostKnown(host: String): Boolean = true

    /** The guest's yes to a foreign [host], remembered encrypted beside the shares. */
    public suspend fun trustHost(host: String): Unit = Unit

    /**
     * The share token behind an app link's [handoff] (the guest page seals it; the server takes it back once,
     * within two minutes). Fakes never redeem one.
     */
    public suspend fun redeemHandoff(host: String, fingerprint: String?, handoff: String): ShareResult<String> =
        ShareResult.Ended(expired = true)

    /** Mails the code to the invited address. [fingerprint] pins the server's root, null means system trust. */
    public suspend fun requestCode(host: String, fingerprint: String?, token: String): ShareResult<Unit>

    /** Exchanges token and code for a guest session and stores it; the share then appears in [shares]. */
    public suspend fun confirm(host: String, fingerprint: String?, token: String, code: String): ShareResult<ReceivedShare>

    /** Fresh views and expiry from the server; updates the stored label. */
    public suspend fun info(id: String): ShareResult<ReceivedShare>

    /** Ends the guest session at the server (best effort) and forgets the credential. */
    public suspend fun remove(id: String)
}

/**
 * What a confirmed share shows, in the owner's views and page by page from the owner's server; nothing of it is
 * stored. Purchase figures are null wherever the share hides them. One interface per part of the owner's app.
 */
public interface SharedContent : SharedCollection, SharedPieces, SharedValues, SharedPdfs {
    /** An image of the share's server (own path or through its proxy), held in memory; null if none. */
    public suspend fun image(id: String, address: String): ByteArray?
}

/** The shared sets: counters, the gallery and one set's detail. */
public interface SharedCollection {
    public suspend fun stats(id: String): ShareResult<MetricsView>

    public suspend fun sets(id: String, query: SharedSetsQuery, page: Int): ShareResult<SharedSetsPage>

    public suspend fun set(id: String, setNumber: String): ShareResult<SharedSetDetail>

    public suspend fun setPriceHistory(id: String, setNumber: String): ShareResult<PriceHistoryView>

    /** Empty unless the share shows purchase prices. */
    public suspend fun setPurchases(id: String, setNumber: String): ShareResult<List<PurchaseView>>
}

/** The shared parts and minifigures: lists, counters, filters and one item's sets. */
public interface SharedPieces {
    public suspend fun parts(id: String, query: SharedPartsQuery, page: Int): ShareResult<SharePage<PartView>>

    public suspend fun partsFacts(id: String): ShareResult<SharedPartsFacts>

    public suspend fun manualParts(id: String, search: String, page: Int): ShareResult<SharePage<ManualPartView>>

    public suspend fun part(id: String, partNumber: String, colorId: Int): ShareResult<UsageView>

    /** [source] null shows figures from sets and single ones alike. */
    public suspend fun minifigs(id: String, search: String, source: Origin?, page: Int): ShareResult<SharePage<FigureView>>

    public suspend fun minifigStats(id: String): ShareResult<MinifigsMetricsView>

    public suspend fun manualMinifigs(id: String, search: String, page: Int): ShareResult<SharePage<ManualMinifigView>>

    public suspend fun minifig(id: String, figNumber: String): ShareResult<UsageView>
}

/** The shared wishlist and finances. */
public interface SharedValues {
    /** [condition] null shows both. */
    public suspend fun wanted(
        id: String,
        search: String,
        condition: Condition?,
        sort: WantedSort,
        page: Int,
    ): ShareResult<SharePage<WantedItemView>>

    public suspend fun wantedItem(id: String, setNumber: String): ShareResult<SharedWantedDetail>

    public suspend fun financeOverview(id: String, period: String): ShareResult<FinanceOverviewView>

    public suspend fun valuedSets(id: String, search: String, sort: String): ShareResult<ValuationView>

    public suspend fun valuedParts(id: String, search: String, sort: String): ShareResult<PartsValuationView>

    public suspend fun valuedMinifigs(id: String, search: String, sort: String): ShareResult<FiguresValuationView>
}

/** A share's instruction PDFs, apart from the views: the PDF viewer, in another area, needs only these. */
public interface SharedPdfs {
    /**
     * The PDF of [pdf] into memory, as the viewer loads a voucher: nothing of a share stays on disk. Throws
     * DownloadFailed with the status, as the account's instruction download does.
     */
    public suspend fun instructionPdf(pdf: SharedPdf, progress: (loaded: Long, total: Long) -> Unit): ByteArray
}
