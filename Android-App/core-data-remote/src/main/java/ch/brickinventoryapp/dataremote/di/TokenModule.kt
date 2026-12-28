package ch.brickinventoryapp.dataremote.di

import ch.brickinventoryapp.dataapi.device.AppearanceStore
import ch.brickinventoryapp.dataapi.device.ChartPeriodStore
import ch.brickinventoryapp.dataapi.device.DevicesSettings
import ch.brickinventoryapp.dataapi.device.LoginTrust
import ch.brickinventoryapp.dataapi.device.PasskeyOrigin
import ch.brickinventoryapp.dataapi.device.TrustRepository
import ch.brickinventoryapp.dataapi.device.WidgetStatusStore
import ch.brickinventoryapp.dataapi.session.Credentials
import ch.brickinventoryapp.dataapi.session.LoginState
import ch.brickinventoryapp.dataapi.session.RequestBinding
import ch.brickinventoryapp.dataapi.session.ServerLogout
import ch.brickinventoryapp.dataremote.account.AccountDataDeleter
import ch.brickinventoryapp.dataremote.account.AccountDataDeletion
import ch.brickinventoryapp.dataremote.account.BindingReset
import ch.brickinventoryapp.dataremote.account.BindingSchedule
import ch.brickinventoryapp.dataremote.account.RequestBindingImpl
import ch.brickinventoryapp.dataremote.account.SignInBinding
import ch.brickinventoryapp.dataremote.account.StepBindingImpl
import ch.brickinventoryapp.dataremote.account.WorkManagerBinding
import ch.brickinventoryapp.dataremote.client.CurrentSession
import ch.brickinventoryapp.dataremote.device.AlertPrefs
import ch.brickinventoryapp.dataremote.device.AlertStore
import ch.brickinventoryapp.dataremote.device.AppearancePrefs
import ch.brickinventoryapp.dataremote.device.DeviceTrust
import ch.brickinventoryapp.dataremote.device.FailedRedemptionLog
import ch.brickinventoryapp.dataremote.device.LanguagePrefs
import ch.brickinventoryapp.dataremote.device.LanguageStore
import ch.brickinventoryapp.dataremote.device.NetworkTrust
import ch.brickinventoryapp.dataremote.device.PrewarmPrefs
import ch.brickinventoryapp.dataremote.device.RedemptionLog
import ch.brickinventoryapp.dataremote.device.SecurityLoginTrust
import ch.brickinventoryapp.dataremote.device.SecurityPasskeyOrigin
import ch.brickinventoryapp.dataremote.device.ServerTrustRepository
import ch.brickinventoryapp.dataremote.device.SessionEnd
import ch.brickinventoryapp.dataremote.device.TokenAdoption
import ch.brickinventoryapp.dataremote.device.TokenMirror
import ch.brickinventoryapp.dataremote.device.WidgetPrefs
import ch.brickinventoryapp.dataremote.redemption.LogoutState
import ch.brickinventoryapp.dataremote.redemption.PendingRedemptions
import ch.brickinventoryapp.dataremote.redemption.RedemptionPlanner
import ch.brickinventoryapp.dataremote.redemption.RedemptionSource
import ch.brickinventoryapp.dataremote.redemption.WorkManagerRedemption
import ch.brickinventoryapp.dataremote.token.CacheOwner
import ch.brickinventoryapp.dataremote.token.ServerTokenRotator
import ch.brickinventoryapp.dataremote.token.TokenParts
import ch.brickinventoryapp.dataremote.token.TokenRotator
import ch.brickinventoryapp.dataremote.token.TokenStore
import ch.brickinventoryapp.dataremote.token.TokenSwap
import ch.brickinventoryapp.model.coroutines.ApplicationScope
import ch.brickinventoryapp.model.step.StepBinding
import ch.brickinventoryapp.model.trust.SessionBound
import ch.brickinventoryapp.model.util.DeviceLock
import ch.brickinventoryapp.network.di.RotationReason
import ch.brickinventoryapp.security.TrustStore
import dagger.Binds
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import kotlinx.coroutines.CoroutineScope
import javax.inject.Singleton

