package ch.brickinventoryapp.state

import androidx.lifecycle.viewModelScope
import ch.brickinventoryapp.dataapi.device.AppearanceStore
import ch.brickinventoryapp.dataapi.language.AppLanguage
import ch.brickinventoryapp.dataremote.testing.StorageSessionStore
import ch.brickinventoryapp.dataremote.testing.TestAppLanguage
import ch.brickinventoryapp.dataremote.testing.testTrustRepository
import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.model.trust.CertificateUnresolved
import ch.brickinventoryapp.model.trust.CodeCheck
import ch.brickinventoryapp.security.CertificateQuestion
import ch.brickinventoryapp.security.TrustStore
import ch.brickinventoryapp.state.session.StoreAccountValues
import ch.brickinventoryapp.state.testing.testSession
import ch.brickinventoryapp.state.ui.viewmodel.AppearanceViewModel
import ch.brickinventoryapp.state.ui.viewmodel.TrustViewModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.cancel
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.test.setMain
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.util.Base64

/**
 * AppearanceViewModel and TrustViewModel put to the test, with in-memory stores
 * instead of the DataStore files and in virtual time.
 *
 * Counter-checks:
 *   theme-set-late        StoreAccountValues starts with the default instead of the remembered theme → red “the state is born with the remembered design”
 *   widget-not-triggered    `widget.refresh()` removed → red “a choice is remembered …”
 *   trust-without-discard       after trustCertificate() no `drop.discard()` → red “a confirmed first contact …”
 *   unknown-ca-without-typing in CertificateQuestion.confirm() the typing-in requirement removed → red “without a known CA …”
 *   (run locally) confirmByCode() adopts the pin whatever check() says → red „only a scanned code …“
 *   sign-in-leaf-trusts-any        the sign-in code's leaf counts without the comparison → red „… by the server's own key“
 *   certificate-code-without-discard trustByCode() without `drop.discard()` → red „only a scanned code …“
 *   language-not-applied  setLanguage() without `appLanguage.applyLanguage(…)` → red „a language choice is stored …“
 */
@OptIn(ExperimentalCoroutinesApi::class)
class RenderingAndTrustTest {

    private val tick = StandardTestDispatcher()

    @Before fun setUp() = Dispatchers.setMain(tick)

    @After fun ab() = Dispatchers.resetMain()

    private class StorageRendering : AppearanceStore {
        var design = Design.CLASSIC
        var light = "system"
        var colors = false
        var hide = true
        var widget = false
        var language = ""
        override fun rememberedDesign() = design
        override fun brightness() = light
        override fun applyBrightness(choice: String) { light = choice }
        override fun systemColors() = colors
        override fun applySystemColors(on: Boolean) { colors = on }
        override fun hidePreview() = hide
        override fun applyPreviewHidden(on: Boolean) { hide = on }
        override fun showWidgetValues() = widget
        override fun showSetWidgetValues(on: Boolean) { widget = on }
        override suspend fun saveLanguage(lang: String) { language = lang }
    }

    /** Records what the ViewModel applies; AppCompat itself is not the subject here. */
    private class RecordingLanguage : AppLanguage {
        val applied = mutableListOf<String>()
        override fun applyLanguage(languageCode: String) { applied += languageCode }
    }

    @Test
    fun `a language choice is stored and applied through the injected app language`() = runTest(tick) {
        val store = StorageRendering()
        val language = RecordingLanguage()
        val vm = AppearanceViewModel(store, testSession(), language) {}
        vm.setLanguage("en")
        advanceUntilIdle()
        assertEquals("en", store.language)
        assertEquals(listOf("en"), language.applied)
        vm.viewModelScope.cancel()
    }

    private class StorageTrust : TrustStore {
        val pins = mutableMapOf<String, String>()
        var caOn = false
        override fun pin(key: String) = pins[key]
        override fun rememberPin(key: String, fingerprint: String) { pins[key] = fingerprint }
        override fun userCaAllowed() = caOn
        override fun setUserCa(on: Boolean) { caOn = on }
    }

    @Test
    fun `the state is born with the remembered design`() = runTest(tick) {
        val store = StorageRendering().apply { design = Design.STUD }
        val account = StorageSessionStore().apply { design.value = Design.STUD }
        // As on the device: currency and theme from the store, the first from the synchronous mirror.
        val session = testSession(StoreAccountValues(account, store, backgroundScope))
        val vm = AppearanceViewModel(store, session, TestAppLanguage) {}
        // Without a single tick of the clock: the first frame already shows the remembered theme.
        assertEquals(Design.STUD, vm.appTheme.value)
        assertEquals(Design.STUD, session.state.value.appTheme)
        vm.viewModelScope.cancel()
    }

