package ch.brickinventoryapp.app

import androidx.lifecycle.SavedStateHandle
import ch.brickinventoryapp.collection.ui.viewmodel.GalleryFigures
import ch.brickinventoryapp.collection.ui.viewmodel.GalleryViewModel
import ch.brickinventoryapp.data.testing.PathServer
import ch.brickinventoryapp.data.testing.testFinancesRepository
import ch.brickinventoryapp.data.testing.testPartsRepository
import ch.brickinventoryapp.data.testing.testSetsRepository
import ch.brickinventoryapp.data.testing.text
import ch.brickinventoryapp.dataapi.message.MessageChannel
import ch.brickinventoryapp.parts.ui.viewmodel.PartsViewModel
import ch.brickinventoryapp.state.testing.TestServices
import ch.brickinventoryapp.testing.Sources
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import javax.inject.Singleton

/**
 * There is exactly ONE path to the snackbar.
 *
 * ── The error this rule prevents ─────────────────────────────────────────────
 * The snackbar has one place on the screen, it is collected in
 * ONE place (AppNavigation.kt). If a ViewModel creates its own flow,
 * it ends nowhere — unless someone builds a forwarding into EVERY place where
 * this ViewModel is used:
 *
 *     val catalogMessage by catalog.snackbar.collectAsStateWithLifecycle()
 *     LaunchedEffect(katMeldung) {
 *         catalogMessage?.let { vm.showSnackbar(it); catalog.snackbarRead() }
 *     }
 *
 * Exactly that stood TWICE in CatalogGraph.kt. And that is the dangerous part:
 * whoever adds a third destination and forgets the block gets no error.
 *
 * That is at the same time the bill for the ViewModel split, made visible: every
 * extracted ViewModel would otherwise bring another channel along.
 *
 * Sub-steps 3 and 4 run executed (channel, reflection, two ViewModels
 * against a PathServer without network); 1 and 2 are structure across all files.
 *
 * Counter-checks (measured 29.10.2026: c, d, e; the others earlier, via the
 * stand-in script in the tools folder):
 *   a) in CatalogViewModel again `private val _snackbar = MutableStateFlow<String?>(null)`
 *      inserted → sub-step 1 red.
 *   b) the forwarding block in CatalogGraph.kt inserted again
 *      → sub-step 2 red.
 *   c) in MessageChannel.show() a second, own MutableStateFlow
 *      written → sub-step 3 red, plus “two areas …”.
 *   d) `@Singleton` removed from MessageChannel.kt → sub-step 3 red. That is
 *      the quietest of the four cases: without the annotation every ViewModel
 *      would get its own instance, and then there would again be as many channels as
 *      ViewModels — only one would see it nowhere in the source.
 *   e) in AppMessages show() into an own MutableStateFlow →
 *      sub-step 4 red and “two areas report into the same channel“.
 * The queue itself is checked by MessageQueueTest (core-data).
 */
@OptIn(ExperimentalCoroutinesApi::class)
class MessageChannelTest {

    /** All Kotlin files of the app without comments. */
    private fun allWithoutComments(): List<Pair<String, String>> =
        Sources.all().map { it.name to Sources.withoutComments(it.readText()) }

    @Test
    fun `only the message channel holds a snackbar flow`() {
        // A `MutableStateFlow<String?>` under a name that sounds like a message
        // is a second channel — no matter what it is called.
        val hits = allWithoutComments().filter { (name, s) ->
            name != "MessageChannel.kt" &&
                Regex("""val\s+_?\w*(snack|message)\w*\s*(:[^=]+)?=\s*MutableStateFlow<String\?>""",
                      RegexOption.IGNORE_CASE).containsMatchIn(s)
        }.map { it.first }

        assert(hits.isEmpty()) {
            "These files create their own snackbar flow: ${hits.joinToString()}.\n" +
                "Only the one from data/MessageChannel.kt is collected — everything else " +
                "endet nirgends, solange niemand es von Hand weiterleitet."
        }
    }

