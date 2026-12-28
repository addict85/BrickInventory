package ch.brickinventoryapp.network

import ch.brickinventoryapp.network.util.APP_API_VERSION
import ch.brickinventoryapp.network.util.SERVER_API_MIN
import ch.brickinventoryapp.network.util.VersionsHint
import ch.brickinventoryapp.network.util.versionsHint
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * Who has to update? The server names its own contract version and the
 * smallest app version it still works with; the app compares against its own.
 *
 * Counter-checks (measured 27.10. with kotlinc): swapped the two branches in
 * versionsHint → red: “a too old app” and “a too old server”.
 *   B  versionsHint comparing the server with appApi again instead of serverMin → red „a server one contract
 *      behind still serves this app“ (SERVER_TOO_OLD for every server of version 2)
 */
class ApiVersionTest {

    @Test
    fun `a too old app`() {
        assertEquals(VersionsHint.APP_TOO_OLD, versionsHint(serverApi = 3, minApp = 2, appApi = 1))
    }

    @Test
    fun `a too old server`() {
        assertEquals(VersionsHint.SERVER_TOO_OLD, versionsHint(serverApi = 1, minApp = 1, appApi = 2, serverMin = 2))
    }

    @Test
    fun `a server one contract behind still serves this app`() {
        assertNull(versionsHint(serverApi = SERVER_API_MIN, minApp = SERVER_API_MIN, appApi = APP_API_VERSION))
    }

    @Test
    fun `fits, or the server says nothing`() {
        assertNull(versionsHint(serverApi = 1, minApp = 1, appApi = 1, serverMin = 1))
        assertNull(versionsHint(serverApi = 2, minApp = 1, appApi = 1, serverMin = 1))
        assertNull("older servers send no header", versionsHint(serverApi = null, minApp = null, appApi = 1))
    }
}
