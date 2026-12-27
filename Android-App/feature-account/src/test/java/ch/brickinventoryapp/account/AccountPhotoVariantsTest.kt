package ch.brickinventoryapp.account

import android.content.Context
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.account.ui.AccountTarget
import ch.brickinventoryapp.account.ui.AccountUiState
import ch.brickinventoryapp.account.ui.CsvUploadUiState
import ch.brickinventoryapp.account.ui.DesignChoice
import ch.brickinventoryapp.account.ui.SecondFactorUiState
import ch.brickinventoryapp.account.ui.TrashUiState
import ch.brickinventoryapp.account.ui.screens.AccountDeletionRoute
import ch.brickinventoryapp.account.ui.screens.AccountDevicesRoute
import ch.brickinventoryapp.account.ui.screens.AccountRoute
import ch.brickinventoryapp.account.ui.screens.AccountSecurityRoute
import ch.brickinventoryapp.account.ui.screens.CsvImportCard
import ch.brickinventoryapp.account.ui.screens.CsvImportRoute
import ch.brickinventoryapp.account.ui.screens.DeleteAllDataCard
import ch.brickinventoryapp.account.ui.screens.HouseholdRoute
import ch.brickinventoryapp.account.ui.screens.LocationsRoute
import ch.brickinventoryapp.account.ui.screens.PriceAlarmsRoute
import ch.brickinventoryapp.account.ui.screens.SecondFactorRequiredMask
import ch.brickinventoryapp.account.ui.screens.SettingsExits
import ch.brickinventoryapp.account.ui.screens.SettingsScreen
import ch.brickinventoryapp.account.ui.screens.SettingsState
import ch.brickinventoryapp.account.ui.screens.StartPasswordMask
import ch.brickinventoryapp.account.ui.screens.TrashPage
import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.model.domain.CsvFailedRowView
import ch.brickinventoryapp.model.domain.CsvImportKind
import ch.brickinventoryapp.model.domain.CsvResultView
import ch.brickinventoryapp.model.domain.ItemKind
import ch.brickinventoryapp.model.domain.TrashItemView
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.session.AppUiState
import ch.brickinventoryapp.state.testing.ContextTexts
import ch.brickinventoryapp.state.testing.shown
import ch.brickinventoryapp.state.ui.viewmodel.AppearanceActions
import ch.brickinventoryapp.ui.testing.PhotoStudio
import ch.brickinventoryapp.ui.testing.PhotoStudio.Companion.ENGLISH
import ch.brickinventoryapp.ui.testing.PhotoStudio.Companion.level
import ch.brickinventoryapp.ui.testing.SampleImages
import ch.brickinventoryapp.ui.testing.createComposeRule
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.uistate.Load
import org.junit.After
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.GraphicsMode
import java.time.Instant
import java.util.Locale

