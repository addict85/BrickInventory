package ch.brickinventoryapp.app

import ch.brickinventoryapp.state.testing.SampleWorld

/**
 * One collection, answered twice: as the owner's server answers its owner (owner routes) and as it answers a guest
 * of a share that shows everything with purchase prices (guest routes, src/shares/views.ts). The same records in
 * both, so that every difference between the two screens is one of the app, not of the data.
 */
internal object ParityRecords {
    const val LINK = "parity-link-token-0123456789abcdefghijklmnopqrstu"

    private class ParitySet(
        val number: String,
        val name: String,
        val year: Int,
        val theme: String,
        val pieces: Int,
        val minifigs: Int?,
        val quantity: Int,
        val condition: String,
        val image: String,
        val added: String,
        val purchase: Double,
        val market: Double?,
        val pnl: Double?,
    ) {
        val tilePrice get() = market ?: purchase
        val tileSource get() = if (market != null) "market" else "purchase"
        fun ownerJson() = """{"set_number":"$number","name":"$name","year":$year,"theme":"$theme","pieces":$pieces,""" +
            """"minifigs":${minifigs ?: "null"},"quantity":$quantity,"image_local":"$image","added_at":"$added",""" +
            """"condition":"$condition","conditions":["$condition"],"avg_purchase_price":$purchase,"max_purchase_price":$purchase,""" +
            """"instructions":[$INSTRUCTION_OWNER]}"""
        fun guestJson() = """{"set_number":"$number","name":"$name","year":$year,"theme":"$theme","pieces":$pieces,""" +
            """"minifigs":${minifigs ?: "null"},"quantity":$quantity,"condition":"$condition","conditions":["$condition"],""" +
            """"market_price":${market ?: "null"},"purchase_price":$purchase,"pnl_percent":${pnl ?: "null"},"image":"$image",""" +
            """"image_local":"$image","added_at":"$added","acq_count":1,"used_count":0,"avg_purchase_price":$purchase,""" +
            """"max_purchase_price":$purchase,"purchase_total":${purchase * quantity},"instructions":[],""" +
            """"tile_price":$tilePrice,"tile_pnl_pct":${pnl ?: "null"},"tile_source":"$tileSource"}"""
        fun pnlRow() = """{"set_number":"$number","quantity":$quantity,"current_price":${market ?: "null"},"baseline_price":$purchase,""" +
            """"tile_price":$tilePrice,"tile_pnl_pct":${pnl ?: "null"},"tile_source":"$tileSource"}"""
    }

    /** A link without a file on the server: the owner's and the guest's row name the same address. */
    private const val INSTRUCTION_OWNER =
        """{"set_number":"75192-1","id":3,"url":"https://lego.brickinstructions.com/lego_instructions/set/75192","description":"Bauanleitung","local_path":null,"is_manual":false}"""
    private const val INSTRUCTION_GUEST =
        """{"id":3,"description":"Bauanleitung","url":"https://lego.brickinstructions.com/lego_instructions/set/75192","has_file":false,"manual":false}"""

    private val SETS = listOf(
        ParitySet("75192-1", "Millennium Falcon", 2017, "Star Wars", 7541, 7, 1, "N", "/beispiel/set1.png", "2026-03-14T10:00:00Z", 700.0, 812.5, 16.1),
        ParitySet("10294-1", "Titanic", 2021, "Icons", 9090, null, 2, "N", "/beispiel/set2.png", "2026-04-02T10:00:00Z", 400.0, 449.95, 12.5),
        ParitySet("21318-1", "Baumhaus", 2019, "Ideas", 3036, 4, 1, "U", "/beispiel/set3.png", "2026-05-20T10:00:00Z", 180.0, null, null),
    )

    private const val CHART =
        """{"values":[{"name":"N","values":[{"x":"2026-08-01","y":790.0},{"x":"2026-09-01","y":801.0},{"x":"2026-10-01","y":812.5}],"firstRealIndex":0}],""" +
            """"x":["2026-08-01","2026-09-01","2026-10-01"]}"""

