package ch.brickinventoryapp.dataapi.account

import ch.brickinventoryapp.model.domain.AccountOwner
import ch.brickinventoryapp.model.domain.PasskeyOverview
import ch.brickinventoryapp.model.domain.ProfileChange
import ch.brickinventoryapp.model.domain.ProfileSaved
import ch.brickinventoryapp.model.domain.ProfileView
import ch.brickinventoryapp.model.domain.SecondFactorSetup
import ch.brickinventoryapp.model.domain.SecondFactorStatus
import ch.brickinventoryapp.model.domain.StepUpProof
import ch.brickinventoryapp.model.outcome.Outcome

/**
 * The own account: profile, password and second factor here; sign-in, devices and settings
 * through the narrower interfaces it joins. A screen injects the narrowest one it needs; the
 * whole is what the implementation (AccountRepositoryImpl) and the test factories provide.
 */
interface AccountRepository : SignInRepository, DeviceAccessRepository, AccountSettingsRepository {
    suspend fun getMe(): Outcome<AccountOwner?>

    suspend fun getProfile(): Outcome<ProfileView>

    suspend fun secondFactorStatus(): Outcome<SecondFactorStatus>

    /** [password] is the step-up proof: the account has no factor yet. */
    suspend fun setUpSecondFactor(password: String? = null): Outcome<SecondFactorSetup>

    suspend fun secondFactorConfirm(code: String): Outcome<List<String>>

    suspend fun disableSecondFactor(proof: StepUpProof = StepUpProof()): Outcome<Unit>

    suspend fun secondFactorNewCodes(proof: StepUpProof = StepUpProof()): Outcome<List<String>>

    /** [proof] only counts for a new address; the server ignores it otherwise. */
    suspend fun updateProfile(change: ProfileChange, proof: StepUpProof = StepUpProof()): Outcome<ProfileSaved>

    suspend fun changePassword(current: String, newValue: String, code: String? = null, passkey: String? = null): Outcome<Unit>

    /** Deletes the own account for good; [proof] is the step-up the server requires. */
    suspend fun deleteAccount(proof: StepUpProof = StepUpProof()): Outcome<Unit>

    suspend fun getPasskeys(): Outcome<PasskeyOverview>

    /** How many were removed (0: already gone); [proof] is the step-up the server always asks for. */
    suspend fun deletePasskey(id: Int, proof: StepUpProof = StepUpProof()): Outcome<Int>
}
