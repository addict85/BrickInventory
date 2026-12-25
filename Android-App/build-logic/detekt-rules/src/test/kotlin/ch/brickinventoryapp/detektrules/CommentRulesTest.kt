package ch.brickinventoryapp.detektrules

import org.junit.Test

/**
 * Table test of LongComment: each row a piece of Kotlin and the findings it must give.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   A  textLines() counting the delimiter lines too → red on "a KDoc of five lines between its delimiters"
 *   B  lineRun() never extends (every `//` line its own comment) → red on "six line comments in a row"
 *   C  a run counting every `//` line of the file, across blank lines → red on "two runs split by a blank line"
 */
class CommentRulesTest {

    private val rule = LongComment(config("LongComment" to mapOf("maxLines" to 5)))

    private fun kdoc(lines: Int) = "/**\n" + (1..lines).joinToString("") { " * line $it\n" } + " */\nfun f() = 1\n"

    private fun slashes(lines: Int) = (1..lines).joinToString("") { "// line $it\n" }

    @Test
    fun `LongComment allows five lines and reports the sixth`() {
        table(rule,
            "a KDoc of five lines between its delimiters" to (kdoc(5) to 0),
            "a KDoc of six lines" to (kdoc(6) to 1),
            "a one-line KDoc" to ("/** why */\nfun f() = 1\n" to 0),
            "a block comment of six lines" to ("/*\n" + (1..6).joinToString("") { " line $it\n" } + "*/\nval x = 1\n" to 1),
            "five line comments in a row" to (slashes(5) + "val x = 1\n" to 0),
            "six line comments in a row" to (slashes(6) + "val x = 1\n" to 1),
            "six line comments inside a function" to ("fun f() {\n" + slashes(6) + "    println()\n}\n" to 1),
            "two runs split by a blank line" to (slashes(3) + "\n" + slashes(3) + "val x = 1\n" to 0),
            "two runs split by code" to (slashes(4) + "val x = 1\n" + slashes(4) + "val y = 2\n" to 0),
        )
    }
}
