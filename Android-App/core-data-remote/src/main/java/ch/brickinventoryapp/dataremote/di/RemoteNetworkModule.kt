package ch.brickinventoryapp.dataremote.di

import ch.brickinventoryapp.dataapi.device.ConnectionDrop
import ch.brickinventoryapp.dataapi.message.MessageChannel
import ch.brickinventoryapp.dataapi.session.PasswordRequired
import ch.brickinventoryapp.dataapi.session.RightsSignal
import ch.brickinventoryapp.dataapi.session.SecondFactorRequired
import ch.brickinventoryapp.dataapi.session.SessionExpiredSignal
import ch.brickinventoryapp.dataremote.api.RotationApi
import ch.brickinventoryapp.dataremote.client.NetworkStores
import ch.brickinventoryapp.dataremote.client.ServerProofClient
import ch.brickinventoryapp.dataremote.client.TimedCalls
import ch.brickinventoryapp.dataremote.client.buildBaseClient
import ch.brickinventoryapp.dataremote.client.buildInterceptorClient
import ch.brickinventoryapp.dataremote.client.buildRedemptionBase
import ch.brickinventoryapp.dataremote.client.dropConnections
import ch.brickinventoryapp.dataremote.client.jobTrustFactory
import ch.brickinventoryapp.dataremote.client.systemRoots
import ch.brickinventoryapp.dataremote.redemption.Redeemer
import ch.brickinventoryapp.dataremote.token.TokenSwap
import ch.brickinventoryapp.network.di.PLACEHOLDER_BASE
import ch.brickinventoryapp.network.util.NetworkPolicy
import ch.brickinventoryapp.network.util.ProofOrigin
import ch.brickinventoryapp.resources.LocalizedLanguage
import ch.brickinventoryapp.security.CertificateQuestion
import ch.brickinventoryapp.security.SystemRoots
import com.jakewharton.retrofit2.converter.kotlinx.serialization.asConverterFactory
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import kotlinx.serialization.json.Json
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import retrofit2.Retrofit
import javax.inject.Singleton

/** The own server's clients and Retrofit: base, API and swap client, sign-out jobs, trust after a change. */
@Module
@InstallIn(SingletonComponent::class)
internal object RemoteNetworkModule {

    /** One for the clients that sign and the repository that hears the server name it. */
    @Provides
    @Singleton
    fun provideProofOrigin(): ProofOrigin = ProofOrigin()

    /** The shared base: built once from the injected stores, never cached outside the graph. */
    @Provides
    @Singleton
    @BaseClient
    fun provideBaseOkHttpClient(prefs: NetworkStores, question: CertificateQuestion, json: Json): OkHttpClient =
        buildBaseClient(prefs, question, ServerProofClient(prefs.token, json))

    @Provides
    @Singleton
    @ApiClient
    fun provideApiOkHttpClient(
        @dagger.hilt.android.qualifiers.ApplicationContext context: android.content.Context,
        @BaseClient base: OkHttpClient,
        prefs: NetworkStores,
        appLanguage: LocalizedLanguage,
        sessionExpired: SessionExpiredSignal,
        messages: MessageChannel,
        swapping: TokenSwap,
        rights: RightsSignal,
        required: PasswordRequired,
        factorRequired: SecondFactorRequired,
    ): OkHttpClient =
        buildInterceptorClient(
            base, prefs, isApiClient = true, sessionExpired = sessionExpired, ctx = context, appLanguage = appLanguage,
            messages = messages, rotation = swapping, rights = rights, required = required,
            factorRequired = factorRequired
        )

    /**
     * The same guard, trust and headers as the API client, but no rotation reason: the swap is what that reason
     * calls, so the swap's own client must not depend on it. The guard never rotates on this path anyway.
     */
    @Provides
    @Singleton
    @RotationClient
    fun provideRotationOkHttpClient(
        @dagger.hilt.android.qualifiers.ApplicationContext context: android.content.Context,
        @BaseClient base: OkHttpClient,
        prefs: NetworkStores,
        appLanguage: LocalizedLanguage,
        sessionExpired: SessionExpiredSignal,
        rights: RightsSignal,
        required: PasswordRequired,
        factorRequired: SecondFactorRequired,
    ): OkHttpClient =
        buildInterceptorClient(
            base, prefs, isApiClient = true, sessionExpired = sessionExpired, ctx = context, appLanguage = appLanguage,
            rights = rights, required = required, factorRequired = factorRequired
        )

    @Provides
    @Singleton
    fun provideRotationApi(json: Json, @RotationClient client: OkHttpClient): RotationApi =
        Retrofit.Builder()
            .baseUrl(PLACEHOLDER_BASE)
            .callFactory(TimedCalls(client))
            .addConverterFactory(json.asConverterFactory("application/json".toMediaType()))
            .build()
            .create(RotationApi::class.java)

    /** For sign-outs that only reach the server later (dataremote/redemption/Redemption.kt). */
    @Provides
    @Singleton
    fun provideRedeemer(
        @BaseClient base: OkHttpClient,
        prefs: NetworkStores,
    ): Redeemer =
        Redeemer(
            buildRedemptionBase(base),
            NetworkPolicy.development,
            trustFor = jobTrustFactory(prefs.trust)
        )

    /** For the QR sign-in: an `fp` on a system root applies without typing. */
    @Provides
    @Singleton
    fun provideSystemRoots(): SystemRoots = systemRoots()

    /** After a change of trust: open connections carried the old one. */
    @Provides
    fun provideConnectionDrop(@ApiClient client: OkHttpClient, @RotationClient rotation: OkHttpClient): ConnectionDrop =
        ConnectionDrop { dropConnections(client.connectionPool, rotation.connectionPool) }

    @Provides
    @Singleton
    fun provideRetrofit(json: Json, @ApiClient client: OkHttpClient): Retrofit =
        Retrofit.Builder()
            .baseUrl("http://localhost:3000/")
            .callFactory(TimedCalls(client))
            .addConverterFactory(json.asConverterFactory("application/json".toMediaType()))
            .build()
}
