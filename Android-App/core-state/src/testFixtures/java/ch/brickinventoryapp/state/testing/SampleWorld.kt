package ch.brickinventoryapp.state.testing

import ch.brickinventoryapp.dataremote.testing.PathServer
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.file.FileReader
import ch.brickinventoryapp.model.file.FileRef
import ch.brickinventoryapp.state.ui.viewmodel.Texts
import kotlinx.coroutines.Dispatchers

/**
 * A test server with the sample responses and the services against it: every area's photos and
 * flows show the same collection, so a moved photo shows the same numbers. One per test; [close]
 * tears it down again.
 */
open class SampleWorld(
    val texts: Texts = NumbersTexts,
    /** Another collection than the sample's, e.g. one record that a share's guest sees as well. */
    responses: Array<Pair<String, String>> = RESPONSES,
) : AutoCloseable {
    val paths = PathServer(*responses)
    val t = TestServices(paths.onTick(), texts, io = Dispatchers.Main).also { d -> d.session.currencyAdopted(CurrencyCode.CHF) }

    override fun close() {
        t.cleanUp()
        paths.server.shutdown()
    }

    companion object {
        const val SET = "75192-1"

        val RESPONSES = arrayOf(
            // One currency (CHF) and the same prices everywhere: the Falcon costs 812.50 in gallery,
            // detail and finances, bought for 700.00; the Titanic 449.95 per piece.
            "/api/v2/sets" to """{"success":true,"total":3,"sets":[
                {"set_number":"75192-1","image_local":"/beispiel/set1.png","name":"Millennium Falcon","year":2017,"theme":"Star Wars","quantity":1,"num_parts":7541},
                {"set_number":"10294-1","image_local":"/beispiel/set2.png","name":"Titanic","year":2021,"theme":"Icons","quantity":2,"num_parts":9090},
                {"set_number":"21318-1","image_local":"/beispiel/set3.png","name":"Baumhaus","year":2019,"theme":"Ideas","quantity":1,"num_parts":3036}]}""",
            "/api/v2/stats" to """{"success":true,"stats":{"total_sets":3,"total_quantity":4,"total_pieces":28757,"total_instructions":2,"total_parts":82,"total_minifigs":3,"set_parts":42,"manual_parts":40}}""",
            // The tree house has no market price yet: the header card computes over the two
            // other positions (1500 + 212.40 = 1712.40) and names it in the basis row, the
            // gallery tile shows its purchase price as such (kachel_quelle "kauf").
            "/api/v2/finance/pnl" to """{"success":true,"currency":"CHF","totals":{"purchase":"1680.00","current":"1712.40","pnl_percent":14.2,
                "grand_total":"1712.40","sets_purchase":"1680.00","positions":3,"positions_valued":2,"positions_without_market_price":1,
                "positions_without_purchase_price":0,"baseline_cost":"1500.00","baseline_market_value":"1712.40","baseline_pnl_amount":"212.40",
                "cost_without_market_price":"180.00","market_value_without_purchase_price":"0.00"},"sets":[
                {"set_number":"75192-1","quantity":1,"current_price":812.5,"baseline_price":700,"pnl_pct":"16.1","tile_price":812.5,"tile_pnl_pct":16.1,"tile_source":"market"},
                {"set_number":"10294-1","quantity":2,"current_price":449.95,"baseline_price":400,"pnl_pct":"12.5","tile_price":449.95,"tile_pnl_pct":12.5,"tile_source":"market"},
                {"set_number":"21318-1","quantity":1,"current_price":null,"baseline_price":180,"tile_price":180.0,"tile_pnl_pct":null,"tile_source":"purchase"}]}""",
            // Like the server (`src/finances/calculation/valuation.ts`): wert_gesamt, purchase price, P&L and
            // one row per acquisition with condition. Without wert_gesamt every row shows „noch kein Preis“ below a filled header tile.
            "/api/v2/finance/valuation" to """{"success":true,"currency":"CHF","sets":[
                {"set_number":"75192-1","image_local":"/beispiel/set1.png","name":"Millennium Falcon","quantity":1,"avg_price":812.5,"qty_avg_price":812.5,
                 "min_price":760.0,"max_price":880.0,"total_avg":"812.50","value_total":812.5,"purchase_price":700.0,"purchase_total":700.0,"pnl_percent":16.1,
                 "acquisitions":[{"id":1,"condition":"N","quantity":1,"purchase_price":700.0,"purchase_total":700.0,"avg_price":812.5,
                                  "total_avg":"812.50","value_total":812.5,"pnl_percent":16.1}]},
                {"set_number":"10294-1","image_local":"/beispiel/set2.png","name":"Titanic","quantity":2,"avg_price":449.95,"qty_avg_price":449.95,
                 "min_price":420.0,"max_price":480.0,"total_avg":"899.90","value_total":899.9,"purchase_price":400.0,"purchase_total":800.0,"pnl_percent":12.5,
                 "acquisitions":[{"id":2,"condition":"N","quantity":2,"purchase_price":400.0,"purchase_total":800.0,"avg_price":449.95,
                                  "total_avg":"899.90","value_total":899.9,"pnl_percent":12.5}]},
                {"set_number":"21318-1","image_local":"/beispiel/set3.png","name":"Baumhaus","quantity":1,"purchase_price":180.0,"purchase_total":180.0,"no_price":true,
                 "acquisitions":[{"id":3,"condition":"N","quantity":1,"purchase_price":180.0,"purchase_total":180.0}]}],
                "totals":{"min":"1600.00","avg":"1712.40","max":"1840.00","qty_avg":"1712.40"}}""",
            // Like the server's overview: the same basis as /pnl above, chart, ticks and price range placed by it.
            "/api/v2/finance/overview" to """{"success":true,"as_of":"2026-10-29T08:00:00.000Z","currency":"CHF",
                "prices_oldest_at":"2026-10-28T06:00:00.000Z",
                "cards":{"cost_basis":1500.0,"market_value":1712.4,"pnl_amount":212.4,"pnl_percent":14.2,"total_paid":1680.0,
                    "total_market_value":1712.4,"cost_partial":true,"value_partial":false},
                "positions":{"total":3,"valued":2,"without_market_price":1,"without_purchase_price":0,"estimated_purchase_prices":0,
                    "foreign_currency_purchases":0},
                "excluded":{"without_market_price_cost":180.0,"without_purchase_price_value":0.0},
                "sections":{"sets":{"purchase":1680.0,"value":1712.4},"parts":{"purchase":0.0,"value":0.0},"figs":{"purchase":0.0,"value":0.0}},
                "price_range":{"min":1600.0,"avg":1712.4,"max":1840.0},
                "chart":{"period":"week","resolution":"day","enough_history":true,
                    "points":[{"date":"2026-10-27","value":1690.0,"x_frac":0.0,"y_frac":0.6333},
                        {"date":"2026-10-28","value":1701.0,"x_frac":0.5,"y_frac":0.67},
                        {"date":"2026-10-29","value":1712.4,"x_frac":1.0,"y_frac":0.708}],
                    "x_ticks":[{"date":"2026-10-27","x_frac":0.0,"label_kind":"day"},{"date":"2026-10-28","x_frac":0.5,"label_kind":"day"},
                        {"date":"2026-10-29","x_frac":1.0,"label_kind":"day"}],
                    "y_ticks":[{"value":1500.0,"frac":0.0},{"value":1600.0,"frac":0.3333},{"value":1700.0,"frac":0.6667},{"value":1800.0,"frac":1.0}],
                    "reference_line":{"value":1500.0,"frac":0.0},
                    "change":{"percent":1.33,"since":"2026-10-27","from":1690.0,"to":1712.4}}}""",
            "/api/v2/finance/parts-valuation" to """{"success":true,"currency":"CHF","parts":[],"total_value":"0.00"}""",
            "/api/v2/finance/minifigs-valuation" to """{"success":true,"currency":"CHF","figs":[],"total_value":"0.00"}""",
            // Real, long names as in the catalog: a photo full of „Name unbekannt“ showed
            // neither wrapping nor truncation.
            "/api/v2/parts" to """{"success":true,"total":3,"parts":[
                {"part_number":"3001","image_local":"/beispiel/teil1.png","color_id":5,"part_name":"Brick 2 x 4","color_name":"Red","total_quantity":12},
                {"part_number":"3039","image_local":"/beispiel/teil2.png","color_id":1,"part_name":"Slope 45 2 x 2 with Bottom Pin","color_name":"Blue","total_quantity":30},
                {"part_number":"4073","image_local":"/beispiel/teil3.png","color_id":4,"part_name":"Plate Round 1 x 1 with Solid Stud","color_name":"Trans-Clear","total_quantity":40}]}""",
            "/api/v2/parts/manual" to """{"success":true,"parts":[]}""",
            "/api/v2/parts/stats" to """{"success":true,"stats":{"unique_parts":3,"unique_colors":3,"total_parts":82,"manual_parts":0}}""",
            "/api/v2/minifigs" to """{"success":true,"figs":[
                {"fig_number":"sw0001","image_local":"/beispiel/figur1.png","fig_name":"Luke Skywalker (Pilot Suit, White Helmet)","quantity":2},
                {"fig_number":"sw0002","image_local":"/beispiel/figur2.png","fig_name":"Han Solo (Brown Legs with Holster Pattern)","quantity":1}]}""",
            "/api/v2/minifigs/manual" to """{"success":true,"figs":[]}""",
            "/api/v2/minifigs/stats" to """{"success":true,"stats":{"types":2,"total_quantity":3,"manual":0}}""",
            // Three wishlist cases: with price and alert, without price („Preis folgt“), already present.
            "/api/v2/wanted" to """{"success":true,"item":[
                {"set_number":"10305-1","image_local":"/beispiel/set1.png","name":"Lion Knights' Castle","year":2022,"condition":"N","user_id":1,"created_at":"2026-08-21T09:00:00Z",
                 "market_price":399.9,"currency":"CHF","alarm":{"direction":"below","threshold":349.0,"triggered":false}},
                {"set_number":"42115-1","image_local":"/beispiel/set3.png","name":"Lamborghini Sián FKP 37","year":2020,"condition":"U","user_id":1,"created_at":"2026-09-05T18:30:00Z","currency":"CHF"},
                {"set_number":"10294-1","image_local":"/beispiel/set2.png","name":"Titanic","year":2021,"condition":"N","user_id":1,"created_at":"2026-10-12T07:15:00Z","market_price":449.95,"currency":"CHF","owned":true}]}""",
            "/api/v2/sets/75192-1" to """{"success":true,"quantity":1,"set":{"set_number":"75192-1","image_local":"/beispiel/set1.png","name":"Millennium Falcon","year":2017,
                "theme":"Star Wars","quantity":1,"num_parts":7541,"minifigs":7,"added_at":"2026-03-14T10:00:00Z","avg_purchase_price":700.0}}""",
            "/api/v2/sets/75192-1/price" to """{"success":true,"set_number":"75192-1","currency":"CHF","avg_price":812.5,"min_price":760.0,"max_price":880.0,"qty_avg_price":812.5,"pnl_amount":112.5}""",
            "/api/v2/sets/75192-1/price-history" to """{"success":true,"set_number":"75192-1","currency":"CHF",
                "by_condition":{"N":{"market_price":812.5,"purchase_price":700.0,"pnl_pct":"16.1","pnl_percent":16.1}},
                "chart":{"values":[{"name":"N","values":[{"x":"2026-08-01","y":790.0},{"x":"2026-09-01","y":801.0},{"x":"2026-10-01","y":812.5}],"firstRealIndex":0}],
                         "x":["2026-08-01","2026-09-01","2026-10-01"]},
                "pnl_percent":16.1,"purchase_price":700.0}""",
            "/api/v2/sets/75192-1/acquisitions" to """{"success":true,"acquisitions":[
                {"id":1,"quantity":1,"purchase_price":700.0,"condition":"N","currency":"CHF","created_at":"2026-03-14T10:00:00Z"}]}""",
            "/api/v2/sets/75192-1/alert" to """{"success":true,"alerts":[]}""",
        )

        /** No file to read: the destinations under test pick none. */
        val noFiles = object : FileReader { override suspend fun read(file: FileRef): Pair<String?, ByteArray>? = null }
    }
}
