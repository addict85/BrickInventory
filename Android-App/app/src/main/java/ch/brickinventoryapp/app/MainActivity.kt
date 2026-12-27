package ch.brickinventoryapp.app

import android.content.Intent
import android.os.Bundle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.CompositionLocalProvider
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import androidx.navigation.compose.*
import ch.brickinventoryapp.BuildConfig
import ch.brickinventoryapp.account.csv.CsvImportViewModel
import ch.brickinventoryapp.account.ui.screens.MandatoryFormsRoute
import ch.brickinventoryapp.app.nav.ActivityState
import ch.brickinventoryapp.app.ui.components.CertificateDialog
import ch.brickinventoryapp.app.ui.components.CodeScan
import ch.brickinventoryapp.app.ui.components.UserCaDialog
import ch.brickinventoryapp.auth.AppLock
import ch.brickinventoryapp.auth.AppPinMode
import ch.brickinventoryapp.auth.DevicesStepProtection
import ch.brickinventoryapp.auth.SecretClipboard
import ch.brickinventoryapp.auth.StrictMode
import ch.brickinventoryapp.auth.UnlockTexts
import ch.brickinventoryapp.auth.unlockWithDevicesLock
import ch.brickinventoryapp.login.ui.screens.CertificateQrScanner
import ch.brickinventoryapp.model.address.AddressRules
import ch.brickinventoryapp.model.util.AppVersion
import ch.brickinventoryapp.model.util.EnrollmentWatch
import ch.brickinventoryapp.resources.LocalizedLanguage
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.share.ui.ShareLinks
import ch.brickinventoryapp.state.ui.LinkInbox
import ch.brickinventoryapp.state.ui.viewmodel.AppViewModel
import ch.brickinventoryapp.state.ui.viewmodel.AppearanceViewModel
import ch.brickinventoryapp.state.ui.viewmodel.TrustViewModel
import ch.brickinventoryapp.ui.components.KeyboardWithoutLearn
import ch.brickinventoryapp.ui.components.LocalAppVersion
import ch.brickinventoryapp.ui.components.LocalPasskeysOnDevice
import ch.brickinventoryapp.ui.components.PrivacyShield
import ch.brickinventoryapp.ui.screens.FrameReaders
import ch.brickinventoryapp.ui.screens.LocalFrameReaders
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import ch.brickinventoryapp.ui.theme.appearance
import ch.brickinventoryapp.uishell.auth.AppLockScreen
import ch.brickinventoryapp.uishell.auth.AppOverviewProtection
import ch.brickinventoryapp.uishell.auth.AppPinLockScreen
import ch.brickinventoryapp.uishell.auth.LocalAppLock
import ch.brickinventoryapp.uishell.auth.LocalAppPin
import ch.brickinventoryapp.uishell.auth.LocalStrictMode
import ch.brickinventoryapp.uishell.auth.StrictModeOffer
import ch.brickinventoryapp.uishell.auth.WithoutLockWarning
import coil3.ImageLoader
import dagger.hilt.android.AndroidEntryPoint
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import javax.inject.Inject

@AndroidEntryPoint
class MainActivity : OnlyLauncherStart() {
    private val vm: AppViewModel by viewModels()
    private val appearance: AppearanceViewModel by viewModels()
    private val trust: TrustViewModel by viewModels()
    private val csvImport: CsvImportViewModel by viewModels()

    /** Fetched here once so that no destination searches the activity's ViewModelStore itself. */
    private fun activityState() = ActivityState(
        app = vm,
        csvImport = csvImport,
        appearance = appearance,
        trust = trust,
        appLanguage = appLanguage,
        stepGuard = stepGuard,
        addressRules = addressRules,
        shareLinks = shareLinks,
    )

    // ImageLoader as a Hilt singleton from NetworkModule — one instance per process instead of per
    // activity: otherwise every rotation would lose the memory cache, and two
    // DiskCache instances would run on the same directory.
    @Inject lateinit var imageLoader: ImageLoader

    /** Confirmation via device lock before sensitive steps; valid until the app goes to the background (di/ActivityModule). */
    @Inject lateinit var stepGuard: DevicesStepProtection

