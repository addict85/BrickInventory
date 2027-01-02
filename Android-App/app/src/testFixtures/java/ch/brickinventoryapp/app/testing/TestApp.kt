package ch.brickinventoryapp.app.testing

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.ui.test.junit4.AndroidComposeTestRule
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.account.csv.CsvImportCoordinator
import ch.brickinventoryapp.account.csv.CsvImportViewModel
import ch.brickinventoryapp.account.ui.viewmodel.AccountDesignViewModel
import ch.brickinventoryapp.account.ui.viewmodel.CrashReportViewModel
import ch.brickinventoryapp.account.ui.viewmodel.DevicesViewModel
import ch.brickinventoryapp.account.ui.viewmodel.PasskeysViewModel
import ch.brickinventoryapp.account.ui.viewmodel.ProfileViewModel
import ch.brickinventoryapp.account.ui.viewmodel.SecondFactorViewModel
import ch.brickinventoryapp.account.ui.viewmodel.SettingsViewModel
import ch.brickinventoryapp.account.ui.viewmodel.TrashViewModel
import ch.brickinventoryapp.app.BrickInventoryRoute
import ch.brickinventoryapp.app.nav.ActivityState
import ch.brickinventoryapp.auth.AppLock
import ch.brickinventoryapp.collection.ui.viewmodel.EntryViewModel
import ch.brickinventoryapp.data.session.PasswordRequiredState
import ch.brickinventoryapp.data.session.SecondFactorState
import ch.brickinventoryapp.dataapi.collection.CsvImportRepository
import ch.brickinventoryapp.dataapi.collection.CsvImportRunner
import ch.brickinventoryapp.dataapi.device.AppearanceStore
import ch.brickinventoryapp.dataapi.session.GuestShares
import ch.brickinventoryapp.dataapi.session.RequestBinding
import ch.brickinventoryapp.dataapi.session.UnsentEdits
import ch.brickinventoryapp.dataapi.stock.OutboxState
import ch.brickinventoryapp.datacollection.account.testing.testAccountRepository
import ch.brickinventoryapp.datacollection.testing.testTrashRepository
import ch.brickinventoryapp.dataremote.testing.TestAppLanguage
import ch.brickinventoryapp.dataremote.testing.testPasskeyOrigin
import ch.brickinventoryapp.dataremote.testing.testTrustRepository
import ch.brickinventoryapp.finances.ui.viewmodel.VoucherViewModel
import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.model.domain.CsvImportStatusView
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.model.util.CrashReports
import ch.brickinventoryapp.network.util.NetworkAddressRules
import ch.brickinventoryapp.parts.ui.ResolvedSet
import ch.brickinventoryapp.parts.ui.viewmodel.PartListViewModel
import ch.brickinventoryapp.security.TrustStore
import ch.brickinventoryapp.share.ui.ShareLinks
import ch.brickinventoryapp.share.ui.viewmodel.ReceivedViewModel
import ch.brickinventoryapp.state.purchases.PurchasesViewModel
import ch.brickinventoryapp.state.session.SessionRepository
import ch.brickinventoryapp.state.testing.NumbersTexts
import ch.brickinventoryapp.state.ui.MandatorySteps
import ch.brickinventoryapp.state.ui.OutboxNotifier
import ch.brickinventoryapp.state.ui.ScaffoldNotices
import ch.brickinventoryapp.state.ui.viewmodel.AppViewModel
import ch.brickinventoryapp.state.ui.viewmodel.AppearanceViewModel
import ch.brickinventoryapp.state.ui.viewmodel.Texts
import ch.brickinventoryapp.state.ui.viewmodel.TrustViewModel
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import ch.brickinventoryapp.uishell.auth.AppLocks
import ch.brickinventoryapp.uishell.auth.NoConfirmation
import coil3.ImageLoader
import coil3.intercept.Interceptor
import coil3.request.ErrorResult
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.flowOf
import java.io.IOException

/**
 * The whole app on the sample world: [BrickInventoryRoute] with the activity's ViewModels, every
 * destination's ViewModel from [Examples.World] via `hiltViewModel()`. Signed in on [SERVER].
 * Tests drive it like a user, through the bar and the rows.
 */
