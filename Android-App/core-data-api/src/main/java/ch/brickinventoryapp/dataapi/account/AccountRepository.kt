package ch.brickinventoryapp.dataapi.account

import ch.brickinventoryapp.model.domain.AccountOwner
import ch.brickinventoryapp.model.domain.ProfileChange
import ch.brickinventoryapp.model.domain.ProfileSaved
import ch.brickinventoryapp.model.domain.ProfileView
import ch.brickinventoryapp.model.domain.SecondFactorSetup
import ch.brickinventoryapp.model.domain.SecondFactorStatus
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

    /** [password] only from the mandatory setup mask; settings send none. */
    suspend fun setUpSecondFactor(password: String? = null): Outcome<SecondFactorSetup>

    suspend fun secondFactorConfirm(code: String): Outcome<List<String>>

    suspend fun disableSecondFactor(): Outcome<Unit>

    suspend fun secondFactorNewCodes(): Outcome<List<String>>

    suspend fun updateProfile(change: ProfileChange): Outcome<ProfileSaved>

    suspend fun changePassword(current: String, newValue: String, code: String? = null): Outcome<Unit>
}