/**
 * The settings and their subpages: storage locations, household and its invitation, CSV import,
 * account with devices and second factor, price alerts, each with empty and error state where
 * there is one, and the mandatory forms at 200 %.
 *
 * Counter-check:
 *   A  AccountDevicesRoute without its card → red “accountDevicesLight” (nothing to scroll to).
 * Counter-check: a colour changed in Theme.kt → verifyRoborazziDebug red (measured on LoginPhotoGridTest).
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AccountPhotoVariantsTest {

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private val world = AccountWorld(ContextTexts(ctx))
    private val studio = PhotoStudio(compose, world::settle)
    private val images = SampleImages.loader(ctx)
    private val before = Locale.getDefault()

    @After
    fun tearDown() {
        Locale.setDefault(before)
        world.close()
    }

    @Test fun storageLocations() = locationsPhoto("storage-locations", 1f)

    @Test fun storageLocationsDark() = locationsPhoto("storage-locations", 1f, dark = true)

    @Test fun locationsFont200() = locationsPhoto("storage-locations-font200", 2f)

    private fun locationsPhoto(name: String, font: Float, dark: Boolean = false) {
        world.paths.responses["/api/v2/storage/locations"] = """{"success":true,"locations":[
            {"id":3,"name":"Keller"},{"id":4,"name":"Estrich"},{"id":5,"name":"Regal Wohnzimmer"}]}"""
        world.paths.responses["/api/v2/storage"] = """{"success":true,"locations":[
            {"location":"Keller","sets":3,"parts":12,"minifigs":2},{"location":"Regal Wohnzimmer","sets":1,"parts":0,"minifigs":0}]}"""
        // Load before showing: show() waits for the data before setContent.
        val vm = world.settings().also { it.loadOwnLocations() }
        studio.show(
            name,
            dark = dark,
            font = font,
            ready = { vm.storageState.value.own.size == 3 && vm.storageState.value.occupancy != null },
            condition = { vm.storageState.value }
        ) {
            LocationsRoute(vm, remember { SnackbarHostState() }, onBack = {})
        }
        studio.pause()
        studio.photo(name, dark = dark)
    }

    private fun csvImportPhoto(dark: Boolean, device: String) {
        val vm = world.csvUpload()
        studio.show("csv-import", dark = dark, device = device) {
            CsvImportRoute(vm, remember { SnackbarHostState() }, onBack = {})
        }
        studio.pause()
        studio.photo("csv-import", dark = dark, device = device)
    }

    @Test fun csvImport() = csvImportPhoto(false, "phone")

    @Test fun csvImportDark() = csvImportPhoto(true, "phone")

    @Test fun csvImportTablet() = csvImportPhoto(false, "tablet")

    /** After an import: the counts, the refused rows by number and reason, and the file to fix them. */
    @Test
    fun csvImportResult() {
        val failed = listOf(
            CsvFailedRowView(4, "abc", "Das ist keine Setnummer"),
            CsvFailedRowView(5, "10312-1", "Menge „x“ ungültig"),
            CsvFailedRowView(7, "", "Keine Setnummer"),
        )
        val state = CsvUploadUiState(kind = CsvImportKind.SETS, outcome = CsvResultView(8, 4, 1, 3, failed))
        studio.show("csv-import-result") {
            Column(
                Modifier.verticalScroll(rememberScrollState()).padding(Spacing.large),
                verticalArrangement = Arrangement.spacedBy(Spacing.medium)
            ) {
                CsvImportCard(state, onFile = { _, _ -> }, onClose = {})
            }
        }
        studio.pause()
        studio.photo("csv-import-result")
    }

    private fun trashPhoto(device: String) {
        val entries = listOf(
            TrashItemView(5, ItemKind.SET, "75192-1", "Millennium Falcon", 1, Instant.parse("2026-12-20T10:00:00Z")),
            TrashItemView(7, ItemKind.PART, "3001", "Brick 2 x 4", 12, Instant.parse("2026-12-21T10:00:00Z")),
            TrashItemView(9, ItemKind.FIG, "sw0001a", "Battle Droid", 2, Instant.parse("2026-12-28T10:00:00Z")),
        )
        studio.show("trash", device = device) {
            TrashPage(TrashUiState(fetch = Load.Data(Unit), entries = entries), {}, remember { SnackbarHostState() }, {})
        }
        studio.pause()
        studio.photo("trash", device = device)
    }

    /** de-CH: the deadline in the Swiss date form, not the English one the preview drew. */
    @Test fun trashPhone() = trashPhoto("phone")

    @Test fun trashTablet() = trashPhoto("tablet")

    @Test
    fun household() {
        world.paths.responses["/api/v2/settings/household"] = """{"success":true,"is_main":true,"currency":"CHF",
            "sub_accounts":[{"id":2,"username":"lena"},{"id":3,"username":"tim"}],"open_invites":1}"""
        val vm = world.household().shown { it.householdState }
        studio.show("household", ready = { vm.householdState.value.status != null }, condition = { vm.householdState.value }) {
            HouseholdRoute(vm, remember { SnackbarHostState() }, onBack = {})
        }
        studio.pause()
        studio.photo("household")
    }

    @Test fun householdCode() = householdCodePhoto(false)

    @Test fun householdCodeDark() = householdCodePhoto(true)

    private fun householdCodePhoto(dark: Boolean) {
        world.paths.responses["/api/v2/settings/household"] = """{"success":true,"is_main":true,"currency":"CHF",
            "sub_accounts":[{"id":2,"username":"lena"}],"open_invites":0}"""
        world.paths.responses["/api/v2/settings/household/invite"] = """{"success":true,"code":"K7QF-2M9X","expires_in":86400}"""
        val vm = world.household { FIXED_TIME }.shown { it.householdState }
        studio.show(
            "household-code",
            dark = dark,
            ready = { vm.householdState.value.status != null },
            condition = { vm.householdState.value }
        ) {
            HouseholdRoute(vm, remember { SnackbarHostState() }, onBack = {})
        }
        compose.onNodeWithText(ctx.getString(R.string.household_invite_create)).performScrollTo().performClick()
        world.settle("haushalt-code (Code)", { vm.householdState.value.inviteCode != null }, { vm.householdState.value })
        compose.onNodeWithText(ctx.getString(R.string.household_invite_share)).performScrollTo()
        studio.pause()
        studio.photo("household-code", dark = dark)
    }

    /** Account: profile, design, second factor and two signed-in devices; on request with a requested address. */
    private fun accountPhoto(dark: Boolean, device: String, name: String = "account", emailNew: String? = null) {
        val newValue = emailNew?.let { ""","new_email":"$it"""" } ?: ""
        world.paths.responses["/api/v2/auth/profile"] = """{"success":true,"user":{"id":1,"username":"brickfan",
            "email":"brickfan@example.org","first_name":"Brickfan","last_name":"Muster","email_verified":true$newValue}}"""
        accountResponses()
        val account = world.account()
        studio.show(name, dark = dark, device = device) {
            AccountRoute(
                snackbarHostState = remember { SnackbarHostState() },
                profile = account.profile,
                passkeys = account.passkeys,
                onBack = {}
            )
        }
        studio.pause()
        studio.photo(name, dark = dark, device = device)
    }

    private fun accountResponses() {
        world.paths.responses["/api/v2/auth/second-factor"] = """{"success":true,"active":true,"codes_left":8}"""
        world.paths.responses["/api/v2/settings/theme"] = """{"success":true,"theme":"classic","preset":"classic"}"""
        world.paths.responses["/api/v2/settings/tokens"] = """{"success":true,"tokens":[
            {"token_id":"a1","label":"Pixel 8","created_at":"2026-09-01T10:00:00Z","last_used":"2026-11-02T18:00:00Z","current":true,"scope":"app"},
            {"token_id":"b2","label":"Galaxy Tab","created_at":"2026-06-12T10:00:00Z","last_used":"2026-10-20T08:00:00Z","scope":"app"}]}"""
        world.paths.responses["/api/v2/auth/passkeys"] = """{"success":true,"available":true,"passkeys":[
            {"id":3,"name":"Pixel 8","transports":"internal","created_at":"2026-09-01T10:00:00Z","last_used":"2026-11-02T18:00:00Z"},
            {"id":4,"name":"MacBook","transports":"internal","created_at":"2026-07-15T10:00:00Z","last_used":null}]}"""
    }

    @Test fun accountPhone() = accountPhoto(false, "phone")

    @Test fun accountTabletDark() = accountPhoto(true, "tablet")

    /** The new address waits for its link: the field shows the current one, below it the requested one. */
    @Test fun accountEmailPending() = accountPhoto(false, "phone", "account-email-pending", "brickfan.neu@example.org")

    /** Price alerts: one armed, one already triggered — in the normal case with name and image. */
    private fun priceAlertsPhoto(dark: Boolean, device: String, font: Float = 1f, name: String = "price-alerts") {
        world.paths.responses["/api/v2/alerts"] = """{"success":true,"alerts":[
            {"set_number":"75192-1","condition":"N","direction":"below","threshold":750.0,"currency_code":"CHF",
             "name":"Millennium Falcon","image_local":"/beispiel/set1.png"},
            {"set_number":"10294-1","condition":"N","direction":"above","threshold":440.0,"currency_code":"CHF",
             "triggered":true,"last_triggered_at":"2026-10-30T09:00:00Z","last_price":449.95,
             "name":"Titanic","image_local":"/beispiel/set2.png","owns":false}]}"""
        val vm = world.settings()
        studio.show(name, dark = dark, device = device, font = font) {
            PriceAlarmsRoute(
                vm = vm,
                imageLoader = images,
                serverUrl = "",
                snackbarHostState = remember { SnackbarHostState() },
                onSetClick = {},
                onBack = {},
                reportToggle = {}
            )
        }
        studio.pause()
        studio.photo(name, dark = dark, device = device)
    }

    @Test fun priceAlertsPhone() = priceAlertsPhoto(false, "phone")

    /** The triggered alert at 200 %: badge and last price wrap, no single character on its own. */
    @Test fun priceAlertsFont200() = priceAlertsPhoto(false, "phone", 2f, "price-alerts-font200")

    @Test fun priceAlertsTabletDark() = priceAlertsPhoto(true, "tablet")

    @Test
    fun startPasswordFont200() {
        studio.show("start-password-font200", font = 2.0f) { StartPasswordMask(AccountUiState(), { _, _, _ -> }, {}) }
        studio.photo("start-password-font200")
    }

    @Test
    fun secondFactorFont200() {
        studio.show("second-factor-font200", font = 2.0f) {
            SecondFactorRequiredMask(SecondFactorUiState(active = false), {}, {}, {}, {})
        }
        studio.photo("second-factor-font200")
    }

    /** Step 3: the emergency codes, „Weiter“ only after the check mark. */
    @Test
    fun secondFactorCodes() {
        studio.show("second-factor-codes", dark = true) {
            SecondFactorRequiredMask(
                SecondFactorUiState(
                    active = true,
                    codes = listOf("a1b2-c3d4", "e5f6-g7h8", "i9j0-k1l2", "m3n4-o5p6")
                ),
                {},
                {},
                {},
                {}
            )
        }
        studio.photo("second-factor-codes", dark = true)
    }

    private val noRendering = object : AppearanceActions {
        override fun setLanguage(languageCode: String) = Unit
        override fun setBrightness(choice: String) = Unit
        override fun setSystemColors(on: Boolean) = Unit
        override fun setPreviewHidden(on: Boolean) = Unit
        override fun setWidgetValues(on: Boolean) = Unit
    }

    private val noExits = object : SettingsExits {
        override fun switchServer() = Unit
        override fun setUserCa(on: Boolean) = Unit
        override fun openAccount() = Unit
        override fun chooseDesign(own: Design?) = Unit
    }

    private fun settingsPhoto(
        name: String,
        dark: Boolean,
        device: String,
        font: Float = 1f,
        language: String? = PhotoStudio.GERMAN
    ) {
        val vm = world.settings()
        studio.show(name, dark = dark, device = device, font = font, language = language) {
            SettingsScreen(
                uiState = SettingsState(
                    AppUiState(serverUrl = "https://brick.example.org"),
                    "system",
                    Design.CLASSIC,
                    false,
                    false,
                    false,
                    false,
                    accountDesign = DesignChoice(Design.CLASSIC, Design.CLASSIC, null)
                ),
                actions = vm,
                appearance = noRendering,
                exits = noExits,
                scrollState = rememberScrollState(),
            )
        }
        studio.pause()
        studio.photo(name, dark = dark, device = device)
    }

    @Test fun settingsPhone() = settingsPhoto("settings", false, "phone")

    @Test fun settingsTabletDark() = settingsPhoto("settings", true, "tablet")

    @Test fun settingsFont200() = settingsPhoto("settings-font200", false, "phone", font = 2f)

    @Test fun settingsEnglish() = settingsPhoto("settings-en", false, "phone", language = ENGLISH)

    /**
     * One of the account's [page]s, scrolled to [section]. With [nextCard], to the title of the card below instead:
     * scrolling to a label inside a card stops at the label's own lower edge, so the button
     * frame and the card's padding below it fell off the photo.
     */
    private fun accountSectionPhoto(
        name: String,
        page: AccountTarget,
        section: Int,
        dark: Boolean,
        font: Float,
        nextCard: Int? = null,
    ) {
        world.paths.responses["/api/v2/auth/profile"] = """{"success":true,"user":{"id":1,"username":"brickfan",
            "email":"brickfan@example.org","first_name":"Brickfan","last_name":"Muster","email_verified":true}}"""
        accountResponses()
        val account = world.account()
        val full = level(name, font)
        studio.show(full, dark = dark, font = font) {
            val bar = remember { SnackbarHostState() }
            when (page) {
                AccountTarget.AccountDevices -> AccountDevicesRoute(bar, account.devices) {}
                AccountTarget.AccountSecurity -> AccountSecurityRoute(bar, account.secondFactor, account.passkeys) {}
                else -> AccountDeletionRoute(bar, account.profile, { DeleteAllDataCard(running = false) {} }) {}
            }
        }
        compose.onNodeWithText(ctx.getString(section)).performScrollTo()
        // The section title is drawn in capitals.
        nextCard?.let { compose.onNodeWithText(ctx.getString(it), ignoreCase = true).performScrollTo() }
        studio.pause()
        studio.photo(full, dark = dark)
    }

    @Test fun accountDevicesLight() =
        accountSectionPhoto("account-devices", AccountTarget.AccountDevices, R.string.tokens_reload, false, 1f)

    @Test fun accountDevicesDark() =
        accountSectionPhoto("account-devices", AccountTarget.AccountDevices, R.string.tokens_reload, true, 1f)

    @Test fun accountDevicesFont200() =
        accountSectionPhoto("account-devices", AccountTarget.AccountDevices, R.string.tokens_reload, false, 2f)

    @Test fun accountSecondFactorLight() =
        accountSectionPhoto("account-second-factor", AccountTarget.AccountSecurity, R.string.zf_title, false, 1f)

    @Test fun accountSecondFactorDark() =
        accountSectionPhoto("account-second-factor", AccountTarget.AccountSecurity, R.string.zf_title, true, 1f)

    @Test fun accountSecondFactorFont200() =
        accountSectionPhoto("account-second-factor", AccountTarget.AccountSecurity, R.string.zf_title, false, 2f)

    @Test fun accountPasskeysLight() =
        accountSectionPhoto("account-passkeys", AccountTarget.AccountSecurity, R.string.passkeys_add_in_web, false, 1f)

    @Test fun accountPasskeysDark() =
        accountSectionPhoto("account-passkeys", AccountTarget.AccountSecurity, R.string.passkeys_add_in_web, true, 1f)

    @Test fun accountPasskeysFont200() =
        accountSectionPhoto("account-passkeys", AccountTarget.AccountSecurity, R.string.passkeys_add_in_web, false, 2f)

    @Test fun accountDangerZoneLight() =
        accountSectionPhoto(
            "account-danger-zone",
            AccountTarget.AccountDeletion,
            R.string.data_delete_button,
            false,
            1f,
            R.string.account_delete_title
        )

    @Test fun accountDangerZoneFont200() =
        accountSectionPhoto(
            "account-danger-zone",
            AccountTarget.AccountDeletion,
            R.string.data_delete_button,
            false,
            2f,
            R.string.account_delete_title
        )

    private fun locationsEmptyPhoto(dark: Boolean, font: Float) {
        val name = level("storage-locations-empty", font)
        world.paths.responses["/api/v2/storage/locations"] = """{"success":true,"locations":[]}"""
        val vm = world.settings().also { it.loadOwnLocations() }
        studio.show(name, dark = dark, font = font) { LocationsRoute(vm, remember { SnackbarHostState() }, onBack = {}) }
        studio.pause()
        studio.photo(name, dark = dark)
    }

    @Test fun locationsEmptyLight() = locationsEmptyPhoto(false, 1f)

    @Test fun locationsEmptyDark() = locationsEmptyPhoto(true, 1f)

    @Test fun locationsEmptyFont200() = locationsEmptyPhoto(false, 2f)

    private fun priceAlertsEmptyPhoto(dark: Boolean, font: Float) {
        val name = level("price-alerts-empty", font)
        world.paths.responses["/api/v2/alerts"] = """{"success":true,"alerts":[]}"""
        val vm = world.settings()
        studio.show(name, dark = dark, font = font) {
            PriceAlarmsRoute(
                vm = vm,
                imageLoader = images,
                serverUrl = "",
                snackbarHostState = remember { SnackbarHostState() },
                onSetClick = {},
                onBack = {},
                reportToggle = {}
            )
        }
        studio.pause()
        studio.photo(name, dark = dark)
    }

    @Test fun priceAlertsEmptyLight() = priceAlertsEmptyPhoto(false, 1f)

    @Test fun priceAlertsEmptyDark() = priceAlertsEmptyPhoto(true, 1f)

    @Test fun priceAlertsEmptyFont200() = priceAlertsEmptyPhoto(false, 2f)

    /** A main account without linked accounts and without an open invitation. */
    private fun householdEmptyPhoto(dark: Boolean, font: Float) {
        val name = level("household-empty", font)
        world.paths.responses["/api/v2/settings/household"] = """{"success":true,"is_main":true,"currency":"CHF",
            "sub_accounts":[],"open_invites":0}"""
        val vm = world.household().shown { it.householdState }
        studio.show(
            name,
            dark = dark,
            font = font,
            ready = { vm.householdState.value.status != null },
            condition = { vm.householdState.value }
        ) {
            HouseholdRoute(vm, remember { SnackbarHostState() }, onBack = {})
        }
        studio.pause()
        studio.photo(name, dark = dark)
    }

    @Test fun householdEmptyLight() = householdEmptyPhoto(false, 1f)

    @Test fun householdEmptyDark() = householdEmptyPhoto(true, 1f)

    @Test fun householdEmptyFont200() = householdEmptyPhoto(false, 2f)

    private fun accountErrorPhoto(dark: Boolean, font: Float) {
        val name = level("account-error", font)
        studio.germanBeforeLoading()
        world.paths.codes["/api/v2/auth/profile"] = 500
        val account = world.account()
        studio.show(name, dark = dark, font = font) {
            AccountRoute(
                snackbarHostState = remember { SnackbarHostState() },
                profile = account.profile,
                passkeys = account.passkeys,
                onBack = {}
            )
        }
        studio.pause()
        studio.photo(name, dark = dark)
    }

    @Test fun accountErrorLight() = accountErrorPhoto(false, 1f)

    @Test fun accountErrorDark() = accountErrorPhoto(true, 1f)

    @Test fun accountErrorFont200() = accountErrorPhoto(false, 2f)

    private companion object {
        /** A fixed point in time for images that show a date (5.11.2026, 23:33 UTC). */
        const val FIXED_TIME = 1_793_921_600_000L
    }
}
