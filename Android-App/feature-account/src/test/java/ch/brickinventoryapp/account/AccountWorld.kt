package ch.brickinventoryapp.account

import ch.brickinventoryapp.account.ui.viewmodel.CsvUploadViewModel
import ch.brickinventoryapp.account.ui.viewmodel.DevicesViewModel
import ch.brickinventoryapp.account.ui.viewmodel.HouseholdViewModel
import ch.brickinventoryapp.account.ui.viewmodel.PasskeysViewModel
import ch.brickinventoryapp.account.ui.viewmodel.ProfileViewModel
import ch.brickinventoryapp.account.ui.viewmodel.SecondFactorViewModel
import ch.brickinventoryapp.account.ui.viewmodel.SettingsViewModel
import ch.brickinventoryapp.account.ui.viewmodel.SharesViewModel
import ch.brickinventoryapp.dataapi.session.RequestBinding
import ch.brickinventoryapp.dataapi.share.OwnSharesRepository
import ch.brickinventoryapp.datacollection.account.testing.testAccountRepository
import ch.brickinventoryapp.datacollection.account.testing.testHouseholdRepository
import ch.brickinventoryapp.datacollection.account.testing.testManagementRepository
import ch.brickinventoryapp.datacollection.parts.testing.testPartsRepository
import ch.brickinventoryapp.dataremote.testing.testPasskeyOrigin
import ch.brickinventoryapp.datashare.testing.testOwnSharesRepository
import ch.brickinventoryapp.model.time.Clock
import ch.brickinventoryapp.state.testing.SampleWorld
import ch.brickinventoryapp.state.testing.SessionFake
import ch.brickinventoryapp.state.testing.shown
import ch.brickinventoryapp.state.ui.viewmodel.Texts
import ch.brickinventoryapp.ui.testing.driveUntil

/** The sample world with the ViewModels of settings, account and household, as the app's photos had them. */
internal class AccountWorld(texts: Texts) : SampleWorld(texts) {
    fun settings() = t.track(
        SettingsViewModel(
            t.area(),
            t.sync,
            testAccountRepository(t.api),
            t.alerts(),
            testPartsRepository(t.api)
        )
    ).shown { it.storageState }.shown { it.alarmOverview }

    fun csvUpload() = t.track(CsvUploadViewModel(t.sync, testManagementRepository(t.api), noFiles))

    fun shares(repo: OwnSharesRepository = testOwnSharesRepository(t.api)) =
        t.track(SharesViewModel(repo, t.messages, testAccountRepository(t.api), t.session, testPasskeyOrigin()))

    fun household(clock: Clock = Clock.System) =
        t.track(HouseholdViewModel(t.session, t.filter(), t.sync, testHouseholdRepository(t.api), clock))

    fun account(binding: RequestBinding = RequestBinding.NONE, logins: SessionFake = SessionFake()) = AccountPage(
        t.track(ProfileViewModel(testAccountRepository(t.api), t.messages, t.session, SessionFake(), testPasskeyOrigin())),
        t.track(DevicesViewModel(testAccountRepository(t.api), t.messages, logins, binding)),
        t.track(SecondFactorViewModel(testAccountRepository(t.api), t.messages, t.session, testPasskeyOrigin())),
        t.track(PasskeysViewModel(testAccountRepository(t.api), t.messages, t.session, testPasskeyOrigin())),
    )

    /** Drives the main looper until the world rests: it answers in ticks, the images load there too. */
    fun settle(name: String, ready: () -> Boolean, condition: () -> Any?) =
        driveUntil(name, requests = { paths.requests.size }, condition = condition, ready = ready)
}

/** The account page's ViewModels, one per card, as AccountRoute takes them. */
internal class AccountPage(
    val profile: ProfileViewModel,
    val devices: DevicesViewModel,
    val secondFactor: SecondFactorViewModel,
    val passkeys: PasskeysViewModel,
)
