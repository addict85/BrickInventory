package ch.brickinventoryapp.datasync

import android.os.Build
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * A change the person just made goes out ahead of other background work, but never as a foreground service.
 *
 * Counter-checks (as patches, not yet run):
 *   outboxRequest without setExpedited → red „a user's change goes out expedited on Android 12“
 *   outboxRequest without the SDK check → red „… not on Android 11, which would need a foreground service“
 *   outboxRequest expediting every run → red „a run at start stays normal work“
 */
@RunWith(RobolectricTestRunner::class)
class OutboxExpeditedTest {

    private fun expedited(userChange: Boolean, sdk: Int) = outboxRequest(userChange, sdk).workSpec.expedited

    @Test
    fun `a user's change goes out expedited only where no foreground service is needed`() {
        assertEquals("a user's change goes out expedited on Android 12", true, expedited(true, Build.VERSION_CODES.S))
        assertEquals("… not on Android 11, which would need a foreground service", false, expedited(true, Build.VERSION_CODES.R))
        assertEquals("a run at start stays normal work", false, expedited(false, Build.VERSION_CODES.S))
    }
}