    private const val PARTS_OWNER = """{"success":true,"total":2,"page":1,"page_size":60,"parts":[
        {"part_number":"3039","image_local":"/beispiel/teil2.png","color_id":1,"part_name":"Slope 45 2 x 2","color_name":"Blue","color_hex":"0055BF","total_quantity":30,"is_spare":false},
        {"part_number":"3001","image_local":"/beispiel/teil1.png","color_id":5,"part_name":"Brick 2 x 4","color_name":"Red","color_hex":"C91A09","total_quantity":12,"is_spare":false}]}"""
    private const val PARTS_GUEST = """{"success":true,"total":2,"page":1,"page_size":60,"parts":[
        {"part_number":"3039","image":"/beispiel/teil2.png","image_local":"/beispiel/teil2.png","color_id":1,"part_name":"Slope 45 2 x 2","color_name":"Blue","color_hex":"0055BF","quantity":30,"total_quantity":30,"is_spare":false},
        {"part_number":"3001","image":"/beispiel/teil1.png","image_local":"/beispiel/teil1.png","color_id":5,"part_name":"Brick 2 x 4","color_name":"Red","color_hex":"C91A09","quantity":12,"total_quantity":12,"is_spare":false}]}"""
    private const val MANUAL_PART =
        """"quantity":3,"condition":"N","conditions":["N"],"image_url":null,"image_local":"/beispiel/teil3.png","avg_price":0.4,""" +
            """"acq_count":1,"used_count":0,"purchase_price":0.3,"unit_price":0.3,"avg_purchase_price":0.3,"part_number":"4073",""" +
            """"bl_part_number":null,"part_name":"Plate Round 1 x 1","color_id":4,"color_name":"Trans-Clear","color_hex":"FCFCFC","""
    private const val FIGS_OWNER = """{"success":true,"total":2,"figs":[
        {"fig_number":"sw0001","image_local":"/beispiel/figur1.png","fig_name":"Luke Skywalker (Pilot Suit)","quantity":2,"conditions":["N"],"source":"set"},
        {"fig_number":"sw0002","image_local":"/beispiel/figur2.png","fig_name":"Han Solo (Brown Legs)","quantity":1,"conditions":["N"],"source":"set"}]}"""
    private const val FIGS_GUEST = """{"success":true,"total":2,"figs":[
        {"fig_number":"sw0001","image":"/beispiel/figur1.png","image_local":"/beispiel/figur1.png","fig_name":"Luke Skywalker (Pilot Suit)","quantity":2,"condition":"N","conditions":["N"],"source":"set"},
        {"fig_number":"sw0002","image":"/beispiel/figur2.png","image_local":"/beispiel/figur2.png","fig_name":"Han Solo (Brown Legs)","quantity":1,"condition":"N","conditions":["N"],"source":"set"}]}"""
    private const val MANUAL_FIG =
        """"quantity":1,"condition":"N","conditions":["N"],"image_url":null,"image_local":"/beispiel/figur3.png","avg_price":12.0,""" +
            """"acq_count":1,"used_count":0,"purchase_price":9.0,"unit_price":9.0,"avg_purchase_price":9.0,"fig_number":"cas432",""" +
            """"bl_fig_number":"cas432","fig_name":"Lion Knight","""

    private class ParityWanted(val number: String, val name: String, val year: Int, val condition: String, val created: String, val market: Double?) {
        fun ownerJson() = """{"set_number":"$number","image_local":"/beispiel/set2.png","name":"$name","year":$year,"num_parts":1000,""" +
            """"condition":"$condition","user_id":1,"created_at":"$created","market_price":${market ?: "null"},"currency":"CHF","owned":false}"""
        fun guestJson() = """{"set_number":"$number","image":"/beispiel/set2.png","image_local":"/beispiel/set2.png","name":"$name","year":$year,""" +
            """"pieces":1000,"num_parts":1000,"condition":"$condition","created_at":"$created","market_price":${market ?: "null"},"currency":"CHF","owned":false}"""
    }

    private val WANTED = listOf(
        ParityWanted("10305-1", "Lion Knights' Castle", 2022, "N", "2026-08-21T09:00:00Z", 399.9),
        ParityWanted("42115-1", "Lamborghini Sián FKP 37", 2020, "U", "2026-09-05T18:30:00Z", null),
    )

