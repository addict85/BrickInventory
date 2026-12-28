package ch.brickinventoryapp.account.ui.viewmodel

import ch.brickinventoryapp.uistate.PasskeyAnswer
import ch.brickinventoryapp.uistate.PasskeyAsk

/** The account card: profile, the stepped password change and deleting the account. */
internal interface ProfileActions {
    fun saveProfile(username: String, email: String, firstName: String, lastName: String)

    /** From the settings: the dialog asks for the proof first. [revokePasskeys]: remove all passkeys too. */
    fun changePasswordStepped(newValue: String, revokePasskeys: Boolean)

    /** Deletes the own account for good, after the step-up. */
    fun deleteAccount()

    /** Clears the card's message once the user types on. */
    fun accountMessageRoute()
}

/**
 * The signed-in devices card: list, the follow-up question and signing a device out.
 * Its own interface beside the profile, because the card loads and fails on its own.
 */
internal interface DevicesActions {
    fun loadDevices()

    /** [tokenId] null means all other devices. */
    fun redeemQuestion(tokenId: String?)
    fun cancelRedeem()
    fun redeemConfirm()

    /** Signs out so the next sign-in binds this device; offered only once its binding failed. */
    fun relogin()
}

/**
 * The second factor's steps: status, setup, confirmation, new codes, switching off. The
 * mandatory setup screen in MainActivity uses them too, without the rest of the account page.
 */
internal interface SecondFactorActions {
    fun loadSecondFactor()

    /** [password] only from the mandatory setup form; settings start without one. */
    fun startSecondFactorSetUp(password: String? = null)
    fun confirmSecondFactor(code: String)
    fun renewSecondFactorCodes()
    fun disableSecondFactor()
    fun secondFactorBack()
}

/** The passkeys card: list, adding and removal; both changes always go through the step-up dialog. */
internal interface PasskeysActions {
    fun loadPasskeys()

    /** A new passkey on this device; [create] is the system's sheet, [name] the device's model. */
    fun addPasskey(create: PasskeyCreate, name: String)
    fun removePasskeyQuestion(id: Int)
    fun cancelPasskeyRemoval()
    fun removePasskeyConfirm()
}

/**
 * The step-up dialog's answers. Every ViewModel with proven steps holds its own gate (StepUpGate), as
 * HouseholdViewModel does: the dialog belongs to the step that opened it.
 */
internal interface StepUpActions {
    fun stepUpConfirm(value: String)
    fun stepUpCancel()

    /** The second factor with a passkey instead of the code; [ask] is the system's picker. */
    fun stepUpPasskey(ask: PasskeyAsk)
}

/** Makes a new passkey from the server's creation options (WebAuthn JSON); the answer carries the registration. */
public fun interface PasskeyCreate {
    public suspend fun create(optionsJson: String): PasskeyAnswer
}
