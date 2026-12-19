package ch.brickinventoryapp.model.trust

/**
 * The device's request key (core-security, Keystore). Null while there is none: the request then goes out
 * unsigned, which the server accepts only for an access that never registered a key. It lies here so that the
 * vault (core-security) and the network guard (core-network) share it without knowing each other.
 */
public fun interface RequestSigner {
    /** Null only without a key; a key that exists but cannot sign throws [SigningFailed]. */
    public fun sign(message: ByteArray): ByteArray?
}

/**
 * The key exists but did not sign. Never a reason to send unsigned: [permanent] (invalidated, unreadable) ends the
 * access so the user signs in with a new key; otherwise the request fails like a lost connection and is retried.
 */
public class SigningFailed(public val permanent: Boolean, cause: Throwable) :
    java.io.IOException("request key did not sign", cause)
