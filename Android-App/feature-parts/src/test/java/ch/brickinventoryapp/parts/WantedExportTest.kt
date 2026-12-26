package ch.brickinventoryapp.parts

import ch.brickinventoryapp.dataremote.testing.PathServer
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.parts.ui.PlPart
import ch.brickinventoryapp.parts.ui.WantedExport
import ch.brickinventoryapp.parts.ui.WantedFiles
import ch.brickinventoryapp.parts.ui.WantedXmlItem
import ch.brickinventoryapp.parts.ui.wantedXml
import ch.brickinventoryapp.state.testing.TestServices
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The BrickLink wanted list of what a build list lacks, by the rules of the web's export
 * (Web-App/test/parts/build-list-bricklink-export-ui.test.js, bricklink-wanted-xml.test.js).
 *
 * Counter-checks (measured 26.12.2026: A; the others not):
 *   A  `p.missing` replaced by `p.quantity` in files() → red “only the difference is ordered …”
 *   B  a missing color written as Rebrickable's number (`?: s.colorId`) → red “a part without a BrickLink color …”
 *   C  minifigures put on the list whole → red “a figure is ordered as its parts …”
 *   D  wantedXml() without the size check → red “a file never exceeds BrickLink's limit”
 *   E  escaped() returning the text → red “what BrickLink would read as markup is escaped”
 */
class WantedExportTest {

    private val paths = PathServer(
        "/api/v2/parts/bl-color-map" to """{"success":true,"source":"catalog","map":{"4":5,"15":1}}""",
        "/api/v2/minifigs/sw0001/parts" to """{"success":true,"source":"catalog","parts":[
            {"part_number":"3626","bl_part_number":"3626c","part_name":"Head","color_id":4,"color_name":"Red","color_hex":null,"is_spare":false,"quantity":2,"image_url":null},
            {"part_number":"3001","bl_part_number":"3001","part_name":"Brick","color_id":4,"color_name":"Red","color_hex":null,"is_spare":false,"quantity":1,"image_url":null}
        ]}""",
    )
    private val t = TestServices(paths.server)
    private val export = WantedExport(t.setCatalog())

    @After
    fun tearDown() {
        t.cleanUp()
        paths.server.shutdown()
    }

    private fun part(number: String, needed: Int, present: Int?, color: Int = 4, blColor: Int? = null, figure: Boolean = false) = PlPart(
        partNumber = number, partName = number, colorName = "Red", colorHex = null, colorId = color, blColorId = blColor,
        quantity = needed, imageUrl = null, isFig = figure, present = present
    )

    private fun files(vararg parts: PlPart, condition: Condition? = null) = runBlocking { export.files(parts.toList(), condition) }

    @Test
    fun `only the difference is ordered, in BrickLink's number and color`() {
        val r =
            files(
                part("3001", 6, 4).copy(blPartNumber = "3001old"),
                part("3003", 4, 4),
                part("3020", 1, 9),
                part("3004", 2, 0, blColor = 7)
            )
        assertEquals(
            listOf(
                "<INVENTORY>\n" +
                    "<ITEM>\n  <ITEMTYPE>P</ITEMTYPE>\n  <ITEMID>3001old</ITEMID>\n  <COLOR>5</COLOR>\n  <MINQTY>2</MINQTY>\n</ITEM>\n" +
                    "<ITEM>\n  <ITEMTYPE>P</ITEMTYPE>\n  <ITEMID>3004</ITEMID>\n  <COLOR>7</COLOR>\n  <MINQTY>2</MINQTY>\n</ITEM>\n" +
                    "</INVENTORY>\n"
            ),
            r.files
        )
        assertEquals(2, r.entries)
        assertTrue(
            "the condition stands on every entry",
            "<CONDITION>U</CONDITION>" in files(part("3001", 1, 0), condition = Condition.USED).files.single()
        )
    }

    @Test
    fun `nothing missing makes no file`() = assertEquals(WantedFiles(), files(part("3001", 6, 6)))

    @Test
    fun `a figure is ordered as its parts, added to the same loose ones, and whole only when nobody knows them`() {
        val r = files(part("3001", 3, 2), part("sw0001", 2, 0, figure = true), part("sw0002", 1, 0, figure = true))
        val file = r.files.single()
        assertTrue(file, "<ITEMID>3001</ITEMID>\n  <COLOR>5</COLOR>\n  <MINQTY>3</MINQTY>" in file)
        assertTrue(file, "<ITEMID>3626c</ITEMID>\n  <COLOR>5</COLOR>\n  <MINQTY>4</MINQTY>" in file)
        assertTrue(file, "<ITEMTYPE>M</ITEMTYPE>\n  <ITEMID>sw0002</ITEMID>\n  <MINQTY>1</MINQTY>" in file)
        assertEquals(3, r.entries)
    }

    @Test
    fun `a part without a BrickLink color stays out of the file and is named`() {
        val r = files(part("3001", 1, 0), part("3003", 1, 0, color = 9999))
        assertEquals(listOf("3003 (Red)"), r.withoutColor)
        assertEquals(1, r.entries)
        assertTrue("3003" !in r.files.single())
        assertEquals("alone it makes no file at all", emptyList<String>(), files(part("3003", 1, 0, color = 9999)).files)
    }

    @Test
    fun `a file never exceeds BrickLink's limit`() {
        val items = (1..50).map { WantedXmlItem("part-ü-$it", 1, color = 5) }
        val whole = wantedXml(items).single()
        val limit = whole.toByteArray().size / 3
        val pieces = wantedXml(items, limit)
        assertTrue("pieces: ${pieces.size}", pieces.size in 3..4)
        assertTrue(
            pieces.all { it.toByteArray().size <= limit && it.startsWith("<INVENTORY>\n<ITEM>") && it.endsWith("</ITEM>\n</INVENTORY>\n") }
        )
        assertEquals(
            "nothing is lost or doubled",
            items.map { it.number },
            pieces.flatMap { p -> Regex("<ITEMID>(.*)</ITEMID>").findAll(p).map { it.groupValues[1] } }
        )
    }

    @Test
    fun `what BrickLink would read as markup is escaped`() =
        assertTrue("<ITEMID>a&lt;b&amp;c&quot;</ITEMID>" in wantedXml(listOf(WantedXmlItem("a<b&c\"", 1))).single())
}
