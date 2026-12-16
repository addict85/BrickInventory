package ch.brickinventoryapp.security

import ch.brickinventoryapp.model.trust.RpIdFinding
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * The passkey answer is only signed for the configured server: the rpId of the WebAuthn options must be
 * exactly its host, read from `rpId` (assertion) or `rp.id` (registration).
 *
 * Counter-checks (each alone; expected red on the named assertion, to be confirmed by the first run):
 *   checkRpId with `host.endsWith(rpId)` → "a parent domain is a foreign relying party";
 *   without the `rp.id` fallback → "registration names the relying party under rp";
 *   without `takeIf { it.isString }` → "a number is no relying party";
 *   an unreadable address taken as MATCHES → "an unreadable address matches nothing".
 */
class PasskeyOriginTest {

    private val server = "https://brick.example.org:8443/app"

    @Test
    fun `the relying party must be exactly the server's host`() {
        assertEquals(RpIdFinding.MATCHES, checkRpId(buildJsonObject { put("rpId", "brick.example.org") }, server))
        assertEquals(
            "a parent domain is a foreign relying party",
            RpIdFinding.FOREIGN,
            checkRpId(buildJsonObject { put("rpId", "example.org") }, server),
        )
        assertEquals(
            "registration names the relying party under rp",
            RpIdFinding.MATCHES,
            checkRpId(buildJsonObject { putJsonObject("rp") { put("id", "brick.example.org") } }, server),
        )
    }

    @Test
    fun `options without a readable relying party are refused as missing`() {
        assertEquals(RpIdFinding.MISSING, checkRpId(buildJsonObject { }, server))
        assertEquals(RpIdFinding.MISSING, checkRpId(buildJsonObject { put("rpId", " ") }, server))
        val number = buildJsonObject { put("rpId", JsonPrimitive(7)) }
        assertEquals("a number is no relying party", RpIdFinding.MISSING, checkRpId(number, server))
    }

    @Test
    fun `an unreadable address matches nothing, the message still names it`() {
        val options = buildJsonObject { put("rpId", "brick.example.org") }
        assertEquals("an unreadable address matches nothing", RpIdFinding.FOREIGN, checkRpId(options, "not an address"))
        assertEquals("brick.example.org", hostOf(" $server "))
        assertEquals("not an address", hostOf("not an address"))
    }
}
