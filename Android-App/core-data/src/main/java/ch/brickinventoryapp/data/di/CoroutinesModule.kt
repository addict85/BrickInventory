package ch.brickinventoryapp.data.di

import ch.brickinventoryapp.model.coroutines.ApplicationScope
import ch.brickinventoryapp.model.coroutines.BrickDispatchers
import ch.brickinventoryapp.model.coroutines.Dispatcher
import ch.brickinventoryapp.model.util.CrashReports
import ch.brickinventoryapp.resources.log.AppLog
import ch.brickinventoryapp.resources.log.Logger
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineExceptionHandler
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import javax.inject.Singleton

@Module
@InstallIn(SingletonComponent::class)
internal object CoroutinesModule {
    @Provides
    @Dispatcher(BrickDispatchers.IO)
    fun io(): CoroutineDispatcher = Dispatchers.IO

    @Provides
    @Dispatcher(BrickDispatchers.Default)
    fun compute(): CoroutineDispatcher = Dispatchers.Default

    @Provides
    @Dispatcher(BrickDispatchers.Main)
    fun main(): CoroutineDispatcher = Dispatchers.Main

    @Provides
    fun logger(): Logger = AppLog

    // SupervisorJob: a failed job does not drag the others down; the handler keeps its trace.
    @Provides
    @Singleton
    @ApplicationScope
    fun applicationArea(
        @Dispatcher(BrickDispatchers.IO) io: CoroutineDispatcher,
        logger: Logger,
        crashes: CrashReports,
    ): CoroutineScope = CoroutineScope(SupervisorJob() + io + applicationFailures(logger, crashes))
}

/**
 * Without a handler an uncaught failure on the application scope ended the whole process for one background job
 * (a widget redraw, a filter write). Now it is logged and kept as a crash report, so it stays visible without adb.
 * Cancellation never reaches a handler; recording must not throw a second failure.
 */
internal fun applicationFailures(logger: Logger, crashes: CrashReports): CoroutineExceptionHandler =
    CoroutineExceptionHandler { _, error ->
        logger.warning("ApplicationScope", "Background job failed", error)
        runCatching { crashes.recordFailure(Thread.currentThread().name, error) }
    }
