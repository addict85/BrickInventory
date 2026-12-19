package ch.brickinventoryapp.app

import ch.brickinventoryapp.app.testing.Examples

/**
 * The sample world for the store screenshots: the same answers as [Examples], with invented set names,
 * themes and numbers instead of real products and brands, and eleven sets in the gallery. Only the
 * screenshots use it; the other tests keep their world, whose names their assertions read.
 */
object StoreSamples {
    /** The set the detail photo shows (Examples.SET renamed). */
    const val SET = "90101-1"

    private val RENAMED = listOf(
        "Millennium Falcon" to "Aurora Star Cruiser",
        "Titanic" to "Nordlicht Ocean Liner",
        "Baumhaus" to "Treetop Retreat",
        "Lion Knights' Castle" to "Brightstone Castle",
        "Lamborghini Sián FKP 37" to "Speedster GT 37",
        "Han Solo (Brown Legs with Holster Pattern)" to "Captain Rook (Brown Legs with Holster)",
        "Luke Skywalker (Pilot Suit, White Helmet)" to "Pilot Nova (Flight Suit, White Helmet)",
        "Star Wars" to "Space",
        "\"Icons\"" to "\"Models\"",
        "\"Ideas\"" to "\"Nature\"",
        "sw0001" to "fig-900001",
        "sw0002" to "fig-900002",
        "75192-1" to SET,
        "10294-1" to "90102-1",
        "21318-1" to "90103-1",
        "10305-1" to "90104-1",
        "42115-1" to "90105-1",
    )

    private class Invented(val nr: String, val name: String, val theme: String, val year: Int, val price: String, val image: String)

    /** Eight more invented sets, with a market price for their tiles. */
    private val MORE = listOf(
        Invented("90106-1", "Harbour Lighthouse", "Town", 2023, "129.90", "set2"),
        Invented("90107-1", "Mountain Railway", "Trains", 2022, "214.00", "set1"),
        Invented("90108-1", "Desert Rover", "Space", 2024, "59.90", "set3"),
        Invented("90109-1", "Botanical Garden", "Nature", 2021, "96.50", "set2"),
        Invented("90110-1", "Fire Station", "Town", 2020, "143.00", "set1"),
        Invented("90111-1", "Pirate Cove", "Adventure", 2019, "188.40", "set3"),
        Invented("90112-1", "Robot Workshop", "Workshop", 2023, "74.90", "set2"),
        Invented("90113-1", "Windmill Farm", "Models", 2022, "112.00", "set1"),
    )

    private fun renamed(text: String): String = RENAMED.fold(text) { t, (from, to) -> t.replace(from, to) }

    private fun moreSets(): String = MORE.joinToString(",") {
        """{"set_number":"${it.nr}","image_local":"/beispiel/${it.image}.png","name":"${it.name}","year":${it.year},"theme":"${it.theme}","quantity":1}"""
    }

    private fun moreTiles(): String = MORE.joinToString(",") {
        """{"set_number":"${it.nr}","quantity":1,"current_price":${it.price},"tile_price":${it.price},"tile_source":"market"}"""
    }

    /** The answers with the invented names; the gallery list, its tile prices and the totals carry 11 sets. */
    fun responses(): Array<Pair<String, String>> = Examples.RESPONSES.map { (path, body) ->
        val text = renamed(body)
        renamed(path) to when (path) {
            "/api/v2/sets" -> text.replace("\"total\":3", "\"total\":11").replaceLast("]}", ",${moreSets()}]}")
            "/api/v2/finance/pnl" -> text.replaceLast("]}", ",${moreTiles()}]}")
            "/api/v2/stats" -> text.replace("\"total_sets\":3", "\"total_sets\":11").replace("\"total_quantity\":4", "\"total_quantity\":12")
            else -> text
        }
    }.toTypedArray()

    private fun String.replaceLast(old: String, new: String): String {
        val at = lastIndexOf(old)
        return if (at < 0) this else substring(0, at) + new + substring(at + old.length)
    }
}
