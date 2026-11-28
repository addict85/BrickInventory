package ch.brickinventoryapp.dataapi.account

import ch.brickinventoryapp.model.domain.HouseholdStatusView
import ch.brickinventoryapp.model.domain.InvitationView
import ch.brickinventoryapp.model.domain.MemberView
import ch.brickinventoryapp.model.outcome.Outcome

/**
 * The household: members, invitations, accounts; the acquisitions through
 * [AcquisitionsRepository], which the implementation (HouseholdRepositoryImpl) serves too.
 * An interface so that ViewModels and tests do not depend on Retrofit and the store.
 */
interface HouseholdRepository : AcquisitionsRepository {
    suspend fun getHousehold(): Outcome<HouseholdStatusView>

    suspend fun getHouseholdMembers(): Outcome<List<MemberView>>

    suspend fun createHouseholdInvite(): Outcome<InvitationView>

    suspend fun redeemHouseholdInvite(code: String): Outcome<Unit>

    suspend fun unlinkHousehold(subUserId: Int? = null, mainUserId: Int? = null): Outcome<Unit>

    suspend fun discardSeparateAccount(subUserId: Int): Outcome<Unit>
}