    @Test
    fun `a choice is remembered and applies immediately, the widget learns of its values`() = runTest(tick) {
        val store = StorageRendering()
        var widgetKicks = 0
        val vm = AppearanceViewModel(store, testSession(), TestAppLanguage) { widgetKicks++ }
        assertTrue("default: preview hidden", vm.hidePreview.value)

        vm.setBrightness("dunkel")
        vm.setSystemColors(true)
        vm.setPreviewHidden(false)
        assertEquals("dunkel", store.light)
        assertEquals("dunkel", vm.brightness.value)
        assertTrue(store.colors && vm.systemColors.value)
        assertFalse(store.hide || vm.hidePreview.value)
        assertEquals("other values do not nudge the widget", 0, widgetKicks)

        vm.setWidgetValues(true)
        advanceUntilIdle()
        assertTrue(store.widget && vm.widgetValues.value)
        assertEquals("the widget only shows the new choice after a nudge", 1, widgetKicks)
        vm.viewModelScope.cancel()
    }

    @Test
    fun `a confirmed first contact remembers the pin and discards the open connections`() {
        val question = CertificateQuestion()
        val store = StorageTrust()
        var drops = 0
        val vm = TrustViewModel(testTrustRepository(store, question)) { drops++ }
        question.report(CertificateUnresolved("brick.example:443", "AB:CD", CertificateUnresolved.Kind.FIRST_CONTACT))
        assertEquals("AB:CD", vm.certificate.value?.fingerprint)

        assertFalse("a tap alone is not enough on first contact", vm.trustCertificate())
        assertEquals(0, drops)
        assertTrue(vm.trustCertificate("AB:CD"))
        assertEquals("AB:CD", store.pins["brick.example:443"])
        assertEquals("connections with the old trust stay open", 1, drops)
        assertNull(vm.certificate.value)
        assertFalse("without an open question nothing to confirm", vm.trustCertificate())
        assertEquals(1, drops)
    }

    @Test
    fun `without a known CA only the typed fingerprint counts, discarding remembers nothing`() {
        val question = CertificateQuestion()
        val store = StorageTrust()
        var drops = 0
        val vm = TrustViewModel(testTrustRepository(store, question)) { drops++ }
        val fp = "0123456789ABCDEF0123456789ABCDEF"
        question.report(CertificateUnresolved("brick.example:443", fp, CertificateUnresolved.Kind.UNKNOWN_CA))

        assertFalse("a tap alone is not enough", vm.trustCertificate())
        assertFalse("a wrong fingerprint is not enough", vm.trustCertificate("FFFFFFFFFFFF"))
        assertTrue(store.pins.isEmpty())
        assertEquals(0, drops)
        assertTrue(vm.trustCertificate(fp))
        assertEquals(fp, store.pins["brick.example:443"])
        assertEquals(1, drops)

        question.report(CertificateUnresolved("andere.example:443", "EE", CertificateUnresolved.Kind.FIRST_CONTACT))
        vm.discardCertificate()
        assertNull(vm.certificate.value)
        assertNull(store.pins["andere.example:443"])
    }

