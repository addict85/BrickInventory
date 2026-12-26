package ch.brickinventoryapp.dataremote.client

import ch.brickinventoryapp.dataremote.device.NetworkTrust
import ch.brickinventoryapp.network.util.RenewableTlsFactory
import ch.brickinventoryapp.security.CertificateQuestion
import ch.brickinventoryapp.security.ChoiceTrust
import ch.brickinventoryapp.security.PinTrust
import ch.brickinventoryapp.security.ServerConfirmation
import ch.brickinventoryapp.security.SystemRoots
import ch.brickinventoryapp.security.pinKey
import ch.brickinventoryapp.security.spkiFingerprint
import ch.brickinventoryapp.security.trustJob

private fun trust(ks: java.security.KeyStore?): javax.net.ssl.X509ExtendedTrustManager {
    val tmf = javax.net.ssl.TrustManagerFactory.getInstance(javax.net.ssl.TrustManagerFactory.getDefaultAlgorithm())
    tmf.init(ks)
    return tmf.trustManagers.filterIsInstance<javax.net.ssl.X509ExtendedTrustManager>().first()
}

/** The same system roots as in pinning (without user CAs), read only on first need. */
internal fun systemRoots(): SystemRoots {
    val fingerprints by lazy { trust(null).acceptedIssuers.map { spkiFingerprint(it) }.toSet() }
    return SystemRoots { it in fingerprints }
}

/** One SSLContext for all server clients; new as soon as the user CAs switch. */
internal fun serverTls(prefs: NetworkTrust, tm: PinTrust): RenewableTlsFactory {
    val factory = RenewableTlsFactory {
        javax.net.ssl.SSLContext.getInstance("TLS").apply { init(null, arrayOf(tm), null) }.socketFactory
    }
    prefs.onUserCaSwitch { factory.renew() }
    return factory
}

/**
 * System CAs per network_security_config (without user CAs), plus the
 * AndroidCAStore including user CAs for the explicit setting — only for the
 * own server; above that its pinning (security/PinTrust.kt).
 */
internal fun trustServer(prefs: NetworkStores, question: CertificateQuestion, confirmation: ServerConfirmation): PinTrust {
    val system = trust(null)
    return PinTrust(
        userCaTrust = ChoiceTrust(
            system = system,
            withUser = lazy { trust(java.security.KeyStore.getInstance("AndroidCAStore").apply { load(null) }) },
            userAllowed = { prefs.trust.userCaAllowed() },
        ),
        pins = prefs.trust,
        ownServer = { ownServerKey(prefs) },
        question = question,
        foreignHosts = system,
        confirmation = confirmation,
    )
}

internal fun ownServerKey(prefs: NetworkStores): String? =
    pinKey(prefs.token.pairingTargetState.value ?: prefs.token.serverUrlState.value.orEmpty())

/**
 * Trust per invalidation job (dataremote/redemption/Redemption.kt): the pin from the job,
 * otherwise the remembered one — pins stay at sign-out. User CAs as for the
 * own server only by explicit setting.
 */
internal fun jobTrustFactory(prefs: NetworkTrust): (String, String?) -> javax.net.ssl.X509ExtendedTrustManager {
    val system = trust(null)
    val userCaTrust = ChoiceTrust(
        system = system,
        withUser = lazy { trust(java.security.KeyStore.getInstance("AndroidCAStore").apply { load(null) }) },
        userAllowed = { prefs.userCaAllowed() },
    )
    return { key, pin -> trustJob(userCaTrust, system, key, pin ?: prefs.pin(key)) }
}
