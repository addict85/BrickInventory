package ch.brickinventoryapp.security

/** Whom the clients of the own server trust: remembered pins and the switch for user CAs. */
interface TrustStore : PinStore {
    fun userCaAllowed(): Boolean
    fun setUserCa(an: Boolean)
}