/** Token, swap and sign-out jobs: the parts the clients and the session share, built once from TokenParts. */
@Module
@InstallIn(SingletonComponent::class)
internal object TokenModule {
    /** Whom the local store belongs to: the account areas read the token mirrors themselves. */
    @Provides
    fun provideCacheOwner(p: TokenParts): CacheOwner = p.areas

    /** The sign-out job comes from the stored ciphertext, not through TokenStore. */
    @Provides
    fun provideRedemptionSource(p: TokenParts): RedemptionSource = p.redemptions

    /** Sign-out writes under the same lock as sign-in and swap: the writer's job. */
    @Provides
    fun provideSessionEnd(p: TokenParts): SessionEnd = p.writer

    @Provides
    fun provideCurrentSession(p: TokenMirror): CurrentSession = CurrentSession {
        p.waitOnStart()
        SessionBound(p.tokenGeneration())
    }

    /**
     * The token swap. The clients need it, and it needs only [TokenRotator], which runs on its own client
     * without a rotation reason (RemoteNetworkModule): no cycle, so no Provider.
     */
    @Provides
    @Singleton
    fun provideTokenSwap(
        p: TokenStore,
        rotator: TokenRotator,
        @ApplicationScope scope: CoroutineScope,
        lock: DeviceLock,
    ): TokenSwap = TokenSwap(
        state = { p.tokenStatus() },
        replace = { before, newValue, origin -> p.replaceSwappedToken(before, newValue, origin) },
        rotate = rotator::rotate,
        background = scope,
        ready = { !lock.locked() },
    )
}

/** Where the transport answers for an interface of core-data-api or core-model: a binding, no code. */
@Module
@InstallIn(SingletonComponent::class)
internal abstract class RemoteBindings {
    @Binds abstract fun tokenRotator(r: ServerTokenRotator): TokenRotator

    /** The clients core-data builds (stream) rotate through the same swap as the API client. */
    @Binds abstract fun rotationReason(s: TokenSwap): RotationReason

    @Binds abstract fun redemption(p: WorkManagerRedemption): RedemptionPlanner

    @Binds abstract fun pendingRedemptions(p: WorkManagerRedemption): PendingRedemptions

    @Binds abstract fun device(p: PrewarmPrefs): DevicesSettings

    @Binds abstract fun appearance(p: AppearancePrefs): AppearanceStore

    @Binds abstract fun chartPeriod(p: AppearancePrefs): ChartPeriodStore

    @Binds abstract fun widgetStatusStore(p: WidgetPrefs): WidgetStatusStore

    @Binds abstract fun trustStore(p: DeviceTrust): TrustStore

    @Binds abstract fun networkTrust(p: DeviceTrust): NetworkTrust

    @Binds abstract fun alertStore(p: AlertPrefs): AlertStore

    @Binds abstract fun redemptionLog(p: FailedRedemptionLog): RedemptionLog

    @Binds abstract fun languageStore(p: LanguagePrefs): LanguageStore

    @Binds abstract fun access(p: TokenStore): Credentials

    @Binds abstract fun loginState(p: TokenStore): LoginState

    @Binds abstract fun tokenMirror(p: TokenStore): TokenMirror

    @Binds abstract fun tokenAdoption(p: TokenStore): TokenAdoption

    @Binds abstract fun serverLogout(v: LogoutState): ServerLogout

    @Binds abstract fun accountData(l: AccountDataDeletion): AccountDataDeleter

    @Binds abstract fun stepBinding(s: StepBindingImpl): StepBinding

    @Binds abstract fun requestBinding(r: RequestBindingImpl): RequestBinding

    @Binds abstract fun bindingReset(r: RequestBindingImpl): BindingReset

    @Binds abstract fun signInBinding(r: RequestBindingImpl): SignInBinding

    @Binds abstract fun bindingSchedule(w: WorkManagerBinding): BindingSchedule

    @Binds abstract fun trust(t: ServerTrustRepository): TrustRepository

    @Binds abstract fun passkeyOrigin(o: SecurityPasskeyOrigin): PasskeyOrigin

    @Binds abstract fun loginTrust(t: SecurityLoginTrust): LoginTrust
}
