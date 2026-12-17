package ch.brickinventoryapp.data.share

import android.util.LruCache
import ch.brickinventoryapp.contract.GuestShare
import ch.brickinventoryapp.contract.ShareConfirmRequest
import ch.brickinventoryapp.contract.ShareOpenRequest
import ch.brickinventoryapp.contract.mapping.asTilePrice
import ch.brickinventoryapp.contract.mapping.asView
import ch.brickinventoryapp.contract.mapping.historyView
import ch.brickinventoryapp.contract.mapping.priceView
import ch.brickinventoryapp.data.api.ShareApi
import ch.brickinventoryapp.data.util.readAtMost
import ch.brickinventoryapp.data.util.readPdfIntoMemory
import ch.brickinventoryapp.dataapi.instructions.DownloadFailed
import ch.brickinventoryapp.dataapi.instructions.INSTRUCTION_IN_STORAGE_UNTIL
import ch.brickinventoryapp.dataapi.session.Credentials
import ch.brickinventoryapp.dataapi.share.ReceivedShare
import ch.brickinventoryapp.dataapi.share.SharePage
import ch.brickinventoryapp.dataapi.share.ShareRepository
import ch.brickinventoryapp.dataapi.share.ShareResult
import ch.brickinventoryapp.dataapi.share.SharedCatalogFacts
import ch.brickinventoryapp.dataapi.share.SharedContent
import ch.brickinventoryapp.dataapi.share.SharedInstruction
import ch.brickinventoryapp.dataapi.share.SharedPartsFacts
import ch.brickinventoryapp.dataapi.share.SharedPartsQuery
import ch.brickinventoryapp.dataapi.share.SharedPdf
import ch.brickinventoryapp.dataapi.share.SharedSetDetail
import ch.brickinventoryapp.dataapi.share.SharedSetsPage
import ch.brickinventoryapp.dataapi.share.SharedSetsQuery
import ch.brickinventoryapp.dataapi.share.SharedView
import ch.brickinventoryapp.dataapi.share.SharedWantedDetail
import ch.brickinventoryapp.model.address.isLocalAddress
import ch.brickinventoryapp.model.coroutines.ApplicationScope
import ch.brickinventoryapp.model.coroutines.BrickDispatchers
import ch.brickinventoryapp.model.coroutines.Dispatcher
import ch.brickinventoryapp.model.data.SparePartChoice
import ch.brickinventoryapp.model.domain.CategoryView
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.ErrorCode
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
import ch.brickinventoryapp.model.domain.PartsValuationView
import ch.brickinventoryapp.model.domain.PriceHistoryView
import ch.brickinventoryapp.model.domain.PurchaseView
import ch.brickinventoryapp.model.domain.UsageView
import ch.brickinventoryapp.model.domain.ValuationView
import ch.brickinventoryapp.model.domain.WantedItemView
import ch.brickinventoryapp.model.domain.WantedSort
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.model.util.LockWipe
import ch.brickinventoryapp.model.util.catchUnlessCancelled
import ch.brickinventoryapp.network.data.api.ErrorBody
import ch.brickinventoryapp.security.GuestKeys
import ch.brickinventoryapp.security.SystemRoots
import ch.brickinventoryapp.security.foreignPinCounts
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.SerializationException
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.Request
import retrofit2.Response
import java.io.IOException
import java.net.SocketTimeoutException
import java.security.MessageDigest
import java.security.cert.CertificateException
import java.util.Base64
import java.util.Collections
import java.util.IdentityHashMap
import java.util.UUID
import javax.inject.Inject
import javax.inject.Provider
import javax.inject.Singleton
import javax.net.ssl.SSLPeerUnverifiedException

/**
 * Guest access to read-only shares. Only [GuestShareStore] writes to disk, and only the credential; lists and
 * images stay in memory, so a removed or expired share leaves nothing of the owner's collection on the device.
 */
