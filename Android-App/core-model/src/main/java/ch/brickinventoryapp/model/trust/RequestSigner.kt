package ch.brickinventoryapp.model.trust

/**
 * The device's request key (core-security, Keystore). Null while there is none: the request then goes out
 * unsigned, which the server accepts only for an access that never registered a key. It lies here so that the
 * vault (core-security) and the network guard (core-network) share it without knowing each other.
 */
public fun interface RequestSigner {
    public fun sign(message: ByteArray): ByteArray?
}
