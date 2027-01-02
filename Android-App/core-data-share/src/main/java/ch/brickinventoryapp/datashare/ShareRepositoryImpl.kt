package ch.brickinventoryapp.datashare

import android.util.LruCache
import ch.brickinventoryapp.contract.GuestShare
import ch.brickinventoryapp.contract.ShareConfirmRequest
import ch.brickinventoryapp.contract.ShareHandoffRedeemRequest
import ch.brickinventoryapp.contract.ShareOpenRequest
import ch.brickinventoryapp.data.util.readAtMost
import ch.brickinventoryapp.data.util.readPdfIntoMemory
import ch.brickinventoryapp.dataapi.instructions.DownloadFailed
import ch.brickinventoryapp.dataapi.instructions.INSTRUCTION_IN_STORAGE_UNTIL
import ch.brickinventoryapp.dataapi.session.Credentials
import ch.brickinventoryapp.dataapi.session.GuestShareCleanup
import ch.brickinventoryapp.dataapi.share.ReceivedShare
import ch.brickinventoryapp.dataapi.share.ShareRepository
import ch.brickinventoryapp.dataapi.share.ShareResult
import ch.brickinventoryapp.dataapi.share.SharedPdf
import ch.brickinventoryapp.dataapi.share.SharedPdfs
import ch.brickinventoryapp.dataapi.share.SharedView
import ch.brickinventoryapp.model.address.isLocalAddress
import ch.brickinventoryapp.model.coroutines.ApplicationScope
import ch.brickinventoryapp.model.coroutines.BrickDispatchers
import ch.brickinventoryapp.model.coroutines.Dispatcher
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.model.util.LockWipe
import ch.brickinventoryapp.model.util.catchUnlessCancelled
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
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.Request
import java.security.MessageDigest
import java.util.Base64
import java.util.Collections
import java.util.UUID
import java.util.concurrent.CopyOnWriteArrayList
import javax.inject.Inject
import javax.inject.Provider
import javax.inject.Singleton

/**
 * Guest access to read-only shares. Only [GuestShareStore] writes to disk, and only the credential; lists and
 * images stay in memory, so a removed or expired share leaves nothing of the owner's collection on the device.
 */
