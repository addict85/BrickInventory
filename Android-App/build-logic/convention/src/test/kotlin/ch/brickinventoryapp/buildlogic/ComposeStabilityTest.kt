package ch.brickinventoryapp.buildlogic

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * The Compose compiler report as composeStabilityCheck reads it: an unstable parameter and a restartable
 * composable that cannot be skipped are reported, unless an exception names them.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   B  the skippable check dropped → red "a restartable composable that cannot skip is reported"
 *
 * Counter-checks (planned, verify in test phase):
 *   A  composablesOf() without the `unstable` branch → red "an unstable parameter is reported"
 *   C  matches() comparing literally (no `*`) → red "an exception with a pattern excuses its parameters"
 *   D  close() not called for a one-line header → red "a composable without parameters ends at its line"
 */
class ComposeStabilityTest {

    private val report = """
        restartable skippable scheme("[androidx.compose.ui.UiComposable]") fun PartTile(
          stable part: PartView
          unstable actions: PartsActions
          stable modifier: Modifier? = @static Companion
        )
        restartable scheme("[androidx.compose.ui.UiComposable]") fun PartsScreen(
          unstable vm: PartsViewModel
          stable onOpen: Function1<String, Unit>
        )
        restartable skippable scheme("[androidx.compose.ui.UiComposable]") fun Divider()
        fun rememberTiles(
          unstable rows: MutableList<PartView>
        ): PartTiles
    """.trimIndent()

    @Test
    fun `an unstable parameter is reported`() {
        assertEquals(
            listOf("feature-x PartTile.actions: unstable", "feature-x PartsScreen: not skippable", "feature-x PartsScreen.vm: unstable",
                "feature-x rememberTiles.rows: unstable"),
            stabilityViolations("feature-x", report, emptyList()),
        )
    }

    @Test
    fun `a restartable composable that cannot skip is reported`() {
        val screen = composablesOf(report).single { it.name == "PartsScreen" }
        assertEquals(true to false, screen.restartable to screen.skippable)
    }

    @Test
    fun `an exception with a pattern excuses its parameters`() {
        val allowed = listOf("feature-* *.vm  # ViewModel", "feature-x PartsScreen # screen", "feature-x PartTile.actions", "# a comment")
        assertEquals(listOf("feature-x rememberTiles.rows: unstable"), stabilityViolations("feature-x", report, allowed))
        assertEquals("only the pattern reaches another module", 3, stabilityViolations("feature-y", report, allowed).size)
    }

    @Test
    fun `a composable without parameters ends at its line`() {
        assertEquals(listOf("PartTile", "PartsScreen", "Divider", "rememberTiles"), composablesOf(report).map { it.name })
        assertEquals(emptyList<String>(), composablesOf(report).single { it.name == "Divider" }.unstable)
    }
}
