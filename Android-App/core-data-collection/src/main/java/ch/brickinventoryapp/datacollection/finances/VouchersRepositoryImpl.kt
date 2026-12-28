package ch.brickinventoryapp.datacollection.finances

import ch.brickinventoryapp.contract.BalanceReply
import ch.brickinventoryapp.contract.SecondFactorRequest
import ch.brickinventoryapp.contract.VoucherReply
import ch.brickinventoryapp.contract.VoucherRequest
import ch.brickinventoryapp.contract.mapping.asView
import ch.brickinventoryapp.data.repository.decodeOrNull
import ch.brickinventoryapp.data.repository.done
import ch.brickinventoryapp.data.repository.mapData
import ch.brickinventoryapp.data.repository.promised
import ch.brickinventoryapp.data.repository.refreshPaged
import ch.brickinventoryapp.dataapi.finances.VouchersRepository
import ch.brickinventoryapp.dataremote.api.VouchersApi
import ch.brickinventoryapp.dataremote.api.asRequest
import ch.brickinventoryapp.dataremote.client.safeCall
import ch.brickinventoryapp.dataremote.device.NetworkState.RetryPolicy
import ch.brickinventoryapp.model.domain.BalanceInfo
import ch.brickinventoryapp.model.domain.ErrorCode
import ch.brickinventoryapp.model.domain.PlaintextView
import ch.brickinventoryapp.model.domain.StepUpProof
import ch.brickinventoryapp.model.domain.VoucherInfo
import ch.brickinventoryapp.model.domain.VoucherStorage
import ch.brickinventoryapp.model.domain.VoucherView
import ch.brickinventoryapp.model.domain.asMoney
import ch.brickinventoryapp.model.local.Local
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.network.data.api.ErrorBody
import ch.brickinventoryapp.offline.OfflineStore
import ch.brickinventoryapp.offline.Slots
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.map
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.ResponseBody.Companion.toResponseBody
import org.json.JSONException
import org.json.JSONObject
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Vouchers — LEGO gift cards in the own profile. Stored locally is the
 * list without PIN and only with the last four digits of the number: offline
 * „which voucher, how much“ suffices; number plus PIN would be money on disk.
 */
