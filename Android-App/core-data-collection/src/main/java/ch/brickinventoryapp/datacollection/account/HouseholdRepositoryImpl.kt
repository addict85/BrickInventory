package ch.brickinventoryapp.datacollection.account

import ch.brickinventoryapp.contract.AcquisitionsResponse
import ch.brickinventoryapp.contract.GenericResponse
import ch.brickinventoryapp.contract.HouseholdRedeemCheckRequest
import ch.brickinventoryapp.contract.HouseholdRedeemRequest
import ch.brickinventoryapp.contract.changeForPiece
import ch.brickinventoryapp.contract.changeForSet
import ch.brickinventoryapp.contract.mapping.asView
import ch.brickinventoryapp.data.repository.asSummary
import ch.brickinventoryapp.data.repository.done
import ch.brickinventoryapp.data.repository.mapData
import ch.brickinventoryapp.data.repository.promised
import ch.brickinventoryapp.data.repository.refreshList
import ch.brickinventoryapp.data.repository.refreshSingle
import ch.brickinventoryapp.dataapi.account.HouseholdRepository
import ch.brickinventoryapp.dataremote.api.HouseholdApi
import ch.brickinventoryapp.dataremote.api.passkeyJson
import ch.brickinventoryapp.dataremote.client.safeCall
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.HouseholdStatusView
import ch.brickinventoryapp.model.domain.InvitationView
import ch.brickinventoryapp.model.domain.MemberView
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.PurchaseChange
import ch.brickinventoryapp.model.domain.PurchaseCorrection
import ch.brickinventoryapp.model.domain.PurchasesView
import ch.brickinventoryapp.model.domain.StepUpProof
import ch.brickinventoryapp.model.local.Local
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.offline.OfflineStore
import ch.brickinventoryapp.offline.OfflineStore.FollowUp
import ch.brickinventoryapp.offline.Slots
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.withContext
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Household and acquisitions — via Retrofit; the common fetch logic stands in Fetch.kt.
 */