class TestApp(
    texts: Texts = NumbersTexts,
    val images: ImageLoader = noImages(),
    /** Name and parts per set number for the parts list. */
    partLists: (String) -> ResolvedSet = { error("no parts list in this test") },
    /** False: the session has not read the store yet, as in the first frames after a cold start. */
    signedIn: Boolean = true,
) : AutoCloseable {
    val world = Examples.World(texts)
    private val t = world.t

    val activity: ActivityState

    /** The process's share links; a new TestApp is a new process. */
    val shareLinks = ShareLinks()
    val viewModels = ViewModelFactories()

    init {
        if (signedIn) signIn()
        activity = ActivityState(
            app = t.track(AppViewModel(NoSession, t.session, t.viewport, t.scrollMemory, ScaffoldNotices(t.messages, NoOutbox), MandatorySteps(PasswordRequiredState(), SecondFactorState(), NoSession))),
            csvImport = t.track(
                CsvImportViewModel(
                    CsvImportCoordinator(NoCsvImport, NoCsvImport, t.sync), NoCsvImport, texts,
                    t.messages, t.session
                )
            ),
            appearance = t.track(AppearanceViewModel(InMemoryAppearance, t.session, TestAppLanguage) {}),
            trust = t.track(TrustViewModel(testTrustRepository(InMemoryTrust()), {})),
            appLanguage = TestAppLanguage,
            // As on a device whose lock is never confirmed: protected steps do not run.
            stepGuard = NoConfirmation,
            locks = AppLocks(AppLock({ 0L }, NeverLocked)),
            addressRules = NetworkAddressRules,
            shareLinks = shareLinks,
        )
        viewModels.apply {
            put { world.gallery(it) }
            put<EntryViewModel> { world.entry(it) }
            put { world.setDetail(it) }
            put { world.wantedList(it) }
            put { world.parts(it) }
            put { world.figures(it) }
            put<PartListViewModel> { world.buildList(it, partLists) }
            put { world.setBuildList(it, partLists) }
            put { world.finances(it) }
            put<VoucherViewModel> { world.vouchers(it) }
            put<SettingsViewModel> { world.settings() }
            put<ProfileViewModel> {
                t.track(ProfileViewModel(testAccountRepository(t.api), t.messages, t.session, NoSession, testPasskeyOrigin()))
            }
            put<DevicesViewModel> {
                t.track(
                    DevicesViewModel(testAccountRepository(t.api), t.messages, NoSession, RequestBinding.NONE)
                )
            }
            put<SecondFactorViewModel> {
                t.track(SecondFactorViewModel(testAccountRepository(t.api), t.messages, t.session, testPasskeyOrigin()))
            }
            put<PasskeysViewModel> {
                t.track(
                    PasskeysViewModel(testAccountRepository(t.api), t.messages, t.session, testPasskeyOrigin())
                )
            }
            put<AccountDesignViewModel> { t.track(AccountDesignViewModel(testAccountRepository(t.api), t.session)) }
            put<CrashReportViewModel> { t.track(CrashReportViewModel(CrashReports.None, t.io)) }
            put<PurchasesViewModel> { world.purchases() }
            // More asks whether the device holds received shares; the sample device holds none.
            put { ReceivedViewModel(NoShares, t.deletions) }
            put<TrashViewModel> {
                t.track(
                    TrashViewModel(
                        testTrashRepository(t.api),
                        t.sync,
                        t.messages,
                        testAccountRepository(t.api),
                        t.session,
                        testPasskeyOrigin(),
                    )
                )
            }
        }
    }

    /** The store has been read: signed in on [SERVER]. */
    fun signIn() = t.session.loginChanged(SERVER, true)

    /** Draws the app in [compose]'s activity; the destinations find their ViewModels there. */
    fun show(compose: AndroidComposeTestRule<*, HiltTestActivity>) {
        compose.activity.viewModels = viewModels
        compose.setContent { Themed { BrickInventoryRoute(activity, images) } }
    }

    /** The app's surroundings: the theme. */
    @Composable
    fun Themed(content: @Composable () -> Unit) {
        BrickInventoryManagerTheme(theme = Design.CLASSIC, content = content)
    }

    override fun close() = world.close()

    companion object {
        const val SERVER = "https://nas.example"

        /** Every image fails at once: no network, and the tiles show their placeholder. */
        fun noImages(ctx: Context = ApplicationProvider.getApplicationContext()): ImageLoader =
            ImageLoader.Builder(ctx).components {
                add(Interceptor { chain -> ErrorResult(null, chain.request, IOException("no images in the test")) })
            }.coroutineContext(Dispatchers.Main.immediate).interceptorCoroutineContext(Dispatchers.Main.immediate).build()
    }
}

private object NoSession : SessionRepository {
    override fun launch() = Unit
    override fun logout(guestShares: GuestShares, unsent: UnsentEdits): Job = Job().apply { complete() }
    override suspend fun signIn(step: suspend () -> Unit) = step()
    override fun secondFactorConfigured() = Unit
    override fun loadSettings() = Unit
    override fun loadMembers() = Unit
    override fun fetchStorageLocations() = Unit
}

private object NoOutbox : OutboxNotifier {
    override val pending: StateFlow<Int> = MutableStateFlow(0)
    override fun launch(scope: CoroutineScope) = Unit
    override val waiting: Flow<List<OutboxState.WaitingChange>> = flowOf(emptyList())
    override suspend fun sendNow() = true
    override suspend fun discard(id: Long) = false
    override val held: Flow<List<OutboxState.HeldChange>> = flowOf(emptyList())
    override suspend fun resend(id: Long) = false
    override suspend fun dropHeld(id: Long) = false
}

private object NoCsvImport : CsvImportRepository, CsvImportRunner {
    override fun observe(): Flow<CsvImportStatusView> = emptyFlow()
    override suspend fun cancel(): Outcome<Unit> = Outcome.Success(Unit)
    override fun start() = Unit
    override fun stop() = Unit
}

private object InMemoryAppearance : AppearanceStore {
    override fun rememberedDesign() = Design.CLASSIC
    override fun brightness() = "system"
    override fun applyBrightness(choice: String) = Unit
    override fun systemColors() = false
    override fun applySystemColors(on: Boolean) = Unit
    override fun hidePreview() = false
    override fun applyPreviewHidden(on: Boolean) = Unit
    override fun showWidgetValues() = false
    override fun showSetWidgetValues(on: Boolean) = Unit
    override suspend fun saveLanguage(lang: String) = Unit
}

private class InMemoryTrust : TrustStore {
    private val pins = mutableMapOf<String, String>()
    private var userCa = false
    override fun pin(key: String) = pins[key]
    override fun rememberPin(key: String, fingerprint: String) { pins[key] = fingerprint }
    override fun userCaAllowed() = userCa
    override fun setUserCa(on: Boolean) { userCa = on }
}

/** An app lock that is off: nothing stored, never locked. */
private object NeverLocked : AppLock.Store {
    override fun minutes() = 0
    override fun setMinutes(minutes: Int) = Unit
    override fun backgroundSince(): Long? = null
    override fun rememberBackground(since: Long?) = Unit
    override fun backgroundStart(): Int? = null
    override fun rememberBackgroundStart(start: Int?) = Unit
    override fun locked() = false
    override fun setLocked(on: Boolean) = Unit
}
