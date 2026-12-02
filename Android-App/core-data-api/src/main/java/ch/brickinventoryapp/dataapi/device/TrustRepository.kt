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
