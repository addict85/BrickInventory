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
interface TrustRepository {
    /** The certificate waiting for yes or no; the activity shows it as a dialog. */
    val question: StateFlow<CertificateUnresolved?>

    fun userCaAllowed(): Boolean
    fun setUserCa(on: Boolean)

    /** Yes to the open question; except for a code deviation only with a matching [input]. */
    fun confirm(input: String?): Boolean

    /** Yes by a scanned certificate or sign-in code; anything but a full match trusts nothing. */
    fun confirmByCode(payload: String?): CodeCheck

    fun discard()
}

/** Whether WebAuthn options name the configured server as relying party (see core-security PasskeyOrigin). */
interface PasskeyOrigin {
    fun check(options: JsonObject, serverUrl: String): RpIdFinding

    /** The host of [serverUrl], for the message. */
    fun host(serverUrl: String): String
}
