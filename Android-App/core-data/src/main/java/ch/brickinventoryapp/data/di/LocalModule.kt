package ch.brickinventoryapp.data.di

import android.content.Context
import ch.brickinventoryapp.data.cache.CacheOwner
import ch.brickinventoryapp.data.cache.PreviewMemory
import ch.brickinventoryapp.data.cache.PreviewPrewarmer
import ch.brickinventoryapp.data.cache.areaName
import ch.brickinventoryapp.data.cache.cleanOldResponseStore
import ch.brickinventoryapp.data.device.AlarmStore
import ch.brickinventoryapp.data.device.DevicesStore
import ch.brickinventoryapp.data.device.LanguageStore
import ch.brickinventoryapp.data.device.NetworkTrust
import ch.brickinventoryapp.data.device.RedemptionLog
import ch.brickinventoryapp.data.device.SessionEnd
import ch.brickinventoryapp.data.device.TokenAdoption
import ch.brickinventoryapp.data.device.TokenMirror
import ch.brickinventoryapp.data.file.InstructionDownload
import ch.brickinventoryapp.data.local.EditingSender
import ch.brickinventoryapp.data.local.PendingRedemptions
import ch.brickinventoryapp.data.local.Reconcile
import ch.brickinventoryapp.data.local.ServerSender
import ch.brickinventoryapp.data.local.WorkManagerPlanner
import ch.brickinventoryapp.data.local.WorkManagerRedemption
import ch.brickinventoryapp.data.redemption.LogoutState
import ch.brickinventoryapp.data.redemption.RedemptionPlanner
import ch.brickinventoryapp.data.session.AccountStore
import ch.brickinventoryapp.data.session.DevicesCleanup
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
import ch.brickinventoryapp.model.util.catchUnlessCancelled
import ch.brickinventoryapp.network.util.AppLog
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
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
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

    @Binds abstract fun device(p: DevicesStore): DevicesSettings

    @Binds abstract fun sessionStore(p: AccountStore): SessionStore

    @Binds abstract fun appearance(p: DevicesStore): AppearanceStore

    @Binds abstract fun chartPeriod(p: DevicesStore): ChartPeriodStore

    @Binds abstract fun widgetStatusStore(p: DevicesStore): WidgetStatusStore

    @Binds abstract fun trustStore(p: DevicesStore): TrustStore

    @Binds abstract fun networkTrust(p: DevicesStore): NetworkTrust

    @Binds abstract fun alarmStore(p: DevicesStore): AlarmStore

    @Binds abstract fun redemptionLog(p: DevicesStore): RedemptionLog

    @Binds abstract fun languageStore(p: DevicesStore): LanguageStore

    @Binds abstract fun access(p: TokenStore): Credentials

    @Binds abstract fun loginState(p: TokenStore): LoginState

    @Binds abstract fun sessionEnd(p: TokenStore): SessionEnd

    @Binds abstract fun tokenMirror(p: TokenStore): TokenMirror

    @Binds abstract fun tokenAdoption(p: TokenStore): TokenAdoption

    @Binds abstract fun instructions(d: InstructionDownload): InstructionRepository

    @Binds abstract fun csvStream(c: CsvImportSseClient): CsvImportStream

    @Binds abstract fun csvImport(b: CsvImportObserver): CsvImportRepository

    @Binds abstract fun cleanup(b: DevicesCleanup): SessionCleanup

    @Binds abstract fun previewStore(v: PreviewMemory): PreviewStore

    @Binds abstract fun previewWarming(v: PreviewPrewarmer): PreviewWarming

    @Binds abstract fun serverLogout(v: LogoutState): ServerLogout

    companion object {
        @Provides @Singleton
        fun messages(): MessageChannel = MessageChannel()

        @Provides @Singleton
        fun passwordRequired(): PasswordRequired = PasswordRequired()

        @Provides @Singleton
        fun factorRequired(): SecondFactorRequired = SecondFactorRequired()

        @Provides @Singleton
        fun rightsSignal(): RightsSignal = RightsSignal()

        @Provides @Singleton
        fun sessionExpired(): SessionExpiredSignal = SessionExpiredSignal()

        /**
         * The area comes from the signed-in account, hashed: asked now for writing,
         * as the session's StateFlow for observing. On the first build it clears the former
         * response cache that it replaces.
         */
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
                          @Dispatcher(BrickDispatchers.IO) io: CoroutineDispatcher
        ): OfflineStore {
            area.launch(io) { catchUnlessCancelled { cleanOldResponseStore(ctx.noBackupFilesDir, ctx.cacheDir) } }
            return OfflineStore(
                stock,
                outbox,
                areaSource = { owner.accountArea()?.let(::areaName) },
                planner = planner,
                areaFlow = owner.accountAreaFlow().map { it?.let(::areaName) }
                    .stateIn(area, SharingStarted.Eagerly, null),
                log = { AppLog.warning("Store", it) },
                json = json
            )
        }
    }
}
