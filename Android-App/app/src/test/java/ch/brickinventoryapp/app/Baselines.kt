package ch.brickinventoryapp.app

import ch.brickinventoryapp.testing.Sources
import org.junit.Assert.assertTrue
import java.io.File

/**
 * Numbers that may only fall, in one file (tools/baselines.json), as Web-App/test/baselines.json
 * for the web app: a check is red only above its value. `./gradlew :app:lowerBaselines` measures
 * and writes a lower value back, never a higher one, so nobody sets a limit by hand.
 */
internal object Baselines {
    private val file = File(Sources.project, "tools/baselines.json")
    private val entry = Regex(""""(\w+)":\s*(\d+(?:\.\d+)?)""")
    private val lowering = System.getProperty("baselines.lower") == "true"

    fun values(text: String = file.readText()): Map<String, Double> =
        entry.findAll(text).associate { it.groupValues[1] to it.groupValues[2].toDouble() }

    /** Red when [measured] exceeds the value of [key]; in a lowering run a smaller value is written. */
    @Synchronized
    fun ratchet(key: String, was: String, measured: Number, hint: String = "") {
        val limit = values()[key] ?: error("$key is missing in tools/baselines.json")
        val value = measured.toDouble()
        if (lowering && value < limit) {
            file.writeText(lowered(file.readText(), key, value))
            return
        }
        assertTrue("$was: ${show(value)}, allowed ${show(limit)} (tools/baselines.json, $key). $hint", value <= limit)
    }

    /** The file text with [key] set to [value]; every other line stays as it is. */
    fun lowered(text: String, key: String, value: Double): String =
        text.replace(Regex(""""${Regex.escape(key)}":\s*\d+(?:\.\d+)?""")) { "\"$key\": ${show(value)}" }

    private fun show(v: Double) = if (v == Math.floor(v)) v.toLong().toString() else v.toString()
}
