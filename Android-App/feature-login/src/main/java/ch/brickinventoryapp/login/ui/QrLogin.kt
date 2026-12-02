package ch.brickinventoryapp.login.ui

import ch.brickinventoryapp.model.address.AddressError
import ch.brickinventoryapp.model.address.AddressRules
import ch.brickinventoryapp.security.isFingerprint

/**
 * The content of a sign-in QR code: `{"url": …, "token": "bim:…", "fp": …, "leaf": …}`. `fp` is optional —
 * SHA-256 of the SubjectPublicKeyInfo, Base64. If it is there, the app pins exactly this key and does not ask
 * on first contact. `leaf` is optional too, in the same form, for the server's own certificate: the first
 * contact must show exactly that key. Other fields are ignored, so a newer web app's code still reads.
 */
public data class QrLoginPayload(val url: String, val token: String, val fingerprint: String? = null, val leaf: String? = null)

/** http is rejected only by the dialog, with an explanation; these errors make the code invalid. */
private val QR_REJECTED = setOf(AddressError.UNREADABLE, AddressError.USER_INPUT,
    AddressError.EXTRA)

/**
 * Checked before trimming: a code has no reason for whitespace, but with a
 * line break an attacker could place a second, harmless-looking name in the dialog.
 */
internal fun qrAddressInvalid(url: String, addresses: AddressRules): Boolean =
    url.any { it.isWhitespace() || it.isISOControl() } ||
        addresses.addressError(url) in QR_REJECTED

/**
 * An unreadable `fp` makes the whole code invalid: silently continuing without
 * a pin would mean leaving out the check the server demands.
 */
internal fun parseQrPayload(raw: String, addresses: AddressRules): QrLoginPayload? = try {
    val obj = org.json.JSONObject(raw)
    val url = obj.optString("url", "")
    val token = obj.optString("token", "")
    val fp = obj.optString("fp", "").trim().ifEmpty { null }
    val leaf = obj.optString("leaf", "").trim().ifEmpty { null }
    when {
        url.isBlank() || !token.startsWith("bim:") -> null
        qrAddressInvalid(url, addresses) -> null
        listOfNotNull(fp, leaf).any { !isFingerprint(it) } -> null
        // A pin over http gives nothing: there is no certificate there.
        (fp != null || leaf != null) && !url.trim().lowercase().startsWith("https://") -> null
        else -> QrLoginPayload(url, token, fp, leaf)
    }
} catch (_: Exception) { null }

/**
 * Taken over only after an explicit yes to the shown destination: anyone can
 * hold up a code, and whoever just taps „Übernehmen“ has not read the name above it.
 */
internal fun qrAdoptable(locked: Boolean, targetConfirmed: Boolean, type: Boolean, input: String): Boolean =
    !locked && targetConfirmed && (!type || input.isNotBlank())

/**
 * The host of the previous server, if the code leads elsewhere: the yes signs out
 * there and sends everything else to the new server, so the dialog says so.
 */
internal fun qrSwitchesServer(previous: String, code: String, addresses: AddressRules): String? {
    if (previous.isBlank() || addresses.sameOrigin(previous, addresses.normalize(code))) return null
    return addresses.view(previous)?.host
}
