package ch.brickinventoryapp.data.client

import ch.brickinventoryapp.core.data.BuildConfig
import ch.brickinventoryapp.data.device.NetworkTrust
import ch.brickinventoryapp.data.device.TokenMirror
import ch.brickinventoryapp.data.token.TokenStore
import ch.brickinventoryapp.data.util.networkRecording
import ch.brickinventoryapp.dataapi.message.MessageChannel
import ch.brickinventoryapp.dataapi.session.ExpiryReason
import ch.brickinventoryapp.dataapi.session.PasswordRequired
import ch.brickinventoryapp.dataapi.session.RightsSignal
import ch.brickinventoryapp.dataapi.session.SecondFactorRequired
import ch.brickinventoryapp.dataapi.session.SessionExpiredSignal
import ch.brickinventoryapp.model.domain.ErrorCode
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.network.di.AccessState
import ch.brickinventoryapp.network.di.RotationReason
import ch.brickinventoryapp.network.di.ServerGuard
import ch.brickinventoryapp.network.util.NetworkPolicy
import ch.brickinventoryapp.network.util.RenewableTlsFactory
import ch.brickinventoryapp.network.util.VersionsHint
import ch.brickinventoryapp.resources.LocalizedLanguage
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.security.CertificateQuestion
import ch.brickinventoryapp.security.ChoiceTrust
import ch.brickinventoryapp.security.PinTrust
import ch.brickinventoryapp.security.RequestKeyStore
import ch.brickinventoryapp.security.SystemRoots
import ch.brickinventoryapp.security.pinKey
import ch.brickinventoryapp.security.spkiFingerprint
import ch.brickinventoryapp.security.trustJob
import okhttp3.ConnectionSpec
import okhttp3.OkHttpClient
import java.io.IOException
import java.util.concurrent.TimeUnit
import javax.inject.Inject

/**
 * The device's access situation. The values come from the in-memory mirror of the
 * TokenStore; only at cold start is the disk waited for, without
 * runBlocking (TokenStore.waitOnStart).
 */
private class DevicesAccess(private val prefs: TokenMirror) : AccessState {
    // Always wait, not only without a mirror value: only afterwards is the old
    // state of the user CAs reset too. After the cold start it returns immediately.
    private fun ready() = prefs.waitOnStart()

    // A QR pairing already talks to the new server; the token stays bound to its
    // origin and does not go there (ServerGuard.setHeaders).
    override fun serverUrl(): String {
        ready()
        return prefs.pairingTargetState.value ?: prefs.serverUrlState.value.orEmpty()
    }

    // Locked the mirror holds a placeholder: the request fails like a network error and is
    // retried later, instead of going out without a token and reading as „signed out“.
    override fun token(): String {
        ready()
        val token = prefs.authTokenState.value.orEmpty()
        if (token == TokenStore.TOKEN_WIPED) {
            prefs.restoreAfterLock()
            throw IOException("Device locked")
        }
        return token
    }
    override fun tokenOrigin(): String? {
        ready()
        return prefs.tokenOriginState.value
    }
    override fun generation(): Long {
        ready()
        return prefs.tokenGeneration()
    }
}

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

/**
 * System CAs per network_security_config (without user CAs), plus the
 * AndroidCAStore including user CAs for the explicit setting — only for the
 * own server; above that its pinning (security/PinTrust.kt).
 */
private var trustShared: PinTrust? = null
private var sharedTls: RenewableTlsFactory? = null

/** One SSLContext for all server clients; new as soon as the user CAs switch. */
@Synchronized
private fun serverTls(prefs: NetworkTrust, tm: PinTrust): RenewableTlsFactory {
    sharedTls?.let { return it }
    val factory = RenewableTlsFactory {
        javax.net.ssl.SSLContext.getInstance("TLS").apply { init(null, arrayOf(tm), null) }.socketFactory
    }
    prefs.onUserCaSwitch { factory.renew() }
    return factory.also { sharedTls = it }
}

@Synchronized
private fun trustServer(prefs: NetworkStores, question: CertificateQuestion): PinTrust {
    trustShared?.let { return it }
    val system = trust(null)
    return PinTrust(
        userCaTrust = ChoiceTrust(
            system = system,
            withUser = lazy { trust(java.security.KeyStore.getInstance("AndroidCAStore").apply { load(null) }) },
            userAllowed = { prefs.trust.userCaAllowed() },
        ),
        pins = prefs.trust,
        ownServer = { pinKey(prefs.token.pairingTargetState.value ?: prefs.token.serverUrlState.value.orEmpty()) },
        question = question,
        foreignHosts = system,
    ).also { trustShared = it }
}

/**
 * Only AEAD suites with forward secrecy: MODERN_TLS would still allow CBC and static RSA
 * on TLS 1.2. Plaintext only in the debug build, where the guard lets http to the
 * development hosts through (NetworkPolicy.connectionAllowed).
 */
public fun serverConnectionSpecs(development: Boolean = NetworkPolicy.development): List<ConnectionSpec> =
    listOf(ConnectionSpec.RESTRICTED_TLS) + if (development) listOf(ConnectionSpec.CLEARTEXT) else emptyList()

