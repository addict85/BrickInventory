package ch.brickinventoryapp.account

import android.content.Context
import android.content.res.Configuration
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextReplacement
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.account.ui.screens.PriceAlertsRoute
import ch.brickinventoryapp.account.ui.viewmodel.SettingsViewModel
import ch.brickinventoryapp.datacollection.account.testing.testAccountRepository
import ch.brickinventoryapp.datacollection.parts.testing.testPartsRepository
import ch.brickinventoryapp.dataremote.testing.text
import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.util.resolveThumbUrl
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.testing.ContextTexts
import ch.brickinventoryapp.ui.testing.createComposeRule
import ch.brickinventoryapp.ui.testing.driveUntil
import ch.brickinventoryapp.ui.theme.BrickInventoryManagerTheme
import ch.brickinventoryapp.ui.util.fmtMoney
import coil3.ImageLoader
import coil3.intercept.Interceptor
import coil3.request.ErrorResult
import kotlinx.coroutines.Dispatchers
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.IOException
import java.util.Locale

/**
 * The price alert overview under “More”, drawn against the test server: it fetches its
 * alerts itself, changes and deletes via the set's route and deletes only once its undo
 * message ends without „Rückgängig“. A row opens its set only if it is in the collection, and the
 * state stands as a word, not only as a color — in both languages.
 *
 * Counter-checks (measured red as patches, Robolectric, in CI):
 *   price-alarm-does-not-load         the overview without its refresh on observing → red “the overview fetches …”
 *   price-alarm-deletes-immediately      the trash can deletes without confirmation → red “the overview fetches …”
 * Counter-checks (measured 22.12.2026, each alone):
 *   D  AlertCreate's button without checks.submit() → red “creating with a missing field …” (PUT sent)
 *   F  the threshold field filled although the alert's currency is another one (`val foreign = false`) → red “an
 *      amount in another currency …” (CHF 750 goes out and is stored as EUR 750)
 *   G  onDone() of createAlert before the answer → red “a refused alert stays …”
 *
 * Counter-checks (not measured):
 *   A  markAlertForDeletion calls deleteAlert directly → red “the overview fetches …” (DELETE before the message ends)
 *   B  withoutAlert returns the overview unchanged → red “undo brings …” (row still there while marked)
 *   C  UndoMessage's onUndo wired to execute → red “undo brings …” (DELETE after „Rückgängig“)
 *   E  the threshold field without checked() → red “… the focus goes to the threshold”
 *   price-alarm-row-always-open   every row clickable → red “a row opens …”
 *   price-alarm-state-equal      the badge always says „Aktiv“ → red “a row opens …”
 *   price-alarm-texts-equal        alerts_fired equal to alerts_armed (de) → red “the two states …”
 * Counter-checks (run here): FinanceImage removed from the row → red “a row shows the set's preview …”;
 * “Done” without `number != a.threshold` → red “Done saves only a changed threshold”.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = "de-rCH-w411dp-h891dp-port-xxhdpi")
class PriceAlertsDisplayTest {

    @get:Rule
    val compose = createComposeRule()

    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private val before = Locale.getDefault()
    private val world = AccountWorld(ContextTexts(ApplicationProvider.getApplicationContext()))

    init { Locale.setDefault(Locale.forLanguageTag("de-CH")) }

    @After
    fun tearDown() {
        Locale.setDefault(before)
        world.close()
    }

    private var alerts = """{"success":true,"alerts":[
        {"set_number":"75192-1","condition":"N","direction":"below","threshold":750.0,"currency_code":"CHF",
         "name":"Millennium Falcon","image_local":"/beispiel/set1_thumb.png","owns":true,"triggered":false},
        {"set_number":"10179-1","condition":"N","direction":"below","threshold":900.0,"currency_code":"CHF",
         "name":"Ultimate Falcon","owns":false,"triggered":true}]}"""

    private fun settings() = world.t.track(
        SettingsViewModel(
            world.t.area(),
            world.t.sync,
            testAccountRepository(world.t.api),
            world.t.alerts(),
            testPartsRepository(world.t.api)
        )
    )

    /** Shows the overview and waits until it has fetched its alerts; [opened] collects clicks on sets. */
    private fun show(
        opened: MutableList<String> = mutableListOf(),
        images: ImageLoader = ImageLoader.Builder(ctx).build(),
        server: String = "",
        host: SnackbarHostState = SnackbarHostState(),
    ): SettingsViewModel {
        world.paths.responses["/api/v2/alerts"] = alerts
        world.paths.responses["/api/v2/sets/75192-1/alert"] = """{"success":true}"""
        val vm = settings()
        compose.setContent {
            BrickInventoryManagerTheme(theme = Design.CLASSIC) {
                Surface(color = MaterialTheme.colorScheme.background) {
                    PriceAlertsRoute(
                        vm = vm,
                        imageLoader = images,
                        serverUrl = server,
                        snackbarHostState = host,
                        onSetClick = { opened += it },
                        onBack = {},
                        reportToggle = {}
                    )
                }
            }
        }
        wait("alerts") { vm.alertOverview.value.loaded }
        return vm
    }

    private fun wait(name: String, done: () -> Boolean) {
        driveUntil(name, ready = done)
        compose.waitForIdle()
    }

    private fun requests(method: String) = world.paths.requests.toList().filter { it.startsWith("$method ") }

    /** Counter-check: bricklink_access read as false when missing → red “older server”; ignored → red “no access”. */
    @Test
    fun `without BrickLink access the page says why no alert fires and offers no new one`() {
        alerts = alerts.replace(""""alerts":""", """"bricklink_access":false,"alerts":""")
        val vm = show()
        compose.onNodeWithText(ctx.getString(R.string.alerts_no_access)).assertExists("no access")
        compose.onNodeWithText(ctx.getString(R.string.alerts_create)).assertDoesNotExist()
        compose.onNodeWithText(ctx.getString(R.string.alerts_waiting)).assertExists("the untriggered one waits")
        compose.onNodeWithText(ctx.getString(R.string.alerts_armed)).assertDoesNotExist()

        world.paths.responses["/api/v2/alerts"] = alerts.replace(""""bricklink_access":false,""", "")
        vm.loadAlertOverview()
        wait("older server") { vm.alertOverview.value.marketPricesArrive }
        compose.onNodeWithText(ctx.getString(R.string.alerts_create)).assertExists("older server")
        compose.onNodeWithText(ctx.getString(R.string.alerts_no_access)).assertDoesNotExist()
    }

    @Test
    fun `the overview fetches its alerts, changes and deletes via the set, deletes only when the undo message ends`() {
        val host = SnackbarHostState()
        show(host = host)
        assertEquals(listOf("GET /api/v2/alerts"), requests("GET").filter { "alerts" in it })

        compose.onAllNodesWithText(ctx.getString(R.string.detail_alert_chip_above))[0].performClick()
        wait("direction") { requests("PUT").isNotEmpty() }
        assertTrue(requests("PUT").toString(), requests("PUT").single().startsWith("PUT /api/v2/sets/75192-1/alert"))

        compose.onNodeWithContentDescription(ctx.getString(R.string.alerts_delete_for, "Millennium Falcon")).performClick()
        compose.waitForIdle()
        assertEquals("a tap on the bin already deletes", emptyList<String>(), requests("DELETE"))
        compose.onNodeWithText(ctx.getString(R.string.alerts_deleted, "Millennium Falcon")).fetchSemanticsNode()
        host.currentSnackbarData?.dismiss()
        // The snackbar's end reaches UndoMessage on the composition's clock, not on the main looper alone.
        compose.waitForIdle()
        wait("delete") { requests("DELETE").isNotEmpty() }
        assertTrue(requests("DELETE").single().startsWith("DELETE /api/v2/sets/75192-1/alert"))
    }

    @Test
    fun `a row opens its set only if it is in the collection, and names its state in words`() {
        val opened = mutableListOf<String>()
        show(opened)
        compose.onNodeWithContentDescription("Millennium Falcon", useUnmergedTree = true).fetchSemanticsNode()

        compose.onNodeWithText("Millennium Falcon", useUnmergedTree = true).performClick()
        compose.onNodeWithText("Ultimate Falcon", useUnmergedTree = true).performClick()
        compose.waitForIdle()
        assertEquals("only the set from the collection opens", listOf("75192-1"), opened)

        compose.onNodeWithText(ctx.getString(R.string.alerts_armed), useUnmergedTree = true).fetchSemanticsNode()
        compose.onNodeWithText(ctx.getString(R.string.alerts_fired), useUnmergedTree = true).fetchSemanticsNode()
    }

    @Test
    fun `the two states say in both languages without color and symbol what applies`() {
        for (language in listOf("de", "en")) {
            val c = ctx.createConfigurationContext(
                Configuration(ctx.resources.configuration).apply { setLocale(Locale.forLanguageTag(language)) }
            )
            val active = c.getString(R.string.alerts_armed)
            val triggered = c.getString(R.string.alerts_fired)
            assertNotEquals("both states are called the same in $language", active.lowercase(), triggered.lowercase())
            for (t in listOf(active, triggered)) {
                assertTrue("“$t” ($language) carries a symbol character", t.none { it in '■'..'◿' })
                assertTrue("“$t” ($language) is not a word", t.count { it.isLetter() } >= 4)
            }
            val explanation = c.getString(R.string.detail_alert_fired)
            assertTrue("“$explanation” ($language) does not explain what happens next", explanation.trim().contains(' '))
        }
    }

    @Test
    fun `a row shows the set's preview from the server like the finances`() {
        val asked = mutableListOf<String>()
        val images = ImageLoader.Builder(ctx).components {
            add(
                Interceptor { chain ->
                    asked += chain.request.data.toString()
                    ErrorResult(null, chain.request, IOException("test"))
                }
            )
        }.coroutineContext(Dispatchers.Main.immediate).interceptorCoroutineContext(Dispatchers.Main.immediate).build()
        show(images = images, server = "http://nas:3000")
        wait("image") { asked.isNotEmpty() }
        assertTrue("asked for $asked", resolveThumbUrl("http://nas:3000", "/beispiel/set1_thumb.png", null) in asked)
    }

    @Test
    fun `Done saves only a changed threshold`() {
        show()
        val field = compose.onAllNodes(hasSetTextAction())[0]
        field.performImeAction()
        wait("done") { true }
        assertEquals("an unchanged threshold was sent", emptyList<String>(), requests("PUT"))
        field.performTextReplacement("700")
        field.performImeAction()
        wait("saved") { requests("PUT").isNotEmpty() }
    }

    @Test
    fun `undo brings the deleted alert back and sends nothing`() {
        show()
        compose.onNodeWithContentDescription(ctx.getString(R.string.alerts_delete_for, "Millennium Falcon")).performClick()
        compose.waitForIdle()
        compose.onAllNodesWithText("Millennium Falcon").assertCountEquals(0)
        compose.onNodeWithText(ctx.getString(R.string.common_undo)).performClick()
        wait("undo") { compose.onAllNodesWithText("Millennium Falcon").fetchSemanticsNodes().isNotEmpty() }
        assertEquals("undo still deleted", emptyList<String>(), requests("DELETE"))
    }

    @Test
    fun `creating with a missing field sends nothing, marks it and puts the focus there`() {
        show()
        // The create form stands last; the rows above carry threshold fields of their own.
        fun field(label: Int) = compose.onAllNodes(hasSetTextAction() and hasText(ctx.getString(label))).let { all ->
            all[all.fetchSemanticsNodes().size - 1]
        }
        field(R.string.gallery_set_number).performTextReplacement("10294")
        compose.onNode(hasText(ctx.getString(R.string.alerts_create)) and hasClickAction()).performScrollTo().performClick()
        compose.waitForIdle()
        field(R.string.alerts_threshold).assertIsFocused()
        val error = field(R.string.alerts_threshold).fetchSemanticsNode().config.getOrNull(SemanticsProperties.Error)
        assertEquals("the error is in the semantics", ctx.getString(R.string.alerts_threshold_missing), error)
        assertEquals("nothing created", emptyList<String>(), requests("PUT"))
    }

    /** The request names no currency and the server reads the account's: an old amount must never go out by itself. */
    @Test
    fun `an amount in another currency is shown beside an empty field and never sent as the account's`() {
        world.t.session.settingsSaved(CurrencyCode.EUR, Condition.NEW)
        show()
        val field = compose.onAllNodes(hasSetTextAction())[0]
        assertEquals("the old amount does not stand as EUR", "", field.fetchSemanticsNode().config[SemanticsProperties.EditableText].text)
        compose.onAllNodesWithText(fmtMoney(750.0, CurrencyCode.CHF), substring = true)[0].assertExists()

        compose.onAllNodesWithText(ctx.getString(R.string.detail_alert_chip_above))[0].performClick()
        field.performImeAction()
        compose.waitForIdle()
        assertEquals("the old amount went out in the new currency", emptyList<String>(), requests("PUT"))

        field.performTextReplacement("700")
        field.performImeAction()
        wait("new amount") { requests("PUT").isNotEmpty() }
        val sent = JSONObject(world.paths.bodyBytes[world.paths.requests.indexOfFirst { it.startsWith("PUT ") }])
        assertEquals(700.0, sent.getDouble("threshold"), 0.0)
        assertEquals("the direction chosen before goes along", "above", sent.getString("direction"))
    }

    @Test
    fun `a refused alert stays in the create form, a taken one empties it, and the amount names its currency`() {
        val vm = show()
        world.paths.codes["/api/v2/sets/10294-1/alert"] = 404
        fun field(label: Int) = compose.onAllNodes(hasSetTextAction() and hasText(ctx.getString(label))).let { all ->
            all[all.fetchSemanticsNodes().size - 1]
        }
        fun number() = field(R.string.gallery_set_number).fetchSemanticsNode().config[SemanticsProperties.EditableText].text
        fun create(sent: Int) {
            compose.onNode(hasText(ctx.getString(R.string.alerts_create)) and hasClickAction()).performScrollTo().performClick()
            wait("sent") { requests("PUT").size == sent }
        }
        field(R.string.gallery_set_number).performTextReplacement("10294")
        field(R.string.alerts_threshold).performTextReplacement("80")
        field(R.string.alerts_threshold).assertTextContains("CHF", substring = true)
        create(1)
        wait("refused") { world.t.messages.text != null }
        assertEquals("refused: still there to be corrected", "10294", number())

        world.paths.codes.remove("/api/v2/sets/10294-1/alert")
        world.paths.responses["/api/v2/sets/10294-1/alert"] = """{"success":true}"""
        create(2)
        wait("taken") { vm.alertOverview.value.created == 1 }
        assertEquals("taken: empty for the next one", "", number())
    }
}