@Singleton
internal class ShareRepositoryImpl @Inject constructor(
    private val store: GuestShareStore,
    private val clients: ShareClients,
    @param:Dispatcher(BrickDispatchers.IO) private val io: CoroutineDispatcher,
    @ApplicationScope scope: CoroutineScope,
    lockWipe: LockWipe,
    private val keys: GuestKeys = GuestKeys.NONE,
    /** The signed-in account's server: a share there is no foreign server. A provider, read only when a link opens. */
    private val credentials: Provider<Credentials> = Provider { NO_ACCOUNT },
) : ShareRepository, SharedContent {

    private val images = object : LruCache<String, ByteArray>(IMAGE_CACHE_BYTES) {
        override fun sizeOf(key: String, value: ByteArray) = value.size
    }

    // Set in the same call that writes the store: a screen opened right after confirm() or remove() must see it.
    private val listed = MutableStateFlow<List<ReceivedShare>>(emptyList())
    override val shares: StateFlow<List<ReceivedShare>> = listed.asStateFlow()

    init {
        scope.launch { catchUnlessCancelled { store.load() }.onSuccess { publish() } }
        // The owner's pictures are as private as the lists; reloading needs the unlocked guest vault anyway.
        lockWipe.register(wipe = images::evictAll)
        // Only from the records in memory: a locked vault holds no token either, so nothing goes out to sign.
        clients.signerFor = { token -> store.all.value?.firstOrNull { it.guestToken == token }?.keyId?.let(keys::signer) }
    }

    private fun publish() {
        listed.value = store.all.value.orEmpty().map(::received)
    }

    override suspend fun find(host: String, token: String): String? = withContext(io) {
        val link = sha256(token)
        catchUnlessCancelled { store.load() }.getOrNull()?.firstOrNull { it.host == host && it.linkHash == link }?.id
    }

    // The pins typed in for a link, by host; only for this process, the stored share keeps it afterwards.
    private val typed = Collections.synchronizedSet(mutableSetOf<Pair<String, String>>())

    override suspend fun pinPending(host: String, fingerprint: String?): Boolean {
        if (fingerprint == null || host to fingerprint in typed) return false
        val stored = withContext(io) { catchUnlessCancelled { store.load() }.getOrNull() }?.firstOrNull { it.host == host }?.fingerprint
        // No public CA certifies a private address, so a system root there only stands for a link to an inner host.
        val roots = if (isLocalAddress(host)) SystemRoots { false } else clients.systemRoots
        return !foreignPinCounts(fingerprint, stored, roots)
    }

    override suspend fun hostKnown(host: String): Boolean = withContext(io) {
        val wanted = host.lowercase()
        val own = catchUnlessCancelled { credentials.get().serverUrlNow() }.getOrNull()?.let { linkHost(it) }
        // A locked vault reads nothing: then the foreign server is named once more rather than passed silently.
        wanted == own || catchUnlessCancelled {
            store.load().any { it.host.lowercase() == wanted } || wanted in store.trustedHosts()
        }.getOrDefault(false)
    }

    override suspend fun trustHost(host: String) {
        withContext(io) { catchUnlessCancelled { store.trustHost(host.lowercase()) } }
    }

    override fun typePin(host: String, fingerprint: String, input: String): Boolean =
        foreignPinCounts(fingerprint, null, { false }, input).also { if (it) typed += host to fingerprint }

    override suspend fun requestCode(host: String, fingerprint: String?, token: String): ShareResult<Unit> {
        // Anyone can make a link: its root is no anchor until it counts (system root, stored share, typed in).
        if (pinPending(host, fingerprint)) return ShareResult.CertificateRejected(pinned = true)
        return call(fingerprint) { clients.server(host, fingerprint).api.requestShareCode(ShareOpenRequest(token, CLIENT)) }.then { }
    }

    override suspend fun confirm(host: String, fingerprint: String?, token: String, code: String): ShareResult<ReceivedShare> {
        if (pinPending(host, fingerprint)) return ShareResult.CertificateRejected(pinned = true)
        // A fresh key per confirmation: a failed one must not take the key of the session confirmed before.
        val keyId = UUID.randomUUID().toString()
        val publicKey = withContext(io) { catchUnlessCancelled { keys.create(keyId) }.getOrNull() }
        val request = ShareConfirmRequest(token, code.trim(), CLIENT, requestKey = publicKey?.let(Base64.getEncoder()::encodeToString))
        val answer = call(fingerprint) { clients.server(host, fingerprint).api.confirmShare(request) }
        if (answer !is ShareResult.Ok) {
            withContext(io) { keys.discard(keyId) }
            return answer.failure()
        }
        val confirmed = answer.value
        if (confirmed.guestToken.isBlank()) {
            withContext(io) { keys.discard(keyId) }
            return ShareResult.Failure(Outcome.Failure.EmptyResponse("no guest token"))
        }
        val link = sha256(token)
        return withContext(io) {
            val earlier = store.load().firstOrNull { it.host == host && it.linkHash == link }
            val id = earlier?.id ?: UUID.randomUUID().toString()
            val fresh = GuestRecord(
                id, host, fingerprint, link, confirmed.guestToken, "", emptyList(), false, "", publicKey?.let { keyId },
            )
            val record = labelled(fresh, confirmed.share)
            store.put(record)
            earlier?.keyId?.let(keys::discard)
            if (publicKey == null) keys.discard(keyId)
            publish()
            ShareResult.Ok(received(record))
        }
    }

    override suspend fun info(id: String): ShareResult<ReceivedShare> = withRecord(id) { record, server ->
        when (val r = call(record.fingerprint) { server.api.getShareInfo(auth(record)) }) {
            is ShareResult.Ok -> withContext(io) {
                val updated = labelled(record, r.value.share)
                store.put(updated)
                publish()
                ShareResult.Ok(received(updated).copy(currency = CurrencyCode(r.value.share.currency)))
            }
            else -> r.failure()
        }
    }

    override suspend fun stats(id: String): ShareResult<MetricsView> = read(id) { auth ->
        ask { getShareStats(auth) }.then { it.stats.asView() }
    }

    override suspend fun sets(id: String, query: SharedSetsQuery, page: Int): ShareResult<SharedSetsPage> = read(id) { auth ->
        ask { getShareSets(auth, query.search.orNull(), query.theme.orNull(), query.sort.identifier, page, PAGE_SIZE) }.then { r ->
            SharedSetsPage(
                sets = r.sets.map { it.asView() },
                prices = r.sets.associate { it.setNumber to it.asTilePrice() },
                total = r.total,
                themes = r.themes,
                currency = CurrencyCode(r.currency),
            )
        }
    }

    override suspend fun set(id: String, setNumber: String): ShareResult<SharedSetDetail> = read(id) { auth ->
        ask { getShareSet(auth, setNumber) }.then { r ->
            SharedSetDetail(
                set = r.set.asView(),
                price = r.priceView(),
                pnlPercent = r.set.pnlPercent,
                instructions = r.instructions.map { SharedInstruction(it.id, it.description, it.url, it.hasFile, it.manual) },
            )
        }
    }

    override suspend fun setPriceHistory(id: String, setNumber: String): ShareResult<PriceHistoryView> = read(id) { auth ->
        ask { getShareSetPriceHistory(auth, setNumber) }.then { it.asView() }
    }

    override suspend fun setPurchases(id: String, setNumber: String): ShareResult<List<PurchaseView>> = read(id) { auth ->
        ask { getShareSetAcquisitions(auth, setNumber) }.then { r -> r.acquisitions.mapIndexed { i, a -> a.asView(i) } }
    }

    override suspend fun parts(id: String, query: SharedPartsQuery, page: Int): ShareResult<SharePage<PartView>> = read(id) { auth ->
        val spare = when (query.spare) {
            SparePartChoice.ALL -> null
            SparePartChoice.WITHOUT -> "0"
            SparePartChoice.ONLY -> "1"
        }
        ask {
            getShareParts(
                auth, query.search.orNull(), query.color.orNull(), query.category.orNull(), spare, query.order,
                query.excludeManual.toggle(), query.withSets.toggle(), page, PAGE_SIZE,
            )
        }.then { r -> SharePage(r.parts.map { it.asView() }, r.total) }
    }

    override suspend fun partsFacts(id: String): ShareResult<SharedPartsFacts> = read(id) { auth ->
        // Three small answers for one sheet: the first refusal stands for all of them.
        val stats = ask { getSharePartsStats(auth) }
        if (stats !is ShareResult.Ok) return@read stats.failure()
        val colors = ask { getSharePartColors(auth) }
        if (colors !is ShareResult.Ok) return@read colors.failure()
        ask { getSharePartCategories(auth) }.then { c ->
            SharedPartsFacts(
                stats.value.stats.asView(),
                colors.value.colors.map { FilterColorView(it.colorName, it.colorHex, it.uniqueParts, it.totalQuantity) },
                c.categories.map { CategoryView(it.categoryName, it.label, it.uniqueParts, it.totalQuantity) },
            )
        }
    }

    override suspend fun manualParts(id: String, search: String, page: Int): ShareResult<SharePage<ManualPartView>> = read(id) { auth ->
        ask { getShareManualParts(auth, search.orNull(), page, PAGE_SIZE) }.then { r ->
            SharePage(r.parts.mapIndexed { i, p -> p.asView().copy(id = rowId(page, i)) }, r.total)
        }
    }

    override suspend fun part(id: String, partNumber: String, colorId: Int): ShareResult<UsageView> = read(id) { auth ->
        ask { getSharePart(auth, partNumber, colorId) }.then { it.asView() }
    }

    override suspend fun minifigs(id: String, search: String, source: Origin?, page: Int): ShareResult<SharePage<FigureView>> =
        read(id) { auth ->
            ask { getShareMinifigs(auth, search.orNull(), source?.identifier, page, PAGE_SIZE) }.then { r ->
                SharePage(r.figs.map { it.asView() }, r.total)
            }
        }

    override suspend fun minifigStats(id: String): ShareResult<MinifigsMetricsView> = read(id) { auth ->
        ask { getShareMinifigStats(auth) }.then { MinifigsMetricsView(it.stats.types, it.stats.totalQuantity, it.stats.manual) }
    }

    override suspend fun manualMinifigs(id: String, search: String, page: Int): ShareResult<SharePage<ManualMinifigView>> =
        read(id) { auth ->
            ask { getShareManualMinifigs(auth, search.orNull(), page, PAGE_SIZE) }.then { r ->
                SharePage(r.figs.mapIndexed { i, f -> f.asView().copy(id = rowId(page, i)) }, r.total)
            }
        }

    override suspend fun minifig(id: String, figNumber: String): ShareResult<UsageView> = read(id) { auth ->
        ask { getShareMinifig(auth, figNumber) }.then { it.asView() }
    }

    override suspend fun wanted(
        id: String,
        search: String,
        condition: Condition?,
        sort: WantedSort,
        page: Int,
    ): ShareResult<SharePage<WantedItemView>> = read(id) { auth ->
        ask { getShareWanted(auth, search.orNull(), condition?.identifier, sort.identifier, page, PAGE_SIZE) }.then { r ->
            SharePage(r.items.map { it.asView(r.currency) }, r.total, CurrencyCode(r.currency))
        }
    }

    override suspend fun wantedItem(id: String, setNumber: String): ShareResult<SharedWantedDetail> = read(id) { auth ->
        ask { getShareWantedItem(auth, setNumber) }.then { r ->
            SharedWantedDetail(
                items = r.items.map { it.asView(r.currency) },
                history = r.historyView(),
                catalog = r.catalog?.let {
                    SharedCatalogFacts(it.themeName, it.numParts, it.minifigs, it.bricklinkUrl, it.priceComparisonUrl)
                },
            )
        }
    }

    override suspend fun financeOverview(id: String, period: String): ShareResult<FinanceOverviewView> = read(id) { auth ->
        ask { getShareFinanceOverview(auth, period) }.then { it.asView() }
    }

    override suspend fun valuedSets(id: String, search: String, sort: String): ShareResult<ValuationView> = read(id) { auth ->
        ask { getShareValuationSets(auth, search.orNull(), sort) }.then { it.asView() }
    }

    override suspend fun valuedParts(id: String, search: String, sort: String): ShareResult<PartsValuationView> = read(id) { auth ->
        ask { getShareValuationParts(auth, search.orNull(), sort) }.then { it.asView() }
    }

    override suspend fun valuedMinifigs(id: String, search: String, sort: String): ShareResult<FiguresValuationView> =
        read(id) { auth ->
            ask { getShareValuationMinifigs(auth, search.orNull(), sort) }.then { it.asView() }
        }

    // The memfd bound of the viewer: what fits there needs no file, and nothing of a share lands on disk.
    override suspend fun instructionPdf(pdf: SharedPdf, progress: (Long, Long) -> Unit): ByteArray = withContext(io) {
        val record = catchUnlessCancelled { store.find(pdf.share) }.getOrNull() ?: throw DownloadFailed(HTTP_UNAUTHORIZED)
        val server = clients.server(record.host, record.fingerprint)
        val r = if (pdf.manual) {
            server.api.downloadShareUpload(auth(record), pdf.setNumber, pdf.instruction)
        } else {
            server.api.downloadShareInstruction(auth(record), pdf.setNumber, pdf.instruction)
        }
        val body = r.body()
        if (!r.isSuccessful || body == null) {
            r.errorBody()?.close()
            throw DownloadFailed(r.code())
        }
        body.use { readPdfIntoMemory(it, INSTRUCTION_IN_STORAGE_UNTIL, progress) }
    }

    override suspend fun image(id: String, address: String): ByteArray? = withContext(io) {
        val key = "$id|$address"
        images.get(key)?.let { return@withContext it }
        val record = catchUnlessCancelled { store.find(id) }.getOrNull() ?: return@withContext null
        val server = clients.server(record.host, record.fingerprint)
        val url = imageUrl(server, address) ?: return@withContext null
        catchUnlessCancelled {
            server.http.newCall(Request.Builder().url(url).header(AUTHORIZATION, auth(record)).build()).execute().use { r ->
                val body = r.body
                if (!r.isSuccessful || body.contentLength() > IMAGE_MAX_BYTES) null else readAtMost(body.byteStream(), IMAGE_MAX_BYTES)
            }
        }.getOrNull()?.also { images.put(key, it) }
    }

    // Not cancellable: the screen that asked closes at once, and a half-done removal would keep the credential.
    override suspend fun remove(id: String) = withContext(NonCancellable) {
        val record = withContext(io) { catchUnlessCancelled { store.find(id) }.getOrNull() } ?: return@withContext
        // The server ends the guest session if it can; the credential goes either way.
        catchUnlessCancelled { clients.server(record.host, record.fingerprint).api.logoutShare(auth(record)) }
        withContext(io) {
            store.delete(id)
            record.keyId?.let(keys::discard)
            publish()
            // No open TLS connection may stay to a server whose share is gone; another share there keeps its client.
            val others = store.all.value.orEmpty().any { it.host == record.host && it.fingerprint == record.fingerprint }
            if (!others) clients.drop(record.host, record.fingerprint)
        }
        images.snapshot().keys.filter { it.startsWith("$id|") }.forEach(images::remove)
    }

    /** One guest call against the share's server: [block] names the route, its answer is sorted into the cases. */
    private suspend fun <T> read(id: String, block: suspend ShareCalls.(auth: String) -> ShareResult<T>): ShareResult<T> =
        withRecord(id) { record, server -> ShareCalls(server.api, record.fingerprint).block(auth(record)) }

    /** The routes of one share's server; [ask] sorts an answer into the cases the guest screens handle. */
    private class ShareCalls(private val api: ShareApi, private val fingerprint: String?) {
        suspend fun <W> ask(block: suspend ShareApi.() -> Response<W>): ShareResult<W> = call(fingerprint) { api.block() }
    }

    private suspend fun <T> withRecord(id: String, block: suspend (GuestRecord, ShareServer) -> ShareResult<T>): ShareResult<T> {
        val record = withContext(io) { catchUnlessCancelled { store.find(id) }.getOrNull() } ?: return ShareResult.SessionInvalid
        return block(record, clients.server(record.host, record.fingerprint))
    }

    /** The server's own images by path, foreign ones only through its proxy; nothing else leaves the app. */
    private fun imageUrl(server: ShareServer, address: String) = when {
        address.startsWith("/") && !address.startsWith("//") -> server.base.resolve(address)
        address.startsWith("https://") || address.startsWith("http://") ->
            server.base.newBuilder().encodedPath("/$IMG_PROXY").addQueryParameter("url", address).addQueryParameter("thumb", "1").build()
        else -> null
    }

    private fun labelled(record: GuestRecord, share: GuestShare) = record.copy(
        ownerName = share.ownerName,
        views = share.views.map { it.name },
        showPurchasePrices = share.showPurchasePrices,
        expiresAt = share.expiresAt,
    )

    private fun received(r: GuestRecord) = ReceivedShare(
        id = r.id,
        host = r.host,
        fingerprint = r.fingerprint,
        ownerName = r.ownerName,
        views = r.views.mapNotNull { v -> SharedView.entries.firstOrNull { it.name == v } }.toSet(),
        showPurchasePrices = r.showPurchasePrices,
        expiresAt = r.expiresAt,
    )

    private fun auth(record: GuestRecord) = "Share ${record.guestToken}"

    private companion object {
        const val CLIENT = "app"
        const val AUTHORIZATION = "Authorization"
        const val PAGE_SIZE = PAGE_ROWS
        const val IMG_PROXY = "api/v2/img-proxy"
        const val IMAGE_CACHE_BYTES = 8 * 1024 * 1024
        const val IMAGE_MAX_BYTES = 4L * 1024 * 1024

        val NO_ACCOUNT = object : Credentials {
            override suspend fun serverUrlNow() = ""
            override suspend fun tokenNow() = ""
        }

        /** The account's address in the form of a link's host: `name[:port]`, a non-default port only, IPv6 in brackets. */
        fun linkHost(serverUrl: String): String? {
            val url = serverUrl.trim().toHttpUrlOrNull()?.takeIf { it.isHttps } ?: return null
            val name = url.host.lowercase().let { if (':' in it) "[$it]" else it }
            return if (url.port == HTTPS_PORT) name else "$name:${url.port}"
        }

        const val HTTPS_PORT = 443

        fun sha256(text: String): String =
            MessageDigest.getInstance("SHA-256").digest(text.toByteArray()).joinToString("") { "%02x".format(it) }
    }
}