    private const val OVERVIEW_BODY = """"as_of":"2026-10-29T08:00:00.000Z","currency":"CHF","prices_oldest_at":"2026-10-28T06:00:00.000Z",
        "cards":{"cost_basis":1500.0,"market_value":1712.4,"pnl_amount":212.4,"pnl_percent":14.2,"total_paid":1680.0,
            "total_market_value":1712.4,"cost_partial":true,"value_partial":false},
        "positions":{"total":3,"valued":2,"without_market_price":1,"without_purchase_price":0,"estimated_purchase_prices":0,"foreign_currency_purchases":0},
        "excluded":{"without_market_price_cost":180.0,"without_purchase_price_value":0.0},
        "sections":{"sets":{"purchase":1680.0,"value":1712.4},"parts":{"purchase":0.9,"value":1.2},"figs":{"purchase":9.0,"value":12.0}},
        "price_range":{"min":1600.0,"avg":1712.4,"max":1840.0},"day_change":null,
        "chart":{"period":"month","resolution":"day","enough_history":true,
            "points":[{"date":"2026-10-27","value":1690.0,"x_frac":0.0,"y_frac":0.6333},{"date":"2026-10-28","value":1701.0,"x_frac":0.5,"y_frac":0.67},
                {"date":"2026-10-29","value":1712.4,"x_frac":1.0,"y_frac":0.708}],
            "x_ticks":[{"date":"2026-10-27","x_frac":0.0,"label_kind":"day"},{"date":"2026-10-29","x_frac":1.0,"label_kind":"day"}],
            "y_ticks":[{"value":1500.0,"frac":0.0},{"value":1800.0,"frac":1.0}],
            "reference_line":{"value":1500.0,"frac":0.0},"change":{"percent":1.33,"since":"2026-10-27","from":1690.0,"to":1712.4}}"""

    private fun valuedOwner(s: ParitySet) = """{"set_number":"${s.number}","image_local":"${s.image}","name":"${s.name}","year":${s.year},""" +
        """"quantity":${s.quantity},"condition":"${s.condition}","conditions":["${s.condition}"],"avg_price":${s.market ?: "null"},""" +
        """"qty_avg_price":${s.market ?: "null"},"value_total":${(s.market ?: 0.0) * s.quantity},"purchase_price":${s.purchase},""" +
        """"purchase_total":${s.purchase * s.quantity},"pnl_percent":${s.pnl ?: "null"},"no_price":${s.market == null},"bl_unknown":false,""" +
        """"price_pending":false,"from_cache":true,"is_fallback":false,"mixed":false,"user_id":1,"added_at":"${s.added}",""" +
        """"acquisitions":[{"id":1,"condition":"${s.condition}","quantity":${s.quantity},"purchase_price":${s.purchase},""" +
        """"purchase_total":${s.purchase * s.quantity},"avg_price":${s.market ?: "null"},"value_total":${(s.market ?: 0.0) * s.quantity},"pnl_percent":${s.pnl ?: "null"}}]}"""

    private fun valuedGuest(s: ParitySet) = """{"set_number":"${s.number}","image_url":null,"image_local":"${s.image}","name":"${s.name}","year":${s.year},""" +
        """"quantity":${s.quantity},"condition":"${s.condition}","conditions":["${s.condition}"],"avg_price":${s.market ?: "null"},""" +
        """"qty_avg_price":${s.market ?: "null"},"value_total":${(s.market ?: 0.0) * s.quantity},"purchase_price":${s.purchase},""" +
        """"purchase_total":${s.purchase * s.quantity},"pnl_percent":${s.pnl ?: "null"},"no_price":${s.market == null},"bl_unknown":false,""" +
        """"price_pending":false,"error":null,"error_code":null,"added_at":"${s.added}","min_price":null,"max_price":null,""" +
        """"acquisitions":[{"condition":"${s.condition}","quantity":${s.quantity},"created_at":"${s.added.take(10)}","purchase_price":${s.purchase},""" +
        """"purchase_total":${s.purchase * s.quantity},"avg_price":${s.market ?: "null"},"value_total":${(s.market ?: 0.0) * s.quantity},""" +
        """"pnl_percent":${s.pnl ?: "null"},"price_estimated":false}]}"""

    private const val PART_STATS = """{"unique_parts":2,"unique_colors":2,"total_parts":42,"manual_parts":3}"""
    private const val COLORS = """[{"color_name":"Blue","color_hex":"0055BF","unique_parts":1,"total_quantity":30},{"color_name":"Red","color_hex":"C91A09","unique_parts":1,"total_quantity":12}]"""
    private const val CATEGORIES = """[{"category_name":"Bricks","label":"Bricks","unique_parts":2,"total_quantity":42}]"""
    private val falcon = SETS.first()