    /** Optional, default off: after N minutes in the background continue only after the device lock. */
    @Inject lateinit var appLock: AppLock

    /** Settings' switch for the strict lock (StrictLock): data key behind the fingerprint too. */
    @Inject lateinit var strictMode: StrictMode

    /** The app PIN for devices without a screen lock (AppPin): data key behind a PIN too. */
    @Inject lateinit var appPin: AppPinMode

    /** The target of a notification, app link or shortcut; stored only by the entry activities. */
    @Inject lateinit var enrollment: EnrollmentWatch

    @Inject lateinit var linkInbox: LinkInbox

    /** Lock, step guard, widget and price alerts on coming to the front and leaving it. */
    @Inject internal lateinit var foreground: ForegroundEffects

    /** The app language for texts outside the composition (toasts, the lock prompt). */
    @Inject lateinit var appLanguage: LocalizedLanguage

    /** For the screens that check a server address or open a link (ActivityState.addressRules). */
    @Inject lateinit var addressRules: AddressRules

    /** A share link's token waits here for its code step, not in the route. */
    @Inject lateinit var shareLinks: ShareLinks

    /** The scanners' engine of this distribution (app/src/<distribution>/…/DistributionModule.kt). */
    @Inject lateinit var frameReaders: FrameReaders

    /**
     * A notification, link or shortcut while the app is already running (singleTop). The
     * target lies in the LinkInbox; OnlyLauncherStart has already removed extras and data
     * of the intent, because any app can start this activity.
     */
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        adoptMessageTarget()
    }

    /** Carries the stored target into the state — the NavHost picks it up there. */
    private fun adoptMessageTarget() {
        vm.requestLink(linkInbox.pickUp())
    }

    override fun onResume() {
        super.onResume()
        vm.inForeground()
    }

    /** From Android 10 an expired secret can be removed from the clipboard only with focus. */
    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) SecretClipboard.check(this)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        // Before super.onCreate(): the splash screen replaces the window theme until
        // Compose has drawn the first frame — no white flash.
        // Kept until the stored sign-in is read: the start screen depends on it (AppNavigation).
        installSplashScreen().setKeepOnScreenCondition { !vm.loginKnown.value }
        super.onCreate(savedInstanceState)
        lifecycle.addObserver(foreground)
        enableEdgeToEdge()
        // The app was closed: an entry activity stored the target before the start.
        adoptMessageTarget()
        // Only after a fresh sign-in: the server accepts a key just then, and a new attempt
        // replaces the Keystore key a bound access already uses. Only while started: a binding
        // due in the background waits (keyBindings keeps it due) instead of working for a hidden window.
        lifecycleScope.launch { repeatOnLifecycle(Lifecycle.State.STARTED) { vm.keyBindings.collect { stepGuard.bindToServer() } } }

        setContent {
            // Design chosen globally by the admin. Deliberately collect ONLY this field:
            // the complete AppUiState at this place would have invalidated the root
            // of the composition on every state change
            // and recomposed the whole app through it.
            val theme by appearance.appTheme.collectAsStateWithLifecycle()
            val brightness by appearance.brightness.collectAsStateWithLifecycle()
            val systemColors by appearance.systemColors.collectAsStateWithLifecycle()
            // Via the privacy screen counter, so that a screen that sets it itself
            // does not cancel the user's wish when leaving.
            val hidePreview by appearance.hidePreview.collectAsStateWithLifecycle()
            if (hidePreview) PrivacyShield(coverage = false)
            AppOverviewProtection(appLock)
            val view = appearance(theme, brightness, isSystemInDarkTheme(), systemColors, android.os.Build.VERSION.SDK_INT)
            BrickInventoryManagerTheme(theme = view.design, dark = view.dark, systemColors = view.systemColors) {
                // BuildConfig exists only in :app; the feature modules read the version from here.
                CompositionLocalProvider(
                    LocalAppVersion provides AppVersion(BuildConfig.VERSION_NAME, BuildConfig.VERSION_CODE),
                    LocalAppLock provides appLock,
                    LocalStrictMode provides strictMode,
                    LocalAppPin provides appPin,
                    LocalFrameReaders provides frameReaders,
                    LocalPasskeysOnDevice provides passkeysOnDevice(BuildConfig.DISTRIBUTION, android.os.Build.VERSION.SDK_INT),
                ) {
                    KeyboardWithoutLearn {
                        // App-wide: voucher number and PIN, passwords, codes and
                        // invitations; the keyboard therefore does not learn set names either.
                        val appLocked by appLock.locked.collectAsStateWithLifecycle()
                        val pinLocked by appPin.locked.collectAsStateWithLifecycle()
                        val locked = appLocked || pinLocked
                        // Once: a new object on every recomposition of the gate would recompose the whole route.
                        val state = remember { activityState() }
                        val session by vm.sessionGeneration.collectAsStateWithLifecycle()
                        LockGate(locked, session) { navController ->
                            BrickInventoryRoute(state, imageLoader, navController)
                            // Without a screen lock the step guard asks here instead of silently letting through.
                            WithoutLockWarning(stepGuard.withoutLock)
                            // An install that had the strict lock off is asked once (StrictLock.settleDefault).
                            StrictModeOffer()
                            AccountForms()
                            TrustDialogs()
                        }
                        if (pinLocked) {
                            AppPinLockScreen(appPin)
                        } else if (appLocked) {
                            AppLockScreen {
                                val texts = appLanguage.localizedContext(this@MainActivity)
                                unlockWithDevicesLock(
                                    this@MainActivity,
                                    enrollment,
                                    UnlockTexts(
                                        texts.getString(R.string.app_lock_locked),
                                        texts.getString(R.string.step_subtitle),
                                        texts.getString(R.string.app_lock_new_key),
                                    )
                                ) {
                                    appLock.unlocked()
                                    foreground.afterUnlock(this@MainActivity)
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    /** With a start password the server rejects everything: only the form until it is replaced. */
    @Composable
    private fun AccountForms() {
        val startPassword by vm.startPasswordNeeded.collectAsStateWithLifecycle()
        // Initial value false: the form appears only with both states,
        // and Lint forbids StateFlow.value in the composition.
        val loggedIn by remember { vm.state.map { it.isLoggedIn }.distinctUntilChanged() }
            .collectAsStateWithLifecycle(false)
        // Likewise admin rights without a second factor; the start password comes first.
        val factorRequired by vm.secondFactorNeeded.collectAsStateWithLifecycle()
        MandatoryFormsRoute(
            startPassword = startPassword && loggedIn,
            factorRequired = factorRequired && loggedIn,
            onFactorConfigured = vm::secondFactorConfigured,
            onLogout = { vm.logout() },
            guard = stepGuard,
        )
    }

    /** Above everything: any fetch can hit an unknown certificate. */
    @Composable
    private fun TrustDialogs() {
        val certificate by trust.certificate.collectAsStateWithLifecycle()
        val userCa by trust.userCa.enabled.collectAsStateWithLifecycle()
        certificate?.let { question ->
            CertificateDialog(
                question = question,
                userCaEnabled = userCa,
                trustOn = { input -> trust.trustCertificate(input) },
                onUserCa = {
                    trust.userCa.requests()
                    trust.discardCertificate()
                },
                onCancel = trust::discardCertificate,
                codeScan = CodeScan(trust::trustByCode) { onResult, onDismiss -> CertificateQrScanner(onResult, onDismiss) },
            )
        }
        // Here and not in the settings: the certificate dialog asks too.
        val userCaQuestion by trust.userCa.question.collectAsStateWithLifecycle()
        if (userCaQuestion) {
            // Turning them on is what someone with the phone in hand would prepare for reading along:
            // the yes counts only after the screen lock, like any other weakening step.
            UserCaDialog(
                onYes = {
                    val reason = appLanguage.localizedContext(this@MainActivity).getString(R.string.user_ca_question_title)
                    stepGuard.confirm(reason) { trust.userCa.confirm() }
                },
                onCancel = trust.userCa::cancel,
            )
        }
    }
}