/** One call, its answer sorted into the cases the guest screens handle. */
@Suppress("TooGenericExceptionCaught") // Retrofit and the converter throw anything; each becomes a case, cancellation stays.
internal suspend fun <W> call(fingerprint: String?, block: suspend () -> Response<W>): ShareResult<W> = try {
    val r = block()
    if (r.isSuccessful) {
        r.body()?.let { ShareResult.Ok(it) } ?: ShareResult.Failure(Outcome.Failure.EmptyResponse())
    } else {
        refusal(r.code(), ErrorBody.read(r.errorBody()?.string()))
    }
} catch (_: SocketTimeoutException) {
    ShareResult.Failure(Outcome.Failure.Timeout)
} catch (e: IOException) {
    if (e.causes().any { it is CertificateException || it is SSLPeerUnverifiedException }) {
        ShareResult.CertificateRejected(pinned = fingerprint != null)
    } else {
        ShareResult.Failure(Outcome.Failure.Network(e.message))
    }
} catch (e: SerializationException) {
    ShareResult.Failure(Outcome.Failure.Unknown(e.message))
}

internal fun refusal(status: Int, body: ErrorBody): ShareResult<Nothing> = when {
    status == HTTP_GONE -> ShareResult.Ended(expired = body.errorCode == ErrorCode.SHARE_EXPIRED)
    status == HTTP_UNAUTHORIZED -> ShareResult.SessionInvalid
    body.errorCode == ErrorCode.SHARE_VIEW_NOT_ALLOWED -> ShareResult.ViewNotAllowed
    body.errorCode == ErrorCode.SHARE_CODE_INVALID -> ShareResult.CodeInvalid
    status == HTTP_TOO_MANY -> ShareResult.TooMany
    else -> ShareResult.Failure(Outcome.Failure.Server(status, body.text.orEmpty(), body.errorCode))
}

