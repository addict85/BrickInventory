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
import androidx.glance.appwidget.updateAll
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.lifecycleScope
import androidx.navigation.compose.*
import ch.brickinventoryapp.BuildConfig
import ch.brickinventoryapp.account.csv.CsvImportViewModel
import ch.brickinventoryapp.account.ui.screens.SecondFactorRequiredMask
import ch.brickinventoryapp.account.ui.screens.StartPasswordMask
import ch.brickinventoryapp.account.ui.viewmodel.ProfileViewModel
import ch.brickinventoryapp.account.ui.viewmodel.SecondFactorViewModel
import ch.brickinventoryapp.app.nav.ActivityState
import ch.brickinventoryapp.app.ui.components.CertificateDialog
import ch.brickinventoryapp.app.ui.components.CodeScan
import ch.brickinventoryapp.app.ui.components.UserCaDialog
import ch.brickinventoryapp.app.widget.CollectionWidget
import ch.brickinventoryapp.auth.AppLock
import ch.brickinventoryapp.auth.DevicesStepProtection
import ch.brickinventoryapp.auth.SecretClipboard
import ch.brickinventoryapp.auth.UnlockTexts
import ch.brickinventoryapp.auth.unlockWithDevicesLock
import ch.brickinventoryapp.dataapi.alarm.PriceAlertRepository
import ch.brickinventoryapp.login.ui.screens.CertificateQrScanner
import ch.brickinventoryapp.model.address.AddressRules
import ch.brickinventoryapp.model.util.AppVersion
import ch.brickinventoryapp.model.util.catchUnlessCancelled
import ch.brickinventoryapp.network.util.AppLog
import ch.brickinventoryapp.resources.LocalizedLanguage
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.share.ui.ShareLinks
import ch.brickinventoryapp.state.ui.LinkInbox
import ch.brickinventoryapp.state.ui.viewmodel.AppViewModel
import ch.brickinventoryapp.state.ui.viewmodel.AppearanceViewModel
import ch.brickinventoryapp.state.ui.viewmodel.TrustViewModel
import ch.brickinventoryapp.ui.components.AppLockScreen
import ch.brickinventoryapp.ui.components.AppOverviewProtection
import ch.brickinventoryapp.ui.components.KeyboardWithoutLearn
import ch.brickinventoryapp.ui.components.LocalAppLock
import ch.brickinventoryapp.ui.components.LocalAppVersion
import ch.brickinventoryapp.ui.components.PrivacyShield
import ch.brickinventoryapp.ui.components.WithoutLockWarning
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import ch.brickinventoryapp.ui.theme.appearance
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

    // Only for the mandatory forms (start password, second factor) that lie above everything.
    private val startProfile: ProfileViewModel by viewModels()
    private val startSecondFactor: SecondFactorViewModel by viewModels()

    // ImageLoader as a Hilt singleton from NetworkModule — one instance per process instead of per
    // activity: otherwise every rotation would lose the memory cache, and two
    // DiskCache instances would run on the same directory.
    @Inject lateinit var imageLoader: ImageLoader

    /** Confirmation via device lock before sensitive steps; valid until the app goes to the background (di/ActivityModule). */
    @Inject lateinit var stepGuard: DevicesStepProtection

    /** Optional, default off: after N minutes in the background continue only after the device lock. */
    @Inject lateinit var appLock: AppLock

    /** The target of a notification, app link or shortcut; stored only by the entry activities. */
    @Inject lateinit var linkInbox: LinkInbox

    @Inject lateinit var priceAlarms: PriceAlertRepository

    /** The app language for texts outside the composition (toasts, the lock prompt). */
    @Inject lateinit var appLanguage: LocalizedLanguage

    /** For the screens that check a server address or open a link (ActivityState.addressRules). */
    @Inject lateinit var addressRules: AddressRules

    /** A share link's token waits here for its code step, not in the route. */
    @Inject lateinit var shareLinks: ShareLinks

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

    /**
     * When coming to the front, ask once for triggered price alerts, not only
     * in the hourly job. onStart, because onCreate does not run when returning from the
     * background; the server's mark prevents duplicate notifications.
     */
    override fun onStart() {
        super.onStart()
        appLock.inForeground()
        drawWidgetNew()
        lifecycleScope.launch {
            catchUnlessCancelled { priceAlarms.pass() }
                .onFailure { AppLog.warning("PriceAlert", "Fetch on open failed", it) }
        }
    }

    override fun onResume() {
        super.onResume()
        vm.inForeground()
    }

    override fun onStop() {
        super.onStop()
        stepGuard.forgetNow()
        appLock.inBackground()
        drawWidgetNew()
    }

    /** The widget hides its amounts depending on the app lock (AppLock.hiddenWidget); it redraws only when prompted. */
    private fun drawWidgetNew() {
        val ctx = applicationContext
        lifecycleScope.launch {
            catchUnlessCancelled { CollectionWidget().updateAll(ctx) }
                .onFailure { AppLog.warning("Widget", "Redraw failed", it) }
        }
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
        enableEdgeToEdge()
        // The app was closed: an entry activity stored the target before the start.
        adoptMessageTarget()
        // Only after a fresh sign-in: the server accepts a key just then, and a new attempt
        // replaces the Keystore key a bound access already uses.
        lifecycleScope.launch { vm.keyBindings.collect { stepGuard.bindToServer() } }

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
                // Only this module knows the version; the areas read it here.
                CompositionLocalProvider(
                    LocalAppVersion provides AppVersion(BuildConfig.VERSION_NAME, BuildConfig.VERSION_CODE),
                    LocalAppLock provides appLock,
                ) {
                    KeyboardWithoutLearn {
                    // App-wide: voucher number and PIN, passwords, codes and
                    // invitations; the keyboard therefore does not learn set names either.
                    val locked by appLock.locked.collectAsStateWithLifecycle()
                    LockGate(locked) { navController ->
                        BrickInventoryRoute(activityState(), imageLoader, navController)
                        // Without a screen lock the step guard asks here instead of silently letting through.
                        WithoutLockWarning(stepGuard.withoutLock)
                        MandatoryForms()
                        TrustDialogs()
                    }
                    if (locked) {
                        AppLockScreen {
                        val texts = appLanguage.localizedContext(this@MainActivity)
                        unlockWithDevicesLock(
                            this@MainActivity,
                            UnlockTexts(
                                texts.getString(R.string.app_lock_locked),
                                texts.getString(R.string.step_subtitle),
                                texts.getString(R.string.app_lock_new_key),
                            )
                        ) {
                            appLock.unlocked()
                        drawWidgetNew()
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
    private fun MandatoryForms() {
        val startPassword by vm.startPasswordNeeded.collectAsStateWithLifecycle()
        // Initial value false: the form appears only with both states,
        // and Lint forbids StateFlow.value in the composition.
        val loggedIn by remember { vm.state.map { it.isLoggedIn }.distinctUntilChanged() }
            .collectAsStateWithLifecycle(false)
        // Likewise admin rights without a second factor; the start password comes first.
        val factorRequired by vm.secondFactorNeeded.collectAsStateWithLifecycle()
        if (startPassword && loggedIn) {
            val accountUiState by startProfile.accountState.collectAsStateWithLifecycle()
            StartPasswordMask(
                accountUiState = accountUiState,
                onReplace = { old, newValue, code -> startProfile.changePassword(old, newValue, code) },
                onLogout = { vm.logout() },
            )
        } else if (factorRequired && loggedIn) {
            val factorState by startSecondFactor.secondFactorState.collectAsStateWithLifecycle()
            SecondFactorRequiredMask(
                uiState = factorState,
                onSetUp = startSecondFactor::setUpSecondFactorOne,
                onConfirm = startSecondFactor::confirmSecondFactor,
                onNext = {
                    startSecondFactor.secondFactorBack()
                vm.secondFactorConfigured()
                },
                onLogout = {
                    startSecondFactor.secondFactorBack()
                vm.logout()
                },
                guard = stepGuard,
            )
        }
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
            UserCaDialog(
                onYes = trust.userCa::confirm,
                onCancel = trust.userCa::cancel,
            )
        }
    }
}