    @Test
    fun `only a scanned code of the whole fingerprint trusts, like a confirmation`() {
        val question = CertificateQuestion()
        val store = StorageTrust()
        var drops = 0
        val vm = TrustViewModel(testTrustRepository(store, question)) { drops++ }
        val bytes = ByteArray(32) { (it * 5 + 1).toByte() }
        val fp = Base64.getEncoder().encodeToString(bytes)
        val hex = bytes.joinToString("") { "%02x".format(it) }
        question.report(CertificateUnresolved("brick.example:443", fp, CertificateUnresolved.Kind.UNKNOWN_CA, leaf = "BLATT"))

        val other = "brickinventory-cert:v1:spki-sha256:" + "ff" + hex.drop(2)
        assertEquals(CodeCheck.DOES_NOT_MATCH, vm.trustByCode(other))
        assertEquals(CodeCheck.NOT_A_CODE, vm.trustByCode("brickinventory-cert:v1:spki-sha256:" + hex.takeLast(24)))
        assertEquals(CodeCheck.UNKNOWN_VERSION, vm.trustByCode("brickinventory-cert:v9:spki-sha256:$hex"))
        assertTrue("no wrong code remembers anything", store.pins.isEmpty())
        assertEquals(0, drops)
        assertEquals("the question stays open for the manual comparison", fp, vm.certificate.value?.fingerprint)

        assertEquals(CodeCheck.MATCHES, vm.trustByCode("brickinventory-cert:v1:spki-sha256:$hex"))
        assertEquals(fp, store.pins["brick.example:443"])
        assertEquals("like a confirmation: the leaf as the second pin", "BLATT", store.pins["brick.example:443#blatt"])
        assertEquals(1, drops)
        assertNull(vm.certificate.value)

        // A server that contradicts the sign-in code can never be confirmed, not by a code either.
        question.report(CertificateUnresolved("brick.example:443", fp, CertificateUnresolved.Kind.CODE_MISMATCH, expected = "X"))
        store.pins.clear()
        assertEquals(CodeCheck.DOES_NOT_MATCH, vm.trustByCode("brickinventory-cert:v1:spki-sha256:$hex"))
        assertTrue(store.pins.isEmpty())
        assertEquals(1, drops)
    }

    @Test
    fun `only a scanned code of the whole fingerprint trusts, the sign-in code by the server's own key`() {
        val question = CertificateQuestion()
        val store = StorageTrust()
        var drops = 0
        val vm = TrustViewModel(testTrustRepository(store, question)) { drops++ }
        val root = Base64.getEncoder().encodeToString(ByteArray(32) { (it * 3 + 2).toByte() })
        val leafBytes = ByteArray(32) { (it * 5 + 1).toByte() }
        val leaf = Base64.getEncoder().encodeToString(leafBytes)
        fun code(leafField: String?) = """{"url":"https://brick.example","token":"bim:abc"""" +
            (leafField?.let { ""","leaf":"$it"""" } ?: "") + "}"
        question.report(CertificateUnresolved("brick.example:443", root, CertificateUnresolved.Kind.FIRST_CONTACT, leaf = leaf))

        val otherLeaf = Base64.getEncoder().encodeToString(leafBytes.copyOf().also { it[0] = (it[0] + 1).toByte() })
        assertEquals("one byte off", CodeCheck.DOES_NOT_MATCH, vm.trustByCode(code(otherLeaf)))
        assertEquals("the root is not the server's key", CodeCheck.DOES_NOT_MATCH, vm.trustByCode(code(root)))
        assertEquals("a shortened key", CodeCheck.DOES_NOT_MATCH, vm.trustByCode(code(leaf.take(20))))
        assertEquals(CodeCheck.WITHOUT_LEAF, vm.trustByCode(code(null)))
        assertEquals(
            "without a sign-in token it is no code of the web app",
            CodeCheck.NOT_A_CODE,
            vm.trustByCode("""{"leaf":"$leaf"}""")
        )
        assertTrue("no wrong code remembers anything", store.pins.isEmpty())
        assertEquals(0, drops)

        assertEquals(CodeCheck.MATCHES, vm.trustByCode(code(leaf)))
        assertEquals("like a typed root: the root as the pin", root, store.pins["brick.example:443"])
        assertEquals("and the server's key as the second pin", leaf, store.pins["brick.example:443#blatt"])
        assertEquals(1, drops)
        assertNull(vm.certificate.value)

        // A new key under the same root: the question's fingerprint is the new server key itself.
        store.pins.clear()
        question.report(CertificateUnresolved("brick.example:443", leaf, CertificateUnresolved.Kind.KEY_NEW, expected = otherLeaf))
        assertEquals(CodeCheck.MATCHES, vm.trustByCode(code(leaf)))
        assertEquals(leaf, store.pins["brick.example:443#blatt"])
    }

    @Test
    fun `user CAs only after confirmation, every change discards the connections`() {
        val store = StorageTrust()
        var drops = 0
        val vm = TrustViewModel(testTrustRepository(store)) { drops++ }
        vm.userCa.requests()
        assertTrue(vm.userCa.question.value)
        assertFalse("only the confirmation switches on", store.caOn)
        vm.userCa.confirm()
        assertTrue(store.caOn && vm.userCa.enabled.value)
        assertEquals(1, drops)
        vm.userCa.turnOff()
        assertFalse(store.caOn)
        assertEquals(2, drops)
    }
}