/**
 * Causes and suppressed failures: OkHttp tries every address of a host and throws the first failure (e.g. a
 * refused ::1) with the later ones, such as the pin refusal on 127.0.0.1, only suppressed.
 */
private fun Throwable.causes(): Set<Throwable> {
    val seen = Collections.newSetFromMap(IdentityHashMap<Throwable, Boolean>())
    val open = ArrayDeque(listOf(this))
    while (open.isNotEmpty()) {
        val e = open.removeFirst()
        if (seen.add(e)) {
            e.cause?.let(open::add)
            open.addAll(e.suppressed)
        }
    }
    return seen
}

private inline fun <W, T> ShareResult<W>.then(map: (W) -> T): ShareResult<T> = when (this) {
    is ShareResult.Ok -> ShareResult.Ok(map(value))
    else -> failure()
}

/** A failure carries no value: the same case under the other type. */
private fun <T> ShareResult<*>.failure(): ShareResult<T> = when (this) {
    is ShareResult.Ok -> error("an answer is no failure")
    is ShareResult.Ended -> this
    is ShareResult.CertificateRejected -> this
    is ShareResult.Failure -> this
    is ShareResult.SessionInvalid -> this
    is ShareResult.ViewNotAllowed -> this
    is ShareResult.CodeInvalid -> this
    is ShareResult.TooMany -> this
}

private fun String.orNull() = ifBlank { null }

/** A guest's single parts carry no entry id; their place in the whole list keeps the owner's row keys apart. */
private fun rowId(page: Int, index: Int) = (page - 1) * PAGE_ROWS + index + 1

private const val PAGE_ROWS = 60

/** The guest routes' switches (`Q.toggle`): "1" or left out. */
private fun Boolean.toggle() = if (this) "1" else null

private const val HTTP_UNAUTHORIZED = 401
private const val HTTP_GONE = 410
private const val HTTP_TOO_MANY = 429
