package ch.brickinventoryapp.account.ui.viewmodel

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
}

/**
 * The second factor's steps: status, setup, confirmation, new codes, switching off. The
 * mandatory setup screen in MainActivity uses them too, without the rest of the account page.
 */
internal interface SecondFactorActions {
    fun loadSecondFactor()

    /** [password] only from the mandatory setup mask; settings start without one. */
    fun setUpSecondFactorOne(password: String? = null)
    fun confirmSecondFactor(code: String)
    fun renewSecondFactorCodes()
    fun disableSecondFactor()
    fun secondFactorBack()
}