    /** The owner's server: the sample world's answers with this collection in place of the sample's. */
    val OWNER: Array<Pair<String, String>> = (
        SampleWorld.RESPONSES.toMap() + mapOf(
            "/api/v2/sets" to """{"success":true,"count":3,"total":3,"themes":["Icons","Ideas","Star Wars"],"sets":[${SETS.joinToString(",") { it.ownerJson() }}]}""",
            "/api/v2/stats" to """{"success":true,"stats":{"currency":"CHF","default_condition":"N","total_sets":3,"total_quantity":4,"total_pieces":28757,""" +
                """"total_instructions":1,"total_parts":45,"set_parts":42,"manual_parts":3,"total_minifigs":4}}""",
            "/api/v2/finance/pnl" to """{"success":true,"currency":"CHF","total":3,"page":1,"page_size":3,"totals":{"purchase":"1680.00","current":"1712.40"},""" +
                """"sets":[${SETS.joinToString(",") { it.pnlRow() }}]}""",
            "/api/v2/sets/75192-1" to """{"success":true,"set":${falcon.ownerJson()}}""",
            "/api/v2/sets/75192-1/price" to """{"success":true,"set_number":"75192-1","currency":"CHF","avg_price":812.5,"qty_avg_price":812.5,"pnl_amount":112.5}""",
            "/api/v2/sets/75192-1/price-history" to """{"success":true,"set_number":"75192-1","currency":"CHF",""" +
                """"by_condition":{"N":{"market_price":812.5,"purchase_price":700.0,"pnl_pct":"16.1","pnl_percent":16.1}},"chart":$CHART,""" +
                """"pnl_percent":16.1,"purchase_price":700.0}""",
            "/api/v2/sets/75192-1/acquisitions" to """{"success":true,"acquisitions":[{"id":1,"quantity":1,"purchase_price":700.0,"condition":"N",""" +
                """"currency":"CHF","created_at":"2026-03-14T10:00:00Z"}]}""",
            "/api/v2/parts" to PARTS_OWNER,
            "/api/v2/parts/stats" to """{"success":true,"stats":$PART_STATS}""",
            "/api/v2/parts/colors" to """{"success":true,"colors":$COLORS}""",
            "/api/v2/parts/categories" to """{"success":true,"categories":$CATEGORIES}""",
            "/api/v2/parts/manual" to """{"success":true,"total":1,"page":1,"page_size":100,"parts":[{"id":11,"user_id":1,$MANUAL_PART"category_name":null}]}""",
            "/api/v2/minifigs" to FIGS_OWNER,
            "/api/v2/minifigs/stats" to """{"success":true,"stats":{"unique_figs":3,"types":3,"total_quantity":4,"manual":1}}""",
            "/api/v2/minifigs/manual" to """{"success":true,"total":1,"page":1,"page_size":100,"figs":[{"id":12,"user_id":1,${MANUAL_FIG.trimEnd(',')}}]}""",
            "/api/v2/wanted" to """{"success":true,"total":2,"page":1,"page_size":60,"item":[${WANTED.joinToString(",") { it.ownerJson() }}]}""",
            "/api/v2/finance/overview" to """{"success":true,$OVERVIEW_BODY}""",
            "/api/v2/finance/valuation" to """{"success":true,"currency":"CHF","total":3,"page":1,"page_size":3,"value_total":1712.4,""" +
                """"sets":[${SETS.joinToString(",") { valuedOwner(it) }}],"totals":{"min":"1600.00","avg":"1712.40","max":"1840.00","qty_avg":"1712.40"}}""",
            "/api/v2/finance/parts-valuation" to """{"success":true,"currency":"CHF","total":1,"page":1,"page_size":1,"value_total":1.2,""" +
                """"parts":[{"id":11,"user_id":1,$MANUAL_PART"value_total":1.2,"purchase_total":0.9}]}""",
            "/api/v2/finance/minifigs-valuation" to """{"success":true,"currency":"CHF","total":1,"page":1,"page_size":1,"value_total":12.0,""" +
                """"figs":[{"id":12,"user_id":1,${MANUAL_FIG}"value_total":12.0,"purchase_total":9.0}]}""",
        )
        ).toList().toTypedArray()

