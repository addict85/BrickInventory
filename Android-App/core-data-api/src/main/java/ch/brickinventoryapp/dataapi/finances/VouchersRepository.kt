package ch.brickinventoryapp.dataapi.finances

import ch.brickinventoryapp.model.domain.BalanceInfo
import ch.brickinventoryapp.model.domain.PlaintextView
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
interface VouchersRepository {
    /**
     * The list from the store — without PIN, the number shortened — shown at once; online the
     * server's masks lie over it. [refreshVouchers] fills it, and so does every write that succeeds.
     */
    fun observeVouchers(): Flow<Local<VoucherView>>

    suspend fun refreshVouchers(): Outcome<Unit>

    suspend fun create(info: VoucherInfo): Outcome<VoucherStorage>

    suspend fun edit(id: Int, info: VoucherInfo): Outcome<VoucherStorage>

    suspend fun deleteVoucher(id: Int): Outcome<Unit>

    suspend fun restore(id: Int): Outcome<VoucherStorage>

    suspend fun plaintext(id: Int): Outcome<PlaintextView>

    suspend fun pdfRelease(id: Int?): Outcome<String>

    suspend fun balance(id: Int): Outcome<BalanceInfo>

    suspend fun fromPdf(
        fileName: String,
        type: String,
        content: ByteArray,
        number: String? = null,
        pin: String? = null,
        amount: String? = null,
        currency: String? = null,
    ): Outcome<VoucherStorage>
}