/** Token, trust and the request key together: the server clients need these, nothing else from the stores. */
internal class NetworkStores @Inject constructor(
    val token: TokenMirror,
    val trust: NetworkTrust,
    val requestKey: RequestKeyStore,
)

/** API, image and SSE client: the same guard (ServerGuard.kt), own timeouts. */
@Suppress("LongParameterList") // One building block for three clients; the parts differ per client.
internal fun buildInterceptorClient(
    prefs: NetworkStores,
    isApiClient: Boolean,
    sessionExpired: SessionExpiredSignal,
    ctx: android.content.Context,
    appLanguage: LocalizedLanguage,
    /** Where a version hint goes; only the API client reports. */
    messages: MessageChannel? = null,
    /** Waits for the decision about an unknown certificate. */
    question: CertificateQuestion,
    /** Swaps the token when the server requires it; only for clients with a token. */
    rotation: RotationReason? = null,
    /** Only the API client: the admin calls arrive there. */
    rights: RightsSignal? = null,
    /** Only the API client: with a start password the server rejects every fetch. */
    required: PasswordRequired? = null,
    /** Only the API client: the server rejects admin rights without a second factor. */
    factorRequired: SecondFactorRequired? = null,
): OkHttpClient {
    val versionsMessage: ((VersionsHint) -> Unit)? = messages?.let { channel ->
        {
                hint: VersionsHint ->
            channel.show(
                Message.Resource(
                    if (hint == VersionsHint.APP_TOO_OLD) {
                        R.string.api_app_too_old
                    } else {
                        R.string.api_server_too_old
                    }
                )
            )
        }
    }
    return SharedBase.of(prefs, question).newBuilder()
        .addInterceptor(
            ServerGuard(
                DevicesAccess(prefs.token), isApiClient, NetworkPolicy.development,
                sessionExpired = { sessionExpired.notifyExpired(expiryReason(it)) }, versionsMessage = versionsMessage,
                // The language from the resources: the server answers in the one the UI shows.
                ownHeaders = { original, target ->
                    if (original.header("Accept-Language") == null) {
                        target.header(
                            "Accept-Language",
                            appLanguage.localizedContext(ctx)
                                .getString(R.string.lang_code)
                        )
                    }
                }, rotation = rotation, rightsRevoked = { rights?.report() },
                passwordSwitchNeeded = { required?.report() }, secondFactorRequired = { factorRequired?.report() },
                signer = prefs.requestKey,
            )
        )
        .build()
}

/**
 * The one client the server clients derive from with newBuilder(): one connection pool, one dispatcher and its
 * threads, one TLS context for API, rotation, SSE and images instead of one each. It follows a server or CA
 * switch once here; a client with its own dispatcher (images, sign-outs) registers that one itself.
 */
private object SharedBase {
    private var client: OkHttpClient? = null

    @Synchronized
    fun of(prefs: NetworkStores, question: CertificateQuestion): OkHttpClient {
        client?.let { return it }
        val built = OkHttpClient.Builder()
            .apply {
                // Outermost on every derived client: image requests too, or their absence in logcat would look
                // like a finding instead of a gap in observation.
                if (BuildConfig.DEBUG) addInterceptor(networkRecording())
            }
            // No redirect past the guard: it only sees what it sends itself, and
            // follows only within the same origin (ServerGuard's send).
            .followRedirects(false)
            .followSslRedirects(false)
            .apply {
                val tm = trustServer(prefs, question)
                sslSocketFactory(serverTls(prefs.trust, tm), tm)
            }
            .connectionSpecs(serverConnectionSpecs())
            .connectTimeout(15, TimeUnit.SECONDS)
            // An inter-byte timeout; PDF generation runs via job polling.
            .readTimeout(60, TimeUnit.SECONDS)
            .build()
        followsTheServer(prefs, built)
        return built.also { client = it }
    }
}

/**
 * The same TLS path as the server clients (pins, user CAs only for the own
 * server), but without the app's guard: the canceller inserts it itself with the job's
 * token.
 */
internal fun buildRedemptionBase(
    prefs: NetworkStores,
    question: CertificateQuestion,
): OkHttpClient = SharedBase.of(prefs, question).newBuilder()
    // Its own dispatcher: a server switch cancels the shared one, and this client sends the old server's sign-out.
    .dispatcher(okhttp3.Dispatcher())
    .readTimeout(30, TimeUnit.SECONDS)
    .build()

/**
 * Trust per invalidation job (data/redemption/Redemption.kt): the pin from the job,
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

/**
 * When switching to a different server, cancel running calls; after
 * switching the user CAs, do not keep using a connection with the old trust.
 * For every client with its own dispatcher or pool (the image client has one).
 */
internal fun followsTheServer(prefs: NetworkStores, client: OkHttpClient) {
    prefs.token.onServerSwitch { client.dispatcher.cancelAll() }
    prefs.trust.onUserCaSwitch { dropConnections(client.connectionPool) }
}

/** A refused request proof: only a new sign-in binds this device's key, the person should hear that. */
internal fun expiryReason(code: ErrorCode?): ExpiryReason = when (code) {
    ErrorCode.REQUEST_PROOF_REQUIRED, ErrorCode.REQUEST_PROOF_INVALID -> ExpiryReason.DEVICE_UNBOUND
    else -> ExpiryReason.TOKEN
}