    private const val SHARE = """{"owner_name":"Anna","views":["sets","parts","minifigs","wanted","finances"],"show_purchase_prices":true,""" +
        """"expires_at":"2027-03-12T10:00:00Z","currency":"CHF"}"""

    /** The same collection as a guest of a share with every view and purchase prices reads it. */
    val GUEST: Array<Pair<String, String>> = arrayOf(
        "/api/v2/share/open" to """{"success":true,"sent":true}""",
        "/api/v2/share/confirm" to """{"success":true,"share":$SHARE,"guest_token":"parity-guest-token"}""",
        "/api/v2/share/info" to """{"success":true,"share":$SHARE}""",
        "/api/v2/share/stats" to """{"success":true,"stats":{"currency":"CHF","total_sets":3,"total_quantity":4,"total_pieces":28757,""" +
            """"total_instructions":1,"total_parts":45,"set_parts":42,"manual_parts":3,"total_minifigs":4}}""",
        "/api/v2/share/sets" to """{"success":true,"total":3,"count":3,"currency":"CHF","themes":["Icons","Ideas","Star Wars"],""" +
            """"page":1,"page_size":60,"sets":[${SETS.joinToString(",") { it.guestJson() }}]}""",
        "/api/v2/share/sets/75192-1" to """{"success":true,"currency":"CHF","set":${falcon.guestJson()},"instructions":[$INSTRUCTION_GUEST],"pnl_amount":112.5}""",
        "/api/v2/share/sets/75192-1/price-history" to """{"success":true,"set_number":"75192-1","currency":"CHF","history_new":[],"history_used":[],""" +
            """"by_condition":{"N":{"market_price":812.5,"purchase_price":700.0,"pnl_percent":16.1}},"chart":$CHART}""",
        "/api/v2/share/sets/75192-1/acquisitions" to """{"success":true,"acquisitions":[{"created_at":"2026-03-14","condition":"N","quantity":1,""" +
            """"purchase_price":700.0,"currency":"CHF","price_estimated":false}]}""",
        "/api/v2/share/parts" to PARTS_GUEST,
        "/api/v2/share/parts/stats" to """{"success":true,"stats":$PART_STATS}""",
        "/api/v2/share/parts/colors" to """{"success":true,"colors":$COLORS}""",
        "/api/v2/share/parts/categories" to """{"success":true,"categories":$CATEGORIES}""",
        "/api/v2/share/parts/manual" to """{"success":true,"total":1,"page":1,"page_size":100,"parts":[{$MANUAL_PART"category_name":null,"created_at":null}]}""",
        "/api/v2/share/minifigs" to FIGS_GUEST,
        "/api/v2/share/minifigs/stats" to """{"success":true,"stats":{"types":3,"total_quantity":4,"manual":1}}""",
        "/api/v2/share/minifigs/manual" to """{"success":true,"total":1,"page":1,"page_size":100,"figs":[{${MANUAL_FIG.trimEnd(',')}}]}""",
        "/api/v2/share/wanted" to """{"success":true,"total":2,"page":1,"page_size":60,"currency":"CHF","items":[${WANTED.joinToString(",") { it.guestJson() }}]}""",
        "/api/v2/share/finances/overview" to """{"success":true,$OVERVIEW_BODY}""",
        "/api/v2/share/finances/sets" to """{"success":true,"total":3,"page":1,"page_size":3,"currency":"CHF","value_total":1712.4,""" +
            """"sets":[${SETS.joinToString(",") { valuedGuest(it) }}]}""",
        "/api/v2/share/finances/parts" to """{"success":true,"total":1,"page":1,"page_size":1,"currency":"CHF","value_total":1.2,""" +
            """"parts":[{$MANUAL_PART"category_name":null,"value_total":1.2,"purchase_total":0.9,"pnl_percent":null,"acquisitions":[]}]}""",
        "/api/v2/share/finances/minifigs" to """{"success":true,"total":1,"page":1,"page_size":1,"currency":"CHF","value_total":12.0,""" +
            """"figs":[{${MANUAL_FIG}"value_total":12.0,"purchase_total":9.0,"pnl_percent":null,"acquisitions":[],""" +
            """"estimated_from_parts":false,"coverage":null}]}""",
    )
}
