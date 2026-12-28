package ch.brickinventoryapp.data.di

import android.content.Context
import ch.brickinventoryapp.data.cache.PreviewMemory
import ch.brickinventoryapp.data.cache.PreviewPrewarmer
import ch.brickinventoryapp.data.cache.cleanOldResponseStore
import ch.brickinventoryapp.data.cache.openAccountStore
import ch.brickinventoryapp.data.file.InstructionDownload
import ch.brickinventoryapp.data.message.MessageQueue
import ch.brickinventoryapp.data.session.AccountDataStep
import ch.brickinventoryapp.data.session.AccountFilesStep
import ch.brickinventoryapp.data.session.AccountStore
import ch.brickinventoryapp.data.session.BackgroundWorkStep
import ch.brickinventoryapp.data.session.CleanupStep
import ch.brickinventoryapp.data.session.CrashReportsStep
import ch.brickinventoryapp.data.session.DevicesCleanup
import ch.brickinventoryapp.data.session.ExpiredState
import ch.brickinventoryapp.data.session.GuestSharesStep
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
import ch.brickinventoryapp.dataapi.collection.CsvImportRepository
import ch.brickinventoryapp.dataapi.device.PreviewStore
import ch.brickinventoryapp.dataapi.device.PreviewWarming
import ch.brickinventoryapp.dataapi.instructions.InstructionRepository
import ch.brickinventoryapp.dataapi.message.MessageChannel
import ch.brickinventoryapp.dataapi.session.PasswordRequired
import ch.brickinventoryapp.dataapi.session.RightsSignal
import ch.brickinventoryapp.dataapi.session.SecondFactorRequired
import ch.brickinventoryapp.dataapi.session.SessionCleanup
import ch.brickinventoryapp.dataapi.session.SessionExpiredSignal
import ch.brickinventoryapp.dataapi.session.SessionStore
import ch.brickinventoryapp.dataremote.token.CacheOwner
import ch.brickinventoryapp.model.coroutines.ApplicationScope
import ch.brickinventoryapp.model.coroutines.BrickDispatchers
import ch.brickinventoryapp.model.coroutines.Dispatcher
import ch.brickinventoryapp.offline.LocalInventory
import ch.brickinventoryapp.offline.OfflineStore
import ch.brickinventoryapp.offline.Outbox
import ch.brickinventoryapp.offline.OutboxPlanner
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
 * The local store: Room (core-offline) for lists and outbox; sending it is core-data-sync
 * (SyncModule). The logic (OfflineStore) knows only the interfaces and is
 * thus checkable without Android.
 */
@Module
@InstallIn(SingletonComponent::class)
internal abstract class LocalModule {

    @Binds abstract fun sessionStore(p: AccountStore): SessionStore

    @Binds abstract fun instructions(d: InstructionDownload): InstructionRepository

    @Binds abstract fun csvStream(c: CsvImportSseClient): CsvImportStream

    @Binds abstract fun csvImport(b: CsvImportObserver): CsvImportRepository

    @Binds abstract fun cleanup(b: DevicesCleanup): SessionCleanup

    // The sign-out cleanup's steps; DevicesCleanup orders them and refuses a missing one.
    @Binds @IntoSet
    abstract fun cleanupSessionEnd(s: SessionEndStep): CleanupStep

    @Binds @IntoSet
    abstract fun cleanupBackgroundWork(s: BackgroundWorkStep): CleanupStep

    @Binds @IntoSet
    abstract fun cleanupGuestShares(s: GuestSharesStep): CleanupStep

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
            @ApplicationScope scope: CoroutineScope,
            json: Json,
            @ApplicationContext ctx: Context,
            @Dispatcher(BrickDispatchers.Default) background: CoroutineDispatcher,
        ): OfflineStore = scope.openAccountStore(stock, outbox, owner, planner, json, background) {
            cleanOldResponseStore(ctx.noBackupFilesDir, ctx.cacheDir)
        }
    }
}
