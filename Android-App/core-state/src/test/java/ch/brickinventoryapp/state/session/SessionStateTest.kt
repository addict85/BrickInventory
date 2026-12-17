package ch.brickinventoryapp.state.session

import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.state.testing.InMemoryAccountValues
import ch.brickinventoryapp.state.testing.testSession
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant

/**
 * The session's own steps where they live, without the service around them: what a sign-out keeps and
 * drops, that the device key is due once per fresh sign-in only, that currency and theme come from the
 * store alone, and the two small verdicts (token end, a QR start that already signed in).
 *
 * Counter-checks (each alone, seen red):
 *   loggedOut() without keeping serverUrl → red “signing out keeps the server and the theme …”
 *   loggedOut() without `keyBinding.due.value = false` → red “a sign-out takes back a key binding not yet taken”
 *   KeyBindingDue.take() as `due.value` without resetting → red “the key binding is due once per fresh sign-in”
 *   tokenEndsSoon with `<` instead of `<=` → red “the warning starts exactly a week before the end”
 */
class SessionStateTest {

    private val values = InMemoryAccountValues()
    private val session = testSession(values)

    @Test
    fun `signing out keeps the server and the theme, drops the account and counts`() {
        session.loginChanged("https://brick.example", loggedIn = true)
        session.loggedIn(admin = true)
        session.currencyAdopted(CurrencyCode("EUR"))
        session.setDesign(Design.STUD)
        session.languageChanged("de")

        session.loggedOut()

        val s = session.state.value
        assertEquals("https://brick.example", s.serverUrl)
        assertEquals("the theme stays until the server's default arrives", Design.STUD, s.appTheme)
        assertFalse(s.isLoggedIn)
        assertFalse(s.isAdmin)
        assertEquals("the account's currency no longer applies", CurrencyCode.DEFAULT, s.currency)
        assertEquals("system", s.language)
        assertEquals(1L, session.logouts.value)
    }

    @Test
    fun `the key binding is due once per fresh sign-in, not for a stored token`() {
        session.loginChanged("https://brick.example", loggedIn = true)
        assertFalse("a stored token at start is no fresh sign-in", session.keyBinding.isDue.value)

        session.loggedIn(admin = false)
        assertTrue("the key binding is due once per fresh sign-in", session.keyBinding.take())
        assertFalse("the key binding is due once per fresh sign-in", session.keyBinding.take())
    }

    @Test
    fun `a sign-out takes back a key binding not yet taken`() {
        session.loggedIn(admin = false)
        session.loggedOut()
        assertFalse(session.keyBinding.take())
    }

    @Test
    fun `currency and theme come from the store, conditions from the server's settings`() {
        session.settingsLoaded(
            CurrencyCode("CHF"),
            Condition.USED,
            Condition.NEW,
            null
        )
        assertEquals("the session writes the store, not itself", CurrencyCode("CHF"), values.currency.value)
        assertEquals(CurrencyCode("CHF"), session.state.value.currency)
        assertEquals(Condition.USED, session.state.value.priceCondition)
        assertNull(session.state.value.userDefaultCondition)

        values.setDesign(Design.BRICK)
        assertEquals("a theme written elsewhere reaches the state", Design.BRICK, session.state.value.appTheme)
        assertFalse("known only once address and token were read", session.loginKnown.value)
        session.loginChanged("https://brick.example", loggedIn = false)
        assertTrue(session.loginKnown.value)
    }

    @Test
    fun `the warning starts exactly a week before the end, an older server says nothing`() {
        val end = Instant.parse("2026-12-31T00:00:00Z")
        assertTrue(tokenEndsSoon(end, now = end.toEpochMilli() - LOGIN_WARNING_MS))
        assertFalse(tokenEndsSoon(end, now = end.toEpochMilli() - LOGIN_WARNING_MS - 1))
        assertFalse(tokenEndsSoon(null, now = 0))
    }

    @Test
    fun `a failed QR start after the first run signed in is no error`() {
        assertNull(qrError(alreadyLoggedIn = true, message = "abgelaufen"))
        assertEquals("abgelaufen", qrError(alreadyLoggedIn = false, message = "abgelaufen"))
    }
}
