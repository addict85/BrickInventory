package ch.brickinventoryapp.data.share

import android.util.LruCache
import ch.brickinventoryapp.contract.GuestShare
import ch.brickinventoryapp.contract.ShareConfirmRequest
import ch.brickinventoryapp.contract.ShareOpenRequest
import ch.brickinventoryapp.data.util.readAtMost
import ch.brickinventoryapp.data.util.readPdfIntoMemory
import ch.brickinventoryapp.dataapi.instructions.DownloadFailed
import ch.brickinventoryapp.dataapi.instructions.INSTRUCTION_IN_STORAGE_UNTIL
import ch.brickinventoryapp.dataapi.share.ReceivedShare
import ch.brickinventoryapp.dataapi.share.SharePage
import ch.brickinventoryapp.dataapi.share.ShareRepository
import ch.brickinventoryapp.dataapi.share.ShareResult
import ch.brickinventoryapp.dataapi.share.SharedContent
import ch.brickinventoryapp.dataapi.share.SharedFinances
import ch.brickinventoryapp.dataapi.share.SharedInstruction
import ch.brickinventoryapp.dataapi.share.SharedMinifig
import ch.brickinventoryapp.dataapi.share.SharedPart
import ch.brickinventoryapp.dataapi.share.SharedPdf
import ch.brickinventoryapp.dataapi.share.SharedSet
import ch.brickinventoryapp.dataapi.share.SharedSetDetail
import ch.brickinventoryapp.dataapi.share.SharedValuedSet
import ch.brickinventoryapp.dataapi.share.SharedView
import ch.brickinventoryapp.dataapi.share.SharedWanted
import ch.brickinventoryapp.model.coroutines.ApplicationScope
import ch.brickinventoryapp.model.coroutines.BrickDispatchers
import ch.brickinventoryapp.model.coroutines.Dispatcher
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.ErrorCode
import ch.brickinventoryapp.model.domain.asMoney
import ch.brickinventoryapp.model.domain.asMoneyRequired
import ch.brickinventoryapp.model.util.LockWipe
import ch.brickinventoryapp.model.util.catchUnlessCancelled
import ch.brickinventoryapp.network.data.api.ErrorBody
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.SerializationException
import okhttp3.Request
import retrofit2.Response
import java.io.IOException
import java.security.MessageDigest
import java.security.cert.CertificateException
import java.util.Collections
import java.util.IdentityHashMap
import java.util.UUID
import javax.inject.Inject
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
    }

    private fun publish() {
        listed.value = store.all.value.orEmpty().map(::received)
    }

    override suspend fun find(host: String, token: String): String? = withContext(io) {
        val link = sha256(token)
        catchUnlessCancelled { store.load() }.getOrNull()?.firstOrNull { it.host == host && it.linkHash == link }?.id
    }

    override suspend fun requestCode(host: String, fingerprint: String?, token: String): ShareResult<Unit> =
        call(fingerprint) { clients.server(host, fingerprint).api.requestShareCode(ShareOpenRequest(token, CLIENT)) }.then { }

    override suspend fun confirm(host: String, fingerprint: String?, token: String, code: String): ShareResult<ReceivedShare> {
        val answer = call(fingerprint) {
            clients.server(host, fingerprint).api.confirmShare(ShareConfirmRequest(token, code.trim(), CLIENT))
        }
        if (answer !is ShareResult.Ok) return answer.failure()
        val confirmed = answer.value
        if (confirmed.guestToken.isBlank()) return ShareResult.Failed("")
        val link = sha256(token)
        return withContext(io) {
            val earlier = store.load().firstOrNull { it.host == host && it.linkHash == link }
            val id = earlier?.id ?: UUID.randomUUID().toString()
            val fresh = GuestRecord(id, host, fingerprint, link, confirmed.guestToken, "", emptyList(), false, "")
            val record = labelled(fresh, confirmed.share)
            store.put(record)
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
                ShareResult.Ok(received(updated))
            }
            else -> r.failure()
        }
    }

    override suspend fun sets(id: String, search: String, page: Int): ShareResult<SharePage<SharedSet>> =
        withRecord(id) { record, server ->
            call(record.fingerprint) { server.api.getShareSets(auth(record), search.ifBlank { null }, page, PAGE_SIZE) }.then { r ->
                val rows = r.sets.map {
                    SharedSet(it.setNumber, it.name, it.year, it.theme, it.pieces, it.quantity, it.condition, it.image)
                }
                SharePage(rows, r.total)
            }
        }

    override suspend fun parts(id: String, search: String, page: Int): ShareResult<SharePage<SharedPart>> =
        withRecord(id) { record, server ->
            call(record.fingerprint) { server.api.getShareParts(auth(record), search.ifBlank { null }, page, PAGE_SIZE) }.then { r ->
                SharePage(r.parts.map { SharedPart(it.partNumber, it.partName, it.colorName, it.colorHex, it.quantity, it.image) }, r.total)
            }
        }

    override suspend fun minifigs(id: String, search: String, page: Int): ShareResult<SharePage<SharedMinifig>> =
        withRecord(id) { record, server ->
            call(record.fingerprint) { server.api.getShareMinifigs(auth(record), search.ifBlank { null }, page, PAGE_SIZE) }.then { r ->
                SharePage(r.figs.map { SharedMinifig(it.figNumber, it.figName, it.quantity, it.condition, it.image) }, r.total)
            }
        }

    override suspend fun wanted(id: String, search: String, page: Int): ShareResult<SharePage<SharedWanted>> =
        withRecord(id) { record, server ->
            call(record.fingerprint) { server.api.getShareWanted(auth(record), search.ifBlank { null }, page, PAGE_SIZE) }.then { r ->
                val rows = r.items.map { SharedWanted(it.setNumber, it.name, it.year, it.condition, it.marketPrice.asMoney(), it.image) }
                SharePage(rows, r.total, CurrencyCode(r.currency))
            }
        }

    override suspend fun finances(id: String): ShareResult<SharedFinances> = withRecord(id) { record, server ->
        call(record.fingerprint) { server.api.getShareFinances(auth(record), 1, PAGE_SIZE) }.then { r ->
            SharedFinances(
                currency = CurrencyCode(r.currency),
                marketValue = r.marketValue.asMoneyRequired(),
                costBasis = r.costBasis.asMoney(),
                profit = r.pnlAmount.asMoney(),
                profitPercent = r.pnlPercent,
                sets = r.sets.map {
                    SharedValuedSet(
                        it.setNumber, it.name, it.quantity, it.condition, it.marketPrice.asMoney(), it.valueTotal.asMoney(),
                        it.purchasePrice.asMoney(), it.purchaseTotal.asMoney(), it.image,
                    )
                },
            )
        }
    }

    override suspend fun set(id: String, setNumber: String): ShareResult<SharedSetDetail> = withRecord(id) { record, server ->
        call(record.fingerprint) { server.api.getShareSet(auth(record), setNumber) }.then { r ->
            val s = r.set
            SharedSetDetail(
                SharedSet(s.setNumber, s.name, s.year, s.theme, s.pieces, s.quantity, s.condition, s.image),
                r.instructions.map { SharedInstruction(it.id, it.description, it.url, it.hasFile, it.manual) },
            )
        }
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
            publish()
        }
        images.snapshot().keys.filter { it.startsWith("$id|") }.forEach(images::remove)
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
        const val PAGE_SIZE = 60
        const val IMG_PROXY = "api/v2/img-proxy"
        const val IMAGE_CACHE_BYTES = 8 * 1024 * 1024
        const val IMAGE_MAX_BYTES = 4L * 1024 * 1024

        fun sha256(text: String): String =
            MessageDigest.getInstance("SHA-256").digest(text.toByteArray()).joinToString("") { "%02x".format(it) }
    }
}

