package ch.brickinventoryapp.dataapi.finances

import ch.brickinventoryapp.model.domain.BalanceInfo
import ch.brickinventoryapp.model.domain.PlaintextView
import ch.brickinventoryapp.model.domain.StepUpProof
import ch.brickinventoryapp.model.domain.VoucherInfo
import ch.brickinventoryapp.model.domain.VoucherStorage
import ch.brickinventoryapp.model.domain.VoucherView
import ch.brickinventoryapp.model.local.Local
import ch.brickinventoryapp.model.outcome.Outcome
import kotlinx.coroutines.flow.Flow

/**
 * Vouchers including PDF and balance query.
 * An interface so that ViewModels and tests do not depend on the implementation with
 * Retrofit and store (VouchersRepositoryImpl).
 */
public interface VouchersRepository {
    /**
     * The list from the store — without PIN, the number shortened — shown at once; online the
     * server's masks lie over it. [refreshVouchers] fills it, and so does every write that succeeds.
     */
    public fun observeVouchers(): Flow<Local<VoucherView>>

    public suspend fun refreshVouchers(): Outcome<Unit>

    /** Whether this server asks LEGO for no balance, as its last answer said; false until it has said so. */
    public val balanceLookupOff: Flow<Boolean>

    public suspend fun create(info: VoucherInfo): Outcome<VoucherStorage>

    public suspend fun edit(id: Int, info: VoucherInfo): Outcome<VoucherStorage>

    public suspend fun deleteVoucher(id: Int): Outcome<Unit>

    public suspend fun restore(id: Int): Outcome<VoucherStorage>

    /** [proof]: only once per window; inside it the server lets the reveal through without one. */
    public suspend fun plaintext(id: Int, proof: StepUpProof = StepUpProof()): Outcome<PlaintextView>

    public suspend fun pdfRelease(id: Int?, proof: StepUpProof = StepUpProof()): Outcome<String>

    public suspend fun balance(id: Int): Outcome<BalanceInfo>

    public suspend fun fromPdf(
        fileName: String,
        type: String,
        content: ByteArray,
        number: String? = null,
        pin: String? = null,
        amount: String? = null,
        currency: String? = null,
    ): Outcome<VoucherStorage>
}
