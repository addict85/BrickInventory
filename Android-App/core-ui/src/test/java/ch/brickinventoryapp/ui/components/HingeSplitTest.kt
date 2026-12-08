package ch.brickinventoryapp.ui.components

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * On a foldable the list ends at the hinge and the detail starts behind it; a hinge outside the row or
 * one that would squeeze a pane leaves the usual split.
 *
 * Counter-checks (JUnit locally, each measured red once):
 *   hinge-from-window   list width as hingeLeft instead of hingeLeft - rowLeft → red „the side rail is subtracted“
 *   hinge-any-position  the MIN_PANE check removed → red „a hinge near the edge leaves the usual split“
 */
class HingeSplitTest {

    @Test
    fun `the list ends at the hinge, the gap is the hinge`() {
        assertEquals(1000f to 20f, hingeSplit(hingeLeft = 1000f, hingeRight = 1020f, rowLeft = 0f, rowRight = 2020f))
    }

    @Test
    fun `the side rail is subtracted`() {
        assertEquals("the side rail is subtracted", 840f to 20f, hingeSplit(1000f, 1020f, rowLeft = 160f, rowRight = 2020f))
    }

    @Test
    fun `a hinge near the edge leaves the usual split`() {
        assertNull("a hinge near the edge leaves the usual split", hingeSplit(300f, 320f, 160f, 2020f))
        assertNull("a hinge outside the row", hingeSplit(50f, 60f, 160f, 2020f))
    }
}