/** One call, its answer sorted into the cases the guest screens handle. */
@Suppress("TooGenericExceptionCaught") // Retrofit and the converter throw anything; each becomes a case, cancellation stays.
internal suspend fun <W> call(fingerprint: String?, block: suspend () -> Response<W>): ShareResult<W> = try {
    val r = block()
    if (r.isSuccessful) {
        r.body()?.let { ShareResult.Ok(it) } ?: ShareResult.Failed("")
    } else {
        refusal(r.code(), ErrorBody.read(r.errorBody()?.string()))
    }
} catch (e: IOException) {
    if (e.causes().any { it is CertificateException || it is SSLPeerUnverifiedException }) {
        ShareResult.CertificateRejected(pinned = fingerprint != null)
    } else {
        ShareResult.Network
    }
} catch (_: SerializationException) {
    ShareResult.Failed("")
}

internal fun refusal(status: Int, body: ErrorBody): ShareResult<Nothing> = when {
    status == HTTP_GONE -> ShareResult.Ended(expired = body.errorCode == ErrorCode.SHARE_EXPIRED)
    status == HTTP_UNAUTHORIZED -> ShareResult.SessionInvalid
    body.errorCode == ErrorCode.SHARE_VIEW_NOT_ALLOWED -> ShareResult.ViewNotAllowed
    body.errorCode == ErrorCode.SHARE_CODE_INVALID -> ShareResult.CodeInvalid
    status == HTTP_TOO_MANY -> ShareResult.TooMany
    else -> ShareResult.Failed(body.text.orEmpty())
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
    is ShareResult.Failed -> this
    is ShareResult.SessionInvalid -> this
    is ShareResult.ViewNotAllowed -> this
    is ShareResult.CodeInvalid -> this
    is ShareResult.TooMany -> this
    is ShareResult.Network -> this
}

private const val HTTP_UNAUTHORIZED = 401
private const val HTTP_GONE = 410
private const val HTTP_TOO_MANY = 429
