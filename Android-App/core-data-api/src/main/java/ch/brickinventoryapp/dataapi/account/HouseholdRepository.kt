package ch.brickinventoryapp.dataapi.account

import ch.brickinventoryapp.model.domain.HouseholdStatusView
import ch.brickinventoryapp.model.domain.InvitationView
import ch.brickinventoryapp.model.domain.MemberView
import ch.brickinventoryapp.model.domain.StepUpProof
import ch.brickinventoryapp.model.local.Local
import ch.brickinventoryapp.model.outcome.Outcome
import kotlinx.coroutines.flow.Flow

/**
 * The household: members, invitations, accounts; the acquisitions through
 * [AcquisitionsRepository], which the implementation (HouseholdRepositoryImpl) serves too.
 * An interface so that ViewModels and tests do not depend on Retrofit and the store.
 */
public interface HouseholdRepository : AcquisitionsRepository {
    /*
     * Status and members from the store, so that both read without a connection with their time;
     * each refresh… replaces the stored rows on success and leaves them on an error. Writes stay online-only.
     */
    public fun observeHousehold(): Flow<Local<HouseholdStatusView>>
    public fun observeMembers(): Flow<Local<MemberView>>

    public suspend fun refreshHousehold(): Outcome<Unit>
    public suspend fun refreshMembers(): Outcome<Unit>

    public suspend fun createHouseholdInvite(): Outcome<InvitationView>

    /** The inviter's name for [code], without redeeming it: whoever agrees should know to whom. */
    public suspend fun checkHouseholdInvite(code: String): Outcome<String>

    /** [proof]: the step-up proof; joining gives the main account lasting access. */
    public suspend fun redeemHouseholdInvite(code: String, proof: StepUpProof = StepUpProof()): Outcome<Unit>

    public suspend fun unlinkHousehold(subUserId: Int? = null, mainUserId: Int? = null): Outcome<Unit>

    public suspend fun discardSeparateAccount(subUserId: Int): Outcome<Unit>
}
