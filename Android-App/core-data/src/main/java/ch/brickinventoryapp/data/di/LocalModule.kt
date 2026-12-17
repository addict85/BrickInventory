package ch.brickinventoryapp.data.di

import android.content.Context
import ch.brickinventoryapp.data.cache.CacheOwner
import ch.brickinventoryapp.data.cache.PreviewMemory
import ch.brickinventoryapp.data.cache.PreviewPrewarmer
import ch.brickinventoryapp.data.cache.cleanOldResponseStore
import ch.brickinventoryapp.data.cache.openAccountStore
import ch.brickinventoryapp.data.device.AlarmPrefs
import ch.brickinventoryapp.data.device.AlarmStore
import ch.brickinventoryapp.data.device.AppearancePrefs
import ch.brickinventoryapp.data.device.DeviceTrust
import ch.brickinventoryapp.data.device.FailedRedemptionLog
import ch.brickinventoryapp.data.device.LanguagePrefs
import ch.brickinventoryapp.data.device.LanguageStore
import ch.brickinventoryapp.data.device.NetworkTrust
import ch.brickinventoryapp.data.device.PrewarmPrefs
import ch.brickinventoryapp.data.device.RedemptionLog
import ch.brickinventoryapp.data.device.TokenAdoption
import ch.brickinventoryapp.data.device.TokenMirror
import ch.brickinventoryapp.data.device.WidgetPrefs
import ch.brickinventoryapp.data.file.InstructionDownload
import ch.brickinventoryapp.data.local.EditingSender
import ch.brickinventoryapp.data.local.PendingRedemptions
import ch.brickinventoryapp.data.local.Reconcile
import ch.brickinventoryapp.data.local.ServerSender
import ch.brickinventoryapp.data.local.WorkManagerPlanner
import ch.brickinventoryapp.data.local.WorkManagerRedemption
import ch.brickinventoryapp.data.message.MessageQueue
import ch.brickinventoryapp.data.redemption.LogoutState
import ch.brickinventoryapp.data.redemption.RedemptionPlanner
import ch.brickinventoryapp.data.session.AccountDataStep
import ch.brickinventoryapp.data.session.AccountFilesStep
import ch.brickinventoryapp.data.session.AccountStore
import ch.brickinventoryapp.data.session.CleanupStep
import ch.brickinventoryapp.data.session.CrashReportsStep
import ch.brickinventoryapp.data.session.DevicesCleanup
import ch.brickinventoryapp.data.session.ExpiredState
import ch.brickinventoryapp.data.session.ImageCachesStep
import ch.brickinventoryapp.data.session.NotificationsStep
import ch.brickinventoryapp.data.session.PasswordRequiredState
import ch.brickinventoryapp.data.session.RequestKeyStep
import ch.brickinventoryapp.data.session.RightsState
import ch.brickinventoryapp.data.session.SecondFactorState
import ch.brickinventoryapp.data.session.SessionEndStep
import ch.brickinventoryapp.data.session.StoreKeyStep
import ch.brickinventoryapp.data.session.TokenKeyStep
import ch.brickinventoryapp.data.stream.CsvImportObserver
import ch.brickinventoryapp.data.stream.CsvImportSseClient
import ch.brickinventoryapp.data.stream.CsvImportStream
import ch.brickinventoryapp.data.token.TokenStore
import ch.brickinventoryapp.dataapi.collection.CsvImportRepository
import ch.brickinventoryapp.dataapi.device.AppearanceStore
import ch.brickinventoryapp.dataapi.device.ChartPeriodStore
import ch.brickinventoryapp.dataapi.device.DevicesSettings
import ch.brickinventoryapp.dataapi.device.PreviewStore
import ch.brickinventoryapp.dataapi.device.PreviewWarming
import ch.brickinventoryapp.dataapi.device.WidgetStatusStore
import ch.brickinventoryapp.dataapi.instructions.InstructionRepository
import ch.brickinventoryapp.dataapi.message.MessageChannel
import ch.brickinventoryapp.dataapi.session.Credentials
import ch.brickinventoryapp.dataapi.session.LoginState
import ch.brickinventoryapp.dataapi.session.PasswordRequired
import ch.brickinventoryapp.dataapi.session.RightsSignal
import ch.brickinventoryapp.dataapi.session.SecondFactorRequired
import ch.brickinventoryapp.dataapi.session.ServerLogout
import ch.brickinventoryapp.dataapi.session.SessionCleanup
import ch.brickinventoryapp.dataapi.session.SessionExpiredSignal
import ch.brickinventoryapp.dataapi.session.SessionStore
import ch.brickinventoryapp.dataapi.stock.Baseline
import ch.brickinventoryapp.model.coroutines.ApplicationScope
import ch.brickinventoryapp.model.coroutines.BrickDispatchers
import ch.brickinventoryapp.model.coroutines.Dispatcher
import ch.brickinventoryapp.offline.LocalInventory
import ch.brickinventoryapp.offline.OfflineStore
import ch.brickinventoryapp.offline.Outbox
import ch.brickinventoryapp.offline.OutboxPlanner
import ch.brickinventoryapp.security.TrustStore
import dagger.Binds
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.serialization.json.Json
import javax.inject.Singleton

