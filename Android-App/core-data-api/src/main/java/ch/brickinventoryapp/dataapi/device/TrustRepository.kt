package ch.brickinventoryapp.dataapi.device

import ch.brickinventoryapp.model.trust.CertificateUnresolved
import ch.brickinventoryapp.model.trust.CodeCheck
import ch.brickinventoryapp.model.trust.RpIdFinding
import kotlinx.coroutines.flow.StateFlow
import kotlinx.serialization.json.JsonObject

/**
 * Whom the app trusts for its own server. The state layer decides through this, not through
 * core-security's TrustManager and pin store, so it stays above the TLS implementation.
 */
public interface TrustRepository {
    /** The certificate waiting for yes or no; the activity shows it as a dialog. */
    public val question: StateFlow<CertificateUnresolved?>

    public fun userCaAllowed(): Boolean
    public fun setUserCa(on: Boolean)

    /** Yes to the open question; except for a code deviation only with a matching [input]. */
    public fun confirm(input: String?): Boolean

    /** Yes by a scanned certificate or sign-in code; anything but a full match trusts nothing. */
    public fun confirmByCode(payload: String?): CodeCheck

    public fun discard()
}

/** Whether WebAuthn options name the configured server as relying party (see core-security PasskeyOrigin). */
public interface PasskeyOrigin {
    public fun check(options: JsonObject, serverUrl: String): RpIdFinding

    /** The host of [serverUrl], for the message. */
    public fun host(serverUrl: String): String
}

/**
 * The pin rules the sign-in asks before a scanned code may make the app trust a server. Behind an
 * interface so that the areas stay above core-security's TrustManager, as the state layer does with
 * [TrustRepository]; a second copy of the rules in the area could drift from what the handshake checks.
 */
public interface LoginTrust {
    /** The same question [TrustRepository.question] shows; the sign-in waits for its answer. */
    public val question: StateFlow<CertificateUnresolved?>

    /** The key a pin for [serverUrl] is remembered under (host and port), or null for anything but https. */
    public fun pinKey(serverUrl: String): String?

    /**
     * May [fingerprint] from a code anyone can print become the pin, given the [confirmed] one for the host?
     * A system root and the confirmed pin may; any other only once typed off a second source.
     */
    public fun foreignPinCounts(fingerprint: String, confirmed: String?): Boolean

    /** Yes to the open question by a scanned code's server key [leaf]; the pins go into [held], not the store. */
    public fun confirmByLeaf(held: HeldPinStore, leaf: String): CodeCheck
}

/** Pins held for one pairing only: a planted code must not outlive a failed or refused pairing. */
public interface HeldPinStore {
    public fun pin(key: String): String?
    public fun rememberPin(key: String, fingerprint: String)
}
