package ch.brickinventoryapp.security

/** Whom the clients of the own server trust: remembered pins and the switch for user CAs. */
public interface TrustStore : PinStore {
    public fun userCaAllowed(): Boolean
    public fun setUserCa(on: Boolean)
}
