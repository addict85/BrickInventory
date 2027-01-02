package ch.brickinventoryapp.contract

import ch.brickinventoryapp.model.json.BrickJson
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * The share routes in the wire format the app reads and sends: the guest answers as the server writes them
 * (src/contract/shares.ts), and the code step's bodies without a field the app leaves out.
 *
 * Counter-checks (each alone, then reverted; ContractShares.kt by hand, then regenerated):
 *   A  ShareConfirmed.guestToken without its default → red „a browser confirm without a guest token reads …“
 *   B  ShareOpenRequest.client without @EncodeDefault(NEVER) → red „the code step sends only what is set“
 *   C  ShareView's serializer without "minifigs" → red „a guest's share names its views …“
 *   D  ShareStatus's serializer without "revoked" → red „the owner's list names status and last accesses“
 *   E  OpenEnumSerializer.deserialize() with `first` instead of the fallback → red „a value only a newer …“ (the list fails)
 */
class ShareWireTest {

    private val share = """{"owner_name":"Anna","views":["sets","minifigs","finances"],"show_purchase_prices":false,""" +
        """"expires_at":"2027-03-12T10:00:00Z"}"""

    @Test
    fun `a guest's share names its views and expiry`() {
        val r = BrickJson.decodeFromString(GuestShareResponse.serializer(), """{"success":true,"share":$share}""")
        assertEquals(listOf(ShareView.SETS, ShareView.MINIFIGS, ShareView.FINANCES), r.share.views)
        assertEquals("Anna" to "2027-03-12T10:00:00Z", r.share.ownerName to r.share.expiresAt)
    }

    @Test
    fun `a browser confirm without a guest token reads, the app's carries one`() {
        val web = BrickJson.decodeFromString(ShareConfirmed.serializer(), """{"success":true,"share":$share}""")
        assertEquals("", web.guestToken)
        val app = BrickJson.decodeFromString(ShareConfirmed.serializer(), """{"success":true,"share":$share,"guest_token":"g1"}""")
        assertEquals("g1", app.guestToken)
    }

    @Test
    fun `finances without purchase prices read as null`() {
        val r = BrickJson.decodeFromString(
            GuestFinancesResponse.serializer(),
            """{"success":true,"currency":"CHF","as_of":"2026-12-12","market_value":120.5,"cost_basis":null,"pnl_amount":null,""" +
                """"pnl_percent":null,"history":[{"date":"2026-12-01","value":100}],""" +
                """"chart":{"period":"1y","resolution":"month","enough_history":false,"points":[],"x_ticks":[],"y_ticks":[],""" +
                """"reference_line":null,"change":null},"total":1,"page":1,"page_size":60,""" +
                """"sets":[{"set_number":"75001-1","name":null,"year":2020,"quantity":1,"condition":"new","market_price":120.5,""" +
                """"value_total":120.5,"purchase_price":null,"purchase_total":null,"image":null}]}""",
        )
        assertNull(r.costBasis)
        assertNull(r.sets.single().purchasePrice)
        assertEquals(100.0, r.history.single().value, 0.0)
    }

    @Test
    fun `the lists of a share read in their own shape`() {
        val parts = BrickJson.decodeFromString(
            GuestPartsResponse.serializer(),
            """{"success":true,"total":1,"page":1,"page_size":60,"parts":[{"part_number":"3001","part_name":"Brick","color_id":5,""" +
                """"color_name":"Red","color_hex":"C91A09","quantity":4,"image":"/images/parts/3001.png"}]}""",
        )
        assertEquals("Red" to 4, parts.parts.single().colorName to parts.parts.single().quantity)
        val figs = BrickJson.decodeFromString(
            GuestMinifigsResponse.serializer(),
            """{"success":true,"total":1,"figs":[{"fig_number":"sw0001","fig_name":null,"quantity":2,"condition":null,"image":null}]}""",
        )
        assertEquals("sw0001", figs.figs.single().figNumber)
        val wanted = BrickJson.decodeFromString(
            GuestWantedResponse.serializer(),
            """{"success":true,"total":1,"page":1,"page_size":60,"currency":"EUR","items":[{"set_number":"10305-1","name":"Castle",""" +
                """"year":2022,"pieces":4514,"condition":"new","market_price":399.9,"image":null}]}""",
        )
        assertEquals("EUR" to 399.9, wanted.currency to wanted.items.single().marketPrice)
        val sets = BrickJson.decodeFromString(
            GuestSetsResponse.serializer(),
            """{"success":true,"total":1,"currency":"CHF","themes":["Probe"],"sets":[{"set_number":"75001-1","name":"Set",""" +
                """"year":2020,"theme":"Probe","pieces":50,"minifigs":0,"quantity":1,"condition":"new","conditions":["new"],""" +
                """"market_price":null,"purchase_price":null,"pnl_percent":null,"image":null}]}""",
        )
        assertEquals(50 to listOf("Probe"), sets.sets.single().pieces to sets.themes)
    }

    @Test
    fun `a value only a newer server knows leaves the rest of the list readable`() {
        val r = BrickJson.decodeFromString(
            SharesResponse.serializer(),
            """{"success":true,"mail_ready":true,"shares":[{"id":7,"email":"gast@example.org","invitee_name":"",""" +
                """"owner_name":"Anna","views":["sets","vouchers"],"show_purchase_prices":true,"language":"de",""" +
                """"created_at":"2026-12-01T10:00:00Z","expires_at":"2027-03-01T10:00:00Z","revoked_at":null,""" +
                """"last_opened_at":null,"status":"paused","devices":0,""" +
                """"recent":[{"occurred_at":"2026-12-02T10:00:00Z","event":"opened","client":"watch"}]}]}""",
        )
        val s = r.shares.single()
        assertEquals(listOf(ShareView.SETS, ShareView.UNKNOWN), s.views)
        assertEquals(ShareStatus.UNKNOWN to GuestClient.UNKNOWN, s.status to s.recent.single().client)
    }

    @Test
    fun `the code step sends only what is set`() {
        assertFalse("client" in BrickJson.encodeToString(ShareOpenRequest.serializer(), ShareOpenRequest("t")))
        assertEquals(
            """{"token":"t","code":"1","client":"app"}""",
            BrickJson.encodeToString(ShareConfirmRequest.serializer(), ShareConfirmRequest("t", "1", "app")),
        )
    }

    @Test
    fun `the owner's list names status and last accesses`() {
        val r = BrickJson.decodeFromString(
            SharesResponse.serializer(),
            """{"success":true,"mail_ready":true,"shares":[{"id":7,"email":"gast@example.org","invitee_name":"Beat",""" +
                """"owner_name":"Anna","views":["wanted"],"show_purchase_prices":true,"language":"de",""" +
                """"created_at":"2026-12-01T10:00:00Z","expires_at":"2027-03-01T10:00:00Z","revoked_at":"2026-12-10T10:00:00Z",""" +
                """"last_opened_at":null,"status":"revoked","devices":0,""" +
                """"recent":[{"occurred_at":"2026-12-02T10:00:00Z","event":"confirmed","client":"app"}]}]}""",
        )
        val s = r.shares.single()
        assertEquals(ShareStatus.REVOKED to GuestClient.APP, s.status to s.recent.single().client)
        assertEquals(listOf(ShareView.WANTED), s.views)
        val one = BrickJson.decodeFromString(
            ShareResponse.serializer(),
            BrickJson.encodeToString(ShareResponse.serializer(), ShareResponse(true, s)),
        )
        assertEquals(s, one.share)
    }
}
