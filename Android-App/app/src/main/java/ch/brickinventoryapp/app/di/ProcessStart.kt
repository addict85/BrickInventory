package ch.brickinventoryapp.app.di

import android.app.Activity
import android.app.Application
import android.app.KeyguardManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import android.os.Bundle
import androidx.core.content.ContextCompat
import androidx.glance.appwidget.updateAll
import ch.brickinventoryapp.app.MainActivity
import ch.brickinventoryapp.app.widget.CollectionWidget
import ch.brickinventoryapp.data.util.cleanOldPartListOn
import ch.brickinventoryapp.data.util.cleanUpConfidentialPdfs
import ch.brickinventoryapp.data.util.cleanUpPlaintextInstructions
import ch.brickinventoryapp.dataapi.language.AppLanguage
import ch.brickinventoryapp.dataremote.device.AlarmStore
import ch.brickinventoryapp.dataremote.device.LanguageStore
import ch.brickinventoryapp.dataremote.device.TokenAdoption
import ch.brickinventoryapp.dataremote.di.Scopes
import ch.brickinventoryapp.datasync.services.alarm.PriceAlarmWorker
import ch.brickinventoryapp.model.time.Clock
import ch.brickinventoryapp.model.util.LockWipe
import ch.brickinventoryapp.model.util.catchUnlessCancelled
import ch.brickinventoryapp.resources.log.AppLog
import ch.brickinventoryapp.security.cleanPlaintextImageCachesOn
import ch.brickinventoryapp.state.session.SessionRepository
import ch.brickinventoryapp.state.ui.OutboxNotifier
import dagger.Binds
import dagger.Lazy
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import java.io.File
import javax.inject.Inject

/** One thing the process does once at start, outside any activity; bound into a set in [StartModule]. */
internal fun interface StartStep {
    fun run(app: Application)
}

/**
 * The process-start steps: in di/ because they wire the implementation modules, so the Application only calls
 * [run]. Each step holds its dependencies lazily: the isolated PDF process creates no files.
 */
internal class ProcessStart @Inject constructor(
    private val scopes: Scopes,
    private val steps: Set<@JvmSuppressWildcards StartStep>,
) {
    /** Off the main thread for the process's lifetime. */
    fun inBackground(block: suspend () -> Unit) {
        scopes.application.launch(scopes.io) { block() }
    }

    fun run(app: Application) = steps.forEach { it.run(app) }
}

@Module
@InstallIn(SingletonComponent::class)
internal abstract class StartModule {
    @Binds @IntoSet
    abstract fun firstUi(s: FirstUiStart): StartStep

    @Binds @IntoSet
    abstract fun lockReceivers(s: LockReceivers): StartStep

    @Binds @IntoSet
    abstract fun leftovers(s: LeftoversStart): StartStep

    @Binds @IntoSet
    abstract fun pinErase(s: PinEraseStart): StartStep

    @Binds @IntoSet
    abstract fun language(s: LanguageStart): StartStep
}

/**
 * Session and outbox start with the first MainActivity and then live as long as the process, not like a
 * ViewModel; a worker alone (price alert) does not wake them.
 */
internal class FirstUiStart @Inject constructor(
    private val scopes: Scopes,
    private val session: Lazy<SessionRepository>,
    private val outboxNotifier: Lazy<OutboxNotifier>,
) : StartStep {
    override fun run(app: Application) = app.registerActivityLifecycleCallbacks(
        AtFirstUi {
            session.get().launch()
            outboxNotifier.get().launch(scopes.application)
        },
    )
}

/** The device lock's two broadcasts, for the process's lifetime. */
internal class LockReceivers @Inject constructor(
    private val scopes: Scopes,
    private val lockWipe: Lazy<LockWipe>,
    private val tokenAdoption: Lazy<TokenAdoption>,
) : StartStep {
    override fun run(app: Application) {
        ContextCompat.registerReceiver(
            app,
            UnlockReceiver(lockWipe, scopes, tokenAdoption),
            IntentFilter(Intent.ACTION_USER_PRESENT),
            ContextCompat.RECEIVER_NOT_EXPORTED,
        )
        ContextCompat.registerReceiver(
            app,
            ScreenOffReceiver(lockWipe),
            IntentFilter(Intent.ACTION_SCREEN_OFF),
            ContextCompat.RECEIVER_NOT_EXPORTED,
        )
    }
}