@Singleton
internal class ShareRepositoryImpl @Inject constructor(
    private val store: GuestShareStore,
    private val clients: ShareClients,
    @param:Dispatcher(BrickDispatchers.IO) private val io: CoroutineDispatcher,
    @param:ApplicationScope private val scope: CoroutineScope,
    lockWipe: LockWipe,
    private val keys: GuestKeys,
    /** The signed-in account's server: a share there is no foreign server. A provider, read only when a link opens. */
    private val credentials: Provider<Credentials>,
) : ShareRepository, SharedPdfs, ShareReads, GuestShareCleanup {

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
        clients.signerFor = { token ->
            (store.all.value.orEmpty() + leaving).firstOrNull { it.guestToken == token }?.keyId?.let(keys::signer)
        }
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

    override suspend fun redeemHandoff(host: String, fingerprint: String?, handoff: String): ShareResult<String> {
        if (pinPending(host, fingerprint)) return ShareResult.CertificateRejected(pinned = true)
        return call(fingerprint) { clients.server(host, fingerprint).api.redeemShareHandoff(ShareHandoffRedeemRequest(handoff)) }
            .then { it.token }
    }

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

    // The memfd bound of the viewer: what fits there needs no file, and nothing of a share lands on disk.
    override suspend fun instructionPdf(pdf: SharedPdf, progress: (Long, Long) -> Unit): ByteArray = withContext(io) {
        val record = catchUnlessCancelled { store.find(pdf.share) }.getOrNull() ?: throw DownloadFailed(HTTP_UNAUTHORIZED)
        val server = clients.server(record.host, record.fingerprint)
        val r = if (pdf.manual) {
            server.pdfs.downloadShareUpload(auth(record), pdf.setNumber, pdf.instruction)
        } else {
            server.pdfs.downloadShareInstruction(auth(record), pdf.setNumber, pdf.instruction)
        }
        val body = r.body()
        if (!r.isSuccessful || body == null) {
            r.errorBody()?.close()
            throw DownloadFailed(r.code())
        }
        body.use { readPdfIntoMemory(it, INSTRUCTION_IN_STORAGE_UNTIL, progress) }
    }

    /** An image of the share's server, kept in memory only; [SharedContentImpl] hands it to the screens. */
    suspend fun image(id: String, address: String): ByteArray? = withContext(io) {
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

    /** Shares already gone from the device whose servers are still being told: that last request is signed too. */
    private val leaving = CopyOnWriteArrayList<GuestRecord>()

    // Not cancellable: the screen that asked closes at once, and a half-done removal would keep the credential.
    override suspend fun remove(id: String) = withContext(NonCancellable) {
        val record = withContext(io) { catchUnlessCancelled { store.find(id) }.getOrNull() } ?: return@withContext
        // First here, then there: a friend's server that is switched off must not keep the share on the screen.
        leaving += record
        withContext(io) {
            store.delete(id)
            publish()
        }
        images.snapshot().keys.filter { it.startsWith("$id|") }.forEach(images::remove)
        takeLeave(listOf(record))
    }

    /**
     * The store cleared outright: a record the vault no longer opens and the foreign hosts the guest said yes to go
     * too, nothing of the guest stays for the next person. The servers are told beside it, as in [remove]: sign-out
     * deletes the account's data after this and must wait for nobody else's server.
     */
    override suspend fun removeAll() {
        withContext(NonCancellable + io) {
            val records = catchUnlessCancelled { store.load() }.getOrNull().orEmpty()
            leaving += records
            store.clearAll()
            publish()
            images.evictAll()
            scope.launch { takeLeave(records) }
        }
    }

    /** Every server ends its guest session if it answers in time; the keys and the open connections go either way. */
    private suspend fun takeLeave(records: List<GuestRecord>) {
        withTimeoutOrNull(LEAVE_MILLIS) {
            for (r in records) {
                launch { catchUnlessCancelled { clients.server(r.host, r.fingerprint).api.logoutShare(auth(r)) } }
            }
        }
        withContext(NonCancellable + io) {
            leaving -= records.toSet()
            for (r in records) {
                r.keyId?.let(keys::discard)
                // No open TLS connection may stay to a server whose share is gone; another share there keeps its client.
                val others = store.all.value.orEmpty().any { it.host == r.host && it.fingerprint == r.fingerprint }
                if (!others) clients.drop(r.host, r.fingerprint)
            }
        }
    }

    override suspend fun <T> read(id: String, block: suspend ShareCalls.(auth: String) -> ShareResult<T>): ShareResult<T> =
        withRecord(id) { record, server -> ShareCalls(server.api, record.fingerprint).block(auth(record)) }

    private suspend fun <T> withRecord(id: String, block: suspend (GuestRecord, ShareServer) -> ShareResult<T>): ShareResult<T> {
        val record = withContext(io) { catchUnlessCancelled { store.find(id) }.getOrNull() } ?: return ShareResult.SessionInvalid
        return block(record, clients.server(record.host, record.fingerprint))
    }

    /** The server's own images by path, foreign ones only through its proxy; nothing else leaves the app. */
    private fun imageUrl(server: ShareServer, address: String) = when {
        // Resolved first, then compared: `//` and `/\` both name another host, and the request carries the guest token.
        address.startsWith("/") -> server.base.resolve(address)?.takeIf {
            it.scheme == server.base.scheme && it.host == server.base.host && it.port == server.base.port
        }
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
        const val IMG_PROXY = "api/v2/img-proxy"
        const val IMAGE_CACHE_BYTES = 8 * 1024 * 1024

        /** All servers together at a removal; the account's own gets as long at sign-out. */
        const val LEAVE_MILLIS = 3_000L

        const val IMAGE_MAX_BYTES = 4L * 1024 * 1024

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