/**
 * The local store: Room (core-offline) for lists and outbox, WorkManager for
 * sending. The logic (OfflineStore, sync) knows only the interfaces and is
 * thus checkable without Android.
 */
@Module
@InstallIn(SingletonComponent::class)
internal abstract class LocalModule {
    @Binds abstract fun planner(p: WorkManagerPlanner): OutboxPlanner

    @Binds abstract fun redemption(p: WorkManagerRedemption): RedemptionPlanner

    @Binds abstract fun pendingRedemptions(p: WorkManagerRedemption): PendingRedemptions

    @Binds abstract fun sender(s: ServerSender): EditingSender

    @Binds abstract fun baseline(a: Reconcile): Baseline

    @Binds abstract fun device(p: PrewarmPrefs): DevicesSettings

    @Binds abstract fun sessionStore(p: AccountStore): SessionStore

    @Binds abstract fun appearance(p: AppearancePrefs): AppearanceStore

    @Binds abstract fun chartPeriod(p: AppearancePrefs): ChartPeriodStore

    @Binds abstract fun widgetStatusStore(p: WidgetPrefs): WidgetStatusStore

    @Binds abstract fun trustStore(p: DeviceTrust): TrustStore

    @Binds abstract fun networkTrust(p: DeviceTrust): NetworkTrust

    @Binds abstract fun alarmStore(p: AlarmPrefs): AlarmStore

    @Binds abstract fun redemptionLog(p: FailedRedemptionLog): RedemptionLog

    @Binds abstract fun languageStore(p: LanguagePrefs): LanguageStore

    @Binds abstract fun access(p: TokenStore): Credentials

    @Binds abstract fun loginState(p: TokenStore): LoginState

    @Binds abstract fun tokenMirror(p: TokenStore): TokenMirror

    @Binds abstract fun tokenAdoption(p: TokenStore): TokenAdoption

    @Binds abstract fun instructions(d: InstructionDownload): InstructionRepository

    @Binds abstract fun csvStream(c: CsvImportSseClient): CsvImportStream

    @Binds abstract fun csvImport(b: CsvImportObserver): CsvImportRepository

    @Binds abstract fun cleanup(b: DevicesCleanup): SessionCleanup

    // The sign-out cleanup's steps; DevicesCleanup orders them and refuses a missing one.
    @Binds @IntoSet
    abstract fun cleanupSessionEnd(s: SessionEndStep): CleanupStep

    @Binds @IntoSet
    abstract fun cleanupAccountData(s: AccountDataStep): CleanupStep

    @Binds @IntoSet
    abstract fun cleanupAccountFiles(s: AccountFilesStep): CleanupStep

    @Binds @IntoSet
    abstract fun cleanupImageCaches(s: ImageCachesStep): CleanupStep

    @Binds @IntoSet
    abstract fun cleanupCrashReports(s: CrashReportsStep): CleanupStep

    @Binds @IntoSet
    abstract fun cleanupNotifications(s: NotificationsStep): CleanupStep

    @Binds @IntoSet
    abstract fun cleanupStoreKey(s: StoreKeyStep): CleanupStep

    @Binds @IntoSet
    abstract fun cleanupTokenKey(s: TokenKeyStep): CleanupStep

    @Binds @IntoSet
    abstract fun cleanupRequestKey(s: RequestKeyStep): CleanupStep

    @Binds abstract fun previewStore(v: PreviewMemory): PreviewStore

    @Binds abstract fun previewWarming(v: PreviewPrewarmer): PreviewWarming

    @Binds abstract fun serverLogout(v: LogoutState): ServerLogout

    companion object {
        @Provides @Singleton
        fun messages(): MessageChannel = MessageQueue()

        @Provides @Singleton
        fun passwordRequired(): PasswordRequired = PasswordRequiredState()

        @Provides @Singleton
        fun factorRequired(): SecondFactorRequired = SecondFactorState()

        @Provides @Singleton
        fun rightsSignal(): RightsSignal = RightsState()

        @Provides @Singleton
        fun sessionExpired(): SessionExpiredSignal = ExpiredState()

        /** The store of the signed-in account; opening it also clears the response cache it replaced. */
        @Provides
        @Singleton
        fun offlineStore(
            stock: LocalInventory,
            outbox: Outbox,
            owner: CacheOwner,
            planner: OutboxPlanner,
            @ApplicationScope area: CoroutineScope,
            json: Json,
            @ApplicationContext ctx: Context,
            @Dispatcher(BrickDispatchers.Default) background: CoroutineDispatcher,
        ): OfflineStore = openAccountStore(stock, outbox, owner, planner, area, json, background) {
            cleanOldResponseStore(ctx.noBackupFilesDir, ctx.cacheDir)
        }
    }
}