@Singleton
internal class VouchersRepositoryImpl @Inject constructor(
    private val api: VouchersApi,
    private val store: OfflineStore,
    private val retry: RetryPolicy,
    private val json: Json,
) : VouchersRepository {

    /**
     * The server's masks of number and PIN from the last fetch, by area and id. The store keeps
     * neither (withoutSecret); in memory they let the list look as online while it is the store's.
     */
    private val masks = MutableStateFlow<Pair<String, Map<Int, VoucherView>>?>(null)

    /** The area whose server said it asks LEGO for no balance; bound to it, or it would count for the next server too. */
    private val lookupOffIn = MutableStateFlow<String?>(null)

    override val balanceLookupOff: Flow<Boolean> = lookupOffIn.map { it != null && it == store.area() }

    override fun observeVouchers(): Flow<Local<VoucherView>> =
        combine(store.observe(Slots.VOUCHERS), masks) { local, m ->
            val own = m?.takeIf { it.first == store.area() }?.second.orEmpty()
            local.copy(list = local.list.map { g -> own[g.id]?.let { g.copy(number = it.number, pin = it.pin) } ?: g })
        }

    override suspend fun refreshVouchers(): Outcome<Unit> {
        val area = store.area()
        return store.refreshPaged(
            Slots.VOUCHERS,
            { l: List<VoucherView> -> l.also { keepMasks(area, it) }.map(::withoutSecret) },
            { it.size },
            retry
        ) { _ ->
            safeCall { api.getVouchers() }.mapData { l ->
                lookupOffIn.value = area.takeIf { l.balanceLookupOff }
                l.vouchers.map { it.asView() }
            }
        }
    }

    private fun keepMasks(area: String?, list: List<VoucherView>) {
        if (area != null) masks.value = area to list.associateBy { it.id }
    }

    // A write changes what the server computes (mask, amount, order): the list is fetched again afterwards.
    private suspend fun <T> Outcome<T>.refreshed(): Outcome<T> = also { if (it is Outcome.Success) refreshVouchers() }

    override suspend fun create(info: VoucherInfo): Outcome<VoucherStorage> =
        safeCall { api.createVoucher(info.asRequest()) }.saved().refreshed()

    override suspend fun edit(id: Int, info: VoucherInfo): Outcome<VoucherStorage> =
        safeCall { api.changeVoucher(id, info.asRequest()) }.saved().refreshed()

    /**
     * Without outbox: the dialog asked „are you sure“ for a card that is still there; a
     * buffered delete would run later against whatever the list holds then.
     */
    override suspend fun deleteVoucher(id: Int): Outcome<Unit> =
        safeCall { api.deleteVoucher(id, SecondFactorRequest()) }.done().refreshed()

    override suspend fun restore(id: Int): Outcome<VoucherStorage> = safeCall { api.restoreVoucher(id) }.saved().refreshed()

    /** Number and PIN in plaintext; never in cache or store. */
    override suspend fun plaintext(id: Int, proof: StepUpProof): Outcome<PlaintextView> =
        safeCall { api.voucherPlaintext(id, proof.asRequest()) }.mapData { it.asView() }

    /**
     * A one-time ticket for the PDF of a voucher, without [id] for the PDF
     * of all. The one place for the release contract; the address for it is built by
     * voucherPdfAddress() in VoucherAddresses.kt.
     */
    override suspend fun pdfRelease(id: Int?, proof: StepUpProof): Outcome<String> {
        val request = proof.asRequest()
        return safeCall { if (id == null) api.voucherExportRelease(request) else api.voucherPdfRelease(id, request) }
            .mapData { it.ticket }
    }

    /**
     * Query the balance at LEGO. Without a refresh of its own: a run asks card after card, and its caller
     * fetches the list once at the end (refreshVouchers). A blocked query becomes success=false because the
     * pass over all cards needs `reason` and `waitSeconds` from the body; other errors stay errors.
     */
    override suspend fun balance(id: Int): Outcome<BalanceInfo> = safeCall {
        val response = api.queryBalance(id)
        if (response.isSuccessful) return@safeCall response
        val raw = response.errorBody()?.string()
        if (ErrorBody.read(raw).errorCode !in BALANCE_LOCKED && !isAccountLimit(raw)) {
            // The body is read; safeCall gets it anew, otherwise it would lack the sentence.
            return@safeCall retrofit2.Response.error(
                response.code(),
                (raw ?: "").toResponseBody("application/json".toMediaType())
            )
        }
        val parsed = raw?.let {
            decodeOrNull<BalanceRefusal>(json, it)?.asReply()
        }
        if (parsed != null) {
            retrofit2.Response.success(parsed)
        } else {
            retrofit2.Response.error(response.code(), (raw ?: "").toResponseBody("application/json".toMediaType()))
        }
    }.mapData {
        BalanceInfo(
            success = it.success && it.voucher != null,
            voucher = it.voucher?.asView(),
            displayed = it.displayed,
            currencyChanged = it.currencyChanged,
            reason = it.reason,
            waitSeconds = it.waitSeconds,
            error = it.error,
            removed = it.removed
        )
    }

    /**
     * Create from the PDF — with values contributed by hand. Empty fields are not sent (`asPart` returns null): on the
     * server „what comes along wins“ applies, an empty part would overwrite what was read with nothing. The media type
     * comes from the file picker, not guessed; the server accepts only `application/pdf`.
     */
    override suspend fun fromPdf(
        fileName: String,
        type: String,
        content: ByteArray,
        number: String?,
        pin: String?,
        amount: String?,
        currency: String?,
    ): Outcome<VoucherStorage> {
        val bodyBytes = content.toRequestBody(type.toMediaType())
        val part = okhttp3.MultipartBody.Part.createFormData("file", fileName, bodyBytes)
        return safeCall {
            val response = api.uploadVoucherPdf(
                part,
                asPart(number),
                asPart(pin),
                asPart(amount),
                asPart(currency),
            )
            // With 422 the server has read the PDF but found too little; what it
            // could read the UI needs for prefilling. safeCall would keep only
            // sentence and code, hence the response becomes success=false here.
            if (response.code() == 422) {
                val raw = response.errorBody()?.string()
                // Too many pages: nothing was read, the form has nothing to prefill.
                // An error with sentence and code, otherwise it would say „read incompletely“.
                val tooLong = ErrorBody.read(raw).errorCode == ErrorCode.PDF_TOO_MANY_PAGES
                val parsed = raw?.takeIf { !tooLong }?.let {
                    decodeOrNull<VoucherReply>(json, it)
                }
                when {
                    parsed != null -> retrofit2.Response.success(parsed)
                    tooLong -> retrofit2.Response.error<VoucherReply>(
                        response.code(),
                        (raw ?: "").toResponseBody("application/json".toMediaType())
                    )
                    else -> response
                }
            } else {
                response
            }
        }.mapData { a ->
            if (a.success) {
                VoucherStorage.Saved(a.multiple?.added, a.multiple?.updated)
            } else {
                a.parsed.let { g -> VoucherStorage.Incomplete(g?.number, g?.pin, g?.amount.asMoney(), g?.currency) }
            }
        }.also { r -> if (r is Outcome.Success && r.data is VoucherStorage.Saved) refreshVouchers() }
    }

    // No own PDF download: the PDF viewer gets an address and loads it with
    // the signed-in client (InstructionLoader — token, cleartext ban and
    // 401 message hang on it). An own path would be a second version and would put
    // number and PIN into the device's cache.

    companion object {
        /** What stays of a voucher offline: no PIN, of the number the last four digits. */
        fun withoutSecret(g: VoucherView): VoucherView =
            g.copy(number = if (g.number.length > 4) "…" + g.number.takeLast(4) else g.number, pin = null)

        /** The codes under which the server defers a balance query. */
        private val BALANCE_LOCKED = setOf(ErrorCode.BALANCE_SPACING, ErrorCode.BALANCE_BOT_GUARD)

        /** The limit per account shares the code with the general throttle; only `reason` distinguishes. */
        private fun isAccountLimit(raw: String?): Boolean = try {
            val o = JSONObject(raw ?: return false)
            ErrorCode.from(o.optString("code")) == ErrorCode.TOO_MANY_REQUESTS && o.optString("reason") == "konto"
        } catch (_: JSONException) {
            false
        }
    }

    /** Empty means „do not send" — see the reasoning at fromPdf(). */
    private fun asPart(value: String?): okhttp3.RequestBody? =
        value?.trim()?.takeIf { it.isNotEmpty() }?.toRequestBody("text/plain".toMediaType())
}

/**
 * A deferred balance query: an error body with `reason` and `waitSeconds`, not a BalanceReply
 * (that one requires the voucher and the flags of an answered query, which a refusal lacks).
 */
@Serializable
private data class BalanceRefusal(
    val reason: String? = null,
    val waitSeconds: Int? = null,
    val error: String? = null,
    val code: String? = null
) {
    fun asReply() = BalanceReply(
        success = false, voucher = null, displayed = null, currencyChanged = false, removed = false,
        reason = reason, waitSeconds = waitSeconds, error = error, code = code
    )
}

/** A refusal when creating or changing is an error with the server's sentence. */
private fun Outcome<VoucherReply>.saved(): Outcome<VoucherStorage> =
    promised({ it.success }, { it.error }) { VoucherStorage.Saved(it.multiple?.added, it.multiple?.updated) }

private fun VoucherInfo.asRequest() = VoucherRequest(number = number, pin = pin, amount = amount.asDouble(), currency = currency)
