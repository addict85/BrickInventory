package ch.brickinventoryapp.datasync

import ch.brickinventoryapp.data.repository.SendOutcome
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.EntryRequest
import ch.brickinventoryapp.model.domain.MissingParts
import ch.brickinventoryapp.model.domain.PartEntry
import ch.brickinventoryapp.model.domain.PartialKey
import ch.brickinventoryapp.model.domain.QuantityChange
import ch.brickinventoryapp.model.json.BrickJson
import ch.brickinventoryapp.offline.Editing
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * An edit as an item of the outbox batch and its per-item answer as the verdict, on the JVM: the item names the
 * single request (method, path, query, If-Match, body), and the answer is judged as the single response would be.
 *
 * Counter-checks (not measured):
 *   path() without encoding (segments joined raw) → red “an item names the request it stands for” (the space)
 *   answerOf() classifying a delete's 404 like any 4xx → red “the answer is judged as the single response would be”
 *      (Rejected instead of Accepted)
 *   answerOf() without the edit_conflict branch → red there too (Rejected(409) instead of Conflict); the figure
 *      branch of conflictOf() returning null → red there („a figure's conflict is held as well“)
 *   S  SetMissing in answerOf() classified like any edit → red there too (Rejected(404))
 *   answerOf() dropping the version → red “an accepted edit carries the new version”
 */
class BatchItemsTest {

    @Test
    fun `an item names the request it stands for`() {
        val edit = Editing.EditPart("3001 pr", 5, QuantityChange(4), owner = 7, base = "v1").batchItem("k1", BrickJson)
        assertEquals("PUT", edit.method)
        assertEquals("/api/v2/parts/3001%20pr/5?owner=7", edit.path)
        assertEquals("\"v1\"", edit.ifMatch)
        assertEquals(JsonPrimitive(4), edit.body?.get("quantity"))
        val delete = Editing.DeleteWantedItem("21330-1", Condition.USED, null).batchItem("k2", BrickJson)
        assertEquals("DELETE" to "/api/v2/wanted/21330-1/U", delete.method to delete.path)
        assertNull("a delete has no body", delete.body)
        assertEquals(JsonPrimitive(-2), Editing.SetQuantity("10305-1", -2).batchItem("k3", BrickJson).body?.get("quantity_delta"))
        val figure = Editing.EditFigure("sw0001", QuantityChange(2), owner = 7, base = "f1").batchItem("k4", BrickJson)
        assertEquals(listOf("PUT", "/api/v2/minifigs/sw0001?owner=7", "\"f1\""), listOf(figure.method, figure.path, figure.ifMatch))
        assertEquals(JsonPrimitive(2), figure.body?.get("quantity"))
        val missing = Editing.SetMissing("10305-1", MissingParts(mapOf(PartialKey("3001", 4) to 2))).batchItem("k5", BrickJson)
        assertEquals("PUT" to "/api/v2/sets/10305-1/missing-parts", missing.method to missing.path)
        assertEquals(
            "both lists go along, an empty one means complete",
            """{"parts":[{"part_number":"3001","color_id":4,"quantity":2}],"minifigs":[]}""",
            missing.body.toString()
        )
    }

    @Test
    fun `the answer is judged as the single response would be`() {
        val gone = buildJsonObject {
            put("success", false)
            put("code", "part_not_manual")
            put("error", "weg")
        }
        assertEquals(SendOutcome.Accepted(), Editing.DeletePart("3001", 5, null).answerOf(404, gone, BrickJson))
        assertEquals(SendOutcome.Rejected("weg", 404), Editing.RecordPart(PartEntry("3001")).answerOf(404, gone, BrickJson))
        assertEquals(
            "a set that is gone keeps no list",
            SendOutcome.Accepted(),
            Editing.SetMissing("1-1", MissingParts()).answerOf(404, gone, BrickJson)
        )
        val conflict = buildJsonObject {
            put("success", false)
            put("code", "edit_conflict")
            put("error", "geändert")
        }
        assertEquals(
            SendOutcome.Conflict(null),
            Editing.EditPart("3001", 5, QuantityChange(4), null, "v1").answerOf(409, conflict, BrickJson)
        )
        assertEquals(
            "a figure's conflict is held as well",
            SendOutcome.Conflict(null),
            Editing.DeleteFigure("sw0001", null, "f1").answerOf(409, conflict, BrickJson)
        )
        assertEquals(SendOutcome.Later, Editing.SetQuantity("10305-1", 1).answerOf(503, null, BrickJson))
        assertEquals(SendOutcome.Later, Editing.SetQuantity("10305-1", 1).answerOf(401, null, BrickJson))
    }

    @Test
    fun `an accepted edit carries the new version, a created set its number`() {
        val edited = buildJsonObject {
            put("success", true)
            put("version", "v8")
        }
        assertEquals(
            SendOutcome.Accepted(version = "v8"),
            Editing.EditFigure("sw0001", QuantityChange(2), null).answerOf(200, edited, BrickJson)
        )
        val created = buildJsonObject {
            put("success", true)
            put("action", "added")
            put("set_number", "7820-1")
        }
        assertEquals(
            SendOutcome.Accepted(createdSet = "7820-1"),
            Editing.RecordSet(EntryRequest("7820")).answerOf(200, created, BrickJson)
        )
    }
}