/** Cleanup in the background; a plaintext token of older versions never counts, it just goes away. */
internal class LeftoversStart @Inject constructor(
    private val scopes: Scopes,
    private val tokenAdoption: Lazy<TokenAdoption>,
    private val alerts: Lazy<AlarmStore>,
    private val clock: Clock,
) : StartStep {
    override fun run(app: Application) {
        scopes.application.launch {
            cleanUpLeftovers(app.cacheDir, app.filesDir, clock.now())
            catchUnlessCancelled { tokenAdoption.get().adoptOldToken() }
            // Reset app data or a „Force Stop“ discard the jobs; the switch would otherwise stand on "on"
            // without effect. KEEP leaves a scheduled job unchanged.
            catchUnlessCancelled {
                if (alerts.get().alarmMessagesEnabled.first()) {
                    PriceAlarmWorker.schedule(app, true)?.let { AppLog.warning("PriceAlert", "Fetch not scheduled", it) }
                }
            }
        }
    }
}

/**
 * Below Android 13 the app sets its language itself, before the first activity, from the synchronous mirror
 * instead of runBlocking on the DataStore. Missing (saved before the mirror), it catches up once; AppCompat then
 * recreates the activity. From 13 on the system remembers the language itself.
 */
internal class LanguageStart @Inject constructor(
    private val scopes: Scopes,
    private val appLanguage: AppLanguage,
    private val language: Lazy<LanguageStore>,
) : StartStep {
    override fun run(app: Application) {
        if (Build.VERSION.SDK_INT >= 33) return
        val wanted = language.get().rememberedLanguage()
        if (wanted != null) {
            appLanguage.applyLanguage(wanted)
        } else {
            scopes.application.launch(scopes.main) {
                val lang = catchUnlessCancelled { language.get().followUpLanguage() }.getOrNull() ?: return@launch
                appLanguage.applyLanguage(lang)
            }
        }
    }
}

/**
 * After unlocking: the token back into memory, a token of earlier versions under the strict key at once instead
 * of on the next start, and the widget redrawn, which could not read its numbers while locked.
 */
internal class UnlockReceiver(
    private val lockWipe: Lazy<LockWipe>,
    private val scopes: Scopes,
    private val tokenAdoption: Lazy<TokenAdoption>,
) : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        lockWipe.get().restore()
        scopes.application.launch { catchUnlessCancelled { tokenAdoption.get().upgradeToken() } }
        scopes.application.launch { catchUnlessCancelled { CollectionWidget().updateAll(context) } }
    }
}

/**
 * Screen off with a secure lock: store keys and token leave memory (LockWipe). Without a lock the Keystore
 * releases them anyway; dropping them would only cost reloading.
 */
internal class ScreenOffReceiver(private val lockWipe: Lazy<LockWipe>) : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (context.getSystemService(KeyguardManager::class.java)?.isDeviceSecure == true) lockWipe.get().wipe()
    }
}

/** Calls [go] once when the first MainActivity is created; other activities do not count. */
private class AtFirstUi(private val go: () -> Unit) : Application.ActivityLifecycleCallbacks {
    private var ran = false

    override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {
        if (ran || activity !is MainActivity) return
        ran = true
        go()
    }

    override fun onActivityStarted(activity: Activity) = Unit
    override fun onActivityResumed(activity: Activity) = Unit
    override fun onActivityPaused(activity: Activity) = Unit
    override fun onActivityStopped(activity: Activity) = Unit
    override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) = Unit
    override fun onActivityDestroyed(activity: Activity) = Unit
}

/** What an aborted run or an older version left behind; each step on its own, one failure stops none. */
internal fun cleanUpLeftovers(cacheDir: File, filesDir: File, now: Long) {
    // Voucher PDFs of an aborted run: the viewer was never left.
    catchUnlessCancelled { cleanUpConfidentialPdfs(cacheDir) }
    // Instructions of older versions lay in plaintext; new ones lie encrypted.
    catchUnlessCancelled { cleanUpPlaintextInstructions(cacheDir) }
    // Image cache of older versions (plaintext) and an expired parts list.
    catchUnlessCancelled { cleanPlaintextImageCachesOn(cacheDir) }
    catchUnlessCancelled { cleanOldPartListOn(filesDir, now) }
}
