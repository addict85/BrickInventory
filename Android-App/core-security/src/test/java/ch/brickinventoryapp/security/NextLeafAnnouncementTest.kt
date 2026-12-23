package ch.brickinventoryapp.security

import ch.brickinventoryapp.model.trust.announcedLeafKey
import ch.brickinventoryapp.model.trust.sheetPinKey
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Base64

/**
 * The server's announcement of its next leaf key: stored only when the connection showed the pinned leaf, read
 * back as the set [decideTrust] accepts silently.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   B  the SPKI form check (isSpki) removed → red “a malformed announcement is ignored as a whole”
 *
 * Counter-checks (planned, verify in test phase):
 *   A  the leaf-pin comparison in adoptAnnouncement() removed → red “an announcement over another leaf is ignored”
 *   C  MAX_ANNOUNCED raised past five → red “a malformed announcement …” (five values)
 *   D  announcedLeavesOf() without the split → red “an announcement over the pinned leaf is remembered”
 */
class NextLeafAnnouncementTest {

    private class Pins : PinStore {
        val map = mutableMapOf<String, String>()
        override fun pin(key: String) = map[key]
        override fun rememberPin(key: String, fingerprint: String) {
            map[key] = fingerprint
        }
    }

    private fun spki(seed: Int) = Base64.getEncoder().encodeToString(ByteArray(32) { seed.toByte() })

    private val pinned = spki(1)
    private val next = spki(2)
    private val reserve = spki(3)

    private fun pins() = Pins().apply { map[sheetPinKey(KEY)] = pinned }

    @Test
    fun `an announcement over the pinned leaf is remembered`() {
        val pins = pins()
        assertTrue(adoptAnnouncement(pins, KEY, pinned, " $next , $reserve"))
        assertEquals(setOf(next, reserve), announcedLeavesOf(pins, KEY))
        assertEquals("$next,$reserve", pins.map[announcedLeafKey(KEY)])
    }

    @Test
    fun `an announcement over another leaf is ignored`() {
        val pins = pins()
        assertFalse(adoptAnnouncement(pins, KEY, next, next))
        assertFalse(adoptAnnouncement(Pins(), KEY, pinned, next))
        assertFalse(adoptAnnouncement(pins, KEY, null, next))
        assertEquals(emptySet<String>(), announcedLeavesOf(pins, KEY))
    }

    @Test
    fun `a malformed announcement is ignored as a whole`() {
        val pins = pins()
        val short = Base64.getEncoder().encodeToString(ByteArray(31))
        val five = (2..6).joinToString(",") { spki(it) }
        for (header in listOf("$next,$short", "$next,not base64!", five, " , ")) {
            assertFalse(header, adoptAnnouncement(pins, KEY, pinned, header))
        }
        assertFalse(adoptAnnouncement(pins, KEY, pinned, null))
        assertEquals(emptySet<String>(), announcedLeavesOf(pins, KEY))
    }

    @Test
    fun `a new announcement replaces the old one`() {
        val pins = pins()
        adoptAnnouncement(pins, KEY, pinned, next)
        adoptAnnouncement(pins, KEY, pinned, reserve)
        assertEquals(setOf(reserve), announcedLeavesOf(pins, KEY))
    }

    private companion object {
        const val KEY = "server.example:443"
    }
}
