package ch.brickinventoryapp.dataremote.client

import ch.brickinventoryapp.core.data.remote.BuildConfig
import ch.brickinventoryapp.dataapi.message.MessageChannel
import ch.brickinventoryapp.dataapi.session.PasswordRequired
import ch.brickinventoryapp.dataapi.session.RightsSignal
import ch.brickinventoryapp.dataapi.session.SecondFactorRequired
import ch.brickinventoryapp.dataapi.session.SessionExpiredSignal
import ch.brickinventoryapp.dataremote.device.NetworkTrust
import ch.brickinventoryapp.dataremote.device.TokenMirror
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.network.di.RotationReason
import ch.brickinventoryapp.network.di.ServerGuard
import ch.brickinventoryapp.network.util.NetworkPolicy
import ch.brickinventoryapp.network.util.ProofOrigin
import ch.brickinventoryapp.network.util.VersionsHint
import ch.brickinventoryapp.resources.LocalizedLanguage
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.security.CertificateQuestion
import ch.brickinventoryapp.security.NextLeafAnnouncement
import ch.brickinventoryapp.security.RequestKeyStore
import ch.brickinventoryapp.security.ServerAnswer
import ch.brickinventoryapp.security.ServerConfirmation
import okhttp3.ConnectionSpec
import okhttp3.OkHttpClient
import java.util.concurrent.TimeUnit
import javax.inject.Inject

/**
 * Only AEAD suites with forward secrecy: MODERN_TLS would still allow CBC and static RSA
 * on TLS 1.2. Plaintext only in the debug build, where the guard lets http to the
 * development hosts through (NetworkPolicy.connectionAllowed).
 */
public fun serverConnectionSpecs(development: Boolean = NetworkPolicy.development): List<ConnectionSpec> =
    listOf(ConnectionSpec.RESTRICTED_TLS) + if (development) listOf(ConnectionSpec.CLEARTEXT) else emptyList()

/** Token, trust, the request key and the origin it signs together: the server clients need these, nothing else from the stores. */
public class NetworkStores @Inject constructor(
    public val token: TokenMirror,
    public val trust: NetworkTrust,
    public val requestKey: RequestKeyStore,
    public val proofOrigin: ProofOrigin,
)

/** API, image and SSE client: the same guard (ServerGuard.kt), own timeouts. */
@Suppress("LongParameterList") // One building block for three clients; the parts differ per client.
public fun buildInterceptorClient(
    /** The singleton from [buildBaseClient]; every server client shares its pool, dispatcher and TLS context. */
    base: OkHttpClient,
    prefs: NetworkStores,
    isApiClient: Boolean,
    sessionExpired: SessionExpiredSignal,
    ctx: android.content.Context,
    appLanguage: LocalizedLanguage,
    /** Where a version hint goes; only the API client reports. */
    messages: MessageChannel? = null,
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
    return base.newBuilder()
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
                signer = prefs.requestKey, proofOrigin = prefs.proofOrigin,
            )
        )
        .build()
}

/**
 * The one client the server clients derive from with newBuilder(): one connection pool, one dispatcher and its
 * threads, one TLS context for API, rotation, SSE and images instead of one each. NetworkModule holds it as a
 * singleton, so the stores it reads are the injected ones. It follows a server or CA switch once here; a client
 * with its own dispatcher (images, sign-outs) registers that one itself.
 */
public fun buildBaseClient(
    prefs: NetworkStores,
    question: CertificateQuestion,
    /** Asked before the user; by default nobody, and every open question goes to the dialog. */
    confirmation: ServerConfirmation = ServerConfirmation { _, _ -> ServerAnswer.Unproven },
): OkHttpClient {
    val tm = trustServer(prefs, question, confirmation)
    return OkHttpClient.Builder()
        .apply {
            // Outermost on every derived client: image requests too, or their absence in logcat would look
            // like a finding instead of a gap in observation.
            if (BuildConfig.DEBUG) addInterceptor(networkRecording())
        }
        // No redirect past the guard: it only sees what it sends itself, and
        // follows only within the same origin (ServerGuard's send).
        .followRedirects(false)
        .followSslRedirects(false)
        // A network interceptor: only it sees the handshake the announcement came over.
        .addNetworkInterceptor(NextLeafAnnouncement(prefs.trust) { ownServerKey(prefs) })
        .sslSocketFactory(serverTls(prefs.trust, tm), tm)
        .connectionSpecs(serverConnectionSpecs())
        .connectTimeout(15, TimeUnit.SECONDS)
        // An inter-byte timeout; PDF generation runs via job polling.
        .readTimeout(60, TimeUnit.SECONDS)
        .build()
        .also { followsTheServer(prefs, it) }
}

/**
 * The same TLS path as the server clients (pins, user CAs only for the own
 * server), but without the app's guard: the canceller inserts it itself with the job's
 * token.
 */
public fun buildRedemptionBase(base: OkHttpClient): OkHttpClient = base.newBuilder()
    // Its own dispatcher: a server switch cancels the shared one, and this client sends the old server's sign-out.
    .dispatcher(okhttp3.Dispatcher())
    .readTimeout(30, TimeUnit.SECONDS)
    .build()

/**
 * When switching to a different server, cancel running calls; after
 * switching the user CAs, do not keep using a connection with the old trust.
 * For every client with its own dispatcher or pool (the image client has one).
 */
public fun followsTheServer(prefs: NetworkStores, client: OkHttpClient) {
    prefs.token.onServerSwitch { client.dispatcher.cancelAll() }
    prefs.trust.onUserCaSwitch { dropConnections(client.connectionPool) }
}
