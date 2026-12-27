package ch.brickinventoryapp.uistate

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * The remembered scroll positions: each tab has its own, an unknown one starts at the top, and a filter change
 * forgets only the list it concerns.
 *
 * Counter-check:
 *   A  forgetNow() clearing every position → red “a filter change forgets only its own list”
 */
class ScrollStorageTest {

    private val memory = ScrollMemory()

    @Test
    fun `an unknown list starts at the top, a known one where it was left`() {
        assertEquals(0 to 0, memory.read("gallery"))
        memory.track("gallery", 12, 34)
        memory.track("gallery", 13, 5)
        assertEquals(13 to 5, memory.read("gallery"))
        assertEquals(0 to 0, memory.read("parts"))
    }

    @Test
    fun `a filter change forgets only its own list`() {
        memory.track("gallery", 12, 34)
        memory.track("parts", 7, 8)
        memory.forgetNow("gallery")
        assertEquals(0 to 0, memory.read("gallery"))
        assertEquals(7 to 8, memory.read("parts"))
    }
}