@Singleton
internal class HouseholdRepositoryImpl @Inject constructor(
    private val api: HouseholdApi,
    private val store: OfflineStore,
) : HouseholdRepository {

    // Only through the store: the screens read status and members from there, with their time.
    private suspend fun getHousehold(): Outcome<HouseholdStatusView> =
        safeCall { api.getHousehold() }.mapData { it.asView() }

    private suspend fun getHouseholdMembers(): Outcome<List<MemberView>> =
        safeCall { api.getHouseholdMembers() }.mapData { r -> r.members.map { it.asView() } }

    override fun observeHousehold(): Flow<Local<HouseholdStatusView>> = store.observe(Slots.HOUSEHOLD)
    override fun observeMembers(): Flow<Local<MemberView>> = store.observe(Slots.HOUSEHOLD_MEMBERS)

    override suspend fun refreshHousehold(): Outcome<Unit> = store.refreshSingle(Slots.HOUSEHOLD) { getHousehold() }
    override suspend fun refreshMembers(): Outcome<Unit> = store.refreshList(Slots.HOUSEHOLD_MEMBERS) { getHouseholdMembers() }

    override suspend fun createHouseholdInvite(): Outcome<InvitationView> =
        safeCall { api.createHouseholdInvite() }.promised({ it.success }) { InvitationView(it.code.orEmpty(), it.expiresIn) }

    override suspend fun checkHouseholdInvite(code: String): Outcome<String> =
        safeCall { api.checkHouseholdInvite(HouseholdRedeemCheckRequest(code = code)) }
            .promised({ it.success }) { it.inviter.username }

    /** The factor's code travels as `factor_code`: `code` is the invitation. */
    override suspend fun redeemHouseholdInvite(code: String, proof: StepUpProof): Outcome<Unit> =
        safeCall {
            api.redeemHouseholdInvite(
                HouseholdRedeemRequest(
                    code = code,
                    password = proof.password,
                    factorCode = proof.code,
                    passkey = passkeyJson(proof.passkey)
                )
            )
        }.done()

    /**
     * [subUserId]: unlink a sub-account. [mainUserId]: unlink oneself from this one
     * parent account. Without either the server unlinks all own parent accounts.
     */
    override suspend fun unlinkHousehold(subUserId: Int?, mainUserId: Int?): Outcome<Unit> =
        safeCall {
            api.unlinkHousehold(
                buildMap {
                    subUserId?.let { put("sub_user_id", it) }
                    mainUserId?.let { put("main_user_id", it) }
                }
            )
        }.done()

    override suspend fun discardSeparateAccount(subUserId: Int): Outcome<Unit> =
        safeCall { api.discardSeparateAccount(mapOf("sub_user_id" to subUserId)) }.done()

    override suspend fun getAcquisitions(setNumber: String): Outcome<PurchasesView> =
        safeCall { api.getAcquisitions(setNumber) }.mapData { it.asPurchases() }

    override suspend fun updateAcquisition(
        setNumber: String,
        acquisitionId: Int,
        purchasePrice: Money?,
        condition: Condition?,
        quantity: Int?,
        date: String?,
        ownerUserId: Int?
    ): Outcome<PurchaseChange> =
        withSummary {
            api.updateAcquisition(
                setNumber,
                acquisitionId,
                // changeForSet(): sets carry the price as `purchase_price`.
                changeForSet(purchasePrice?.asDouble(), condition, quantity, date, ownerUserId)
            )
        }

    override suspend fun deleteAcquisition(setNumber: String, acquisitionId: Int): Outcome<PurchaseChange> =
        withSummary { api.deleteAcquisition(setNumber, acquisitionId) }

    override suspend fun getPartAcquisitions(partNumber: String, colorId: Int): Outcome<PurchasesView> =
        safeCall { api.getPartAcquisitions(partNumber, colorId) }.mapData { it.asPurchases() }

    override suspend fun updatePartAcquisition(
        partNumber: String,
        colorId: Int,
        id: Int,
        correction: PurchaseCorrection,
    ): Outcome<PurchaseChange> =
        withSummary { api.updatePartAcquisition(partNumber, colorId, id, correction.forItem()) }

    override suspend fun deletePartAcquisition(partNumber: String, colorId: Int, id: Int): Outcome<Unit> =
        safeCall { api.deletePartAcquisition(partNumber, colorId, id) }.promised({ it.success }, { null }) { }

    // Minifig acquisitions
    override suspend fun getFigAcquisitions(figNumber: String): Outcome<PurchasesView> =
        safeCall { api.getFigAcquisitions(figNumber) }.mapData { it.asPurchases() }

    override suspend fun updateFigAcquisition(figNumber: String, id: Int, correction: PurchaseCorrection): Outcome<PurchaseChange> =
        withSummary { api.updateFigAcquisition(figNumber, id, correction.forItem()) }

    override suspend fun deleteFigAcquisition(figNumber: String, id: Int): Outcome<Unit> =
        safeCall { api.deleteFigAcquisition(figNumber, id) }.promised({ it.success }, { null }) { }

    /**
     * If the server sends the set's new sum along, the store takes it over, and the
     * tile follows without a new list; otherwise the caller must fetch the state. Like caughtUp not cancelled:
     * a price typed and left at once must still arrive.
     */
    private suspend fun withSummary(call: suspend () -> retrofit2.Response<GenericResponse>): Outcome<PurchaseChange> = withContext(
        NonCancellable
    ) {
        safeCall(call).promised({ it.success }) { it }.let { r ->
            when (r) {
                is Outcome.Failure -> r
                is Outcome.Success -> {
                    val agg = r.data.set?.takeIf { it.setNumber.isNotBlank() }
                    agg?.let { store.applyChange(FollowUp.SetSummary(it.asSummary())) }
                    Outcome.Success(PurchaseChange(agg != null, r.data.parts, r.data.minifigs))
                }
            }
        }
    }
}

private fun AcquisitionsResponse.asPurchases() = PurchasesView(acquisitions.map { it.asView() }, totals.asView())

private fun PurchaseCorrection.forItem() =
    changeForPiece(
        price = price?.asDouble(),
        condition = condition,
        quantity = quantity,
        date = date?.toString(),
        ownerUserId = owner
    )