    @Test
    fun `nobody forwards messages from ViewModel to ViewModel`() {
        // The block that should no longer exist. Searched is the EFFECT
        // (a foreign flow is collected and handed to showSnackbar),
        // not the wording of back then.
        val hits = allWithoutComments().filter { (name, s) ->
            name != "AppNavigation.kt" &&
                Regex("""\w+\.snackbar\.collectAsState""").containsMatchIn(s)
        }.map { it.first }

        assert(hits.isEmpty()) {
            "These files collect a snackbar flow although the " +
                "AppNavigation.kt tut: ${hits.joinToString()}.\n" +
                "A second collecting point means: whether a message arrives depends " +
                "on which screen happens to be open."
        }
    }

    @Test
    fun `the channel is writable and readable from outside`() {
        // Without that no ViewModel can use it — and the first one that
        // tries builds its own again.
        val channel = MessageChannel()
        channel.show("gespeichert")
        assertEquals("AppNavigation.kt collects the read-only view", "gespeichert", channel.text)
        channel.acknowledge()
        assertEquals(null, channel.text)
        // Hilt builds it in LocalModule (internal to core-data), hence by name.
        val provider = Class.forName("ch.brickinventoryapp.data.di.LocalModule\$Companion").getMethod("messages")
        assertTrue("Without @Singleton every ViewModel would get its own instance — then there are " +
            "again as many channels as ViewModels, only invisible",
            provider.isAnnotationPresent(Singleton::class.java))
    }

    @Test
    fun `all ViewModels use the same channel`() {
        // A ViewModel that produces messages but does not know the channel
        // has either its own (sub-step 1 catches that) or no
        // way out at all. Both are an error.
        val writer = allWithoutComments().filter { (name, s) ->
            name.endsWith("ViewModel.kt") && Regex("""\bzeigeMeldung\(|\bmessages\.show\(""").containsMatchIn(s)
        }
        assert(writer.isNotEmpty()) { "No ViewModel writes messages — pattern outdated?" }
        // The area ViewModels get it as Meldungen (AreaHelpers.kt).
        val helper = allWithoutComments().single { it.first == "AreaHelpers.kt" }.second
        assert(helper.contains("override fun show(text: String?) = channel.show(text)")) {
            "messages are no longer passed on into the app's channel"
        }
        val withoutChannel = writer.filter { (_, s) ->
            !s.contains("MessageChannel") && !s.contains("messages: Messages")
        }.map { it.first }
        assert(withoutChannel.isEmpty()) {
            "These ViewModels report but do not fetch the channel: " +
                withoutChannel.joinToString()
        }
    }

    /** Two areas, one channel: what they report stands where AppNavigation.kt reads. */
    @Test
    fun `two areas report into the same channel`() {
        Dispatchers.setMain(UnconfinedTestDispatcher())
        val paths = PathServer()
        paths.codes["/api/v2/sets/75192-1"] = 500
        paths.codes["/api/v2/parts/3001/5/color"] = 500
        val t = TestServices(paths.onTick(), io = Dispatchers.Main)
        try {
            val gallery = t.track(GalleryViewModel(t.area(), t.scrollMemory, testSetsRepository(t.api),
                t.accountView, GalleryFigures(testFinancesRepository(t.api), t.changes), SavedStateHandle()))
            gallery.deleteSet("75192-1")
            assertTrue("message of the gallery", t.messages.text != null)
            t.messages.acknowledge()
            val parts = t.track(PartsViewModel(t.area(), t.changes, t.scrollMemory, testPartsRepository(t.api), t.accountView, SavedStateHandle()))
            parts.setPartColor("3001", 5, 11)
            assertTrue("message of the parts", t.messages.text != null)
        } finally {
            t.cleanUp()
            Dispatchers.resetMain()
            paths.server.shutdown()
        }
    }
}
