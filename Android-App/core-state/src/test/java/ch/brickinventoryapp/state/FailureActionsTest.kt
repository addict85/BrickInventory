package ch.brickinventoryapp.state

import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.state.ui.errorAction
import ch.brickinventoryapp.state.ui.errorMessage
import ch.brickinventoryapp.state.ui.errorTextId
import ch.brickinventoryapp.state.ui.loadError
import ch.brickinventoryapp.uistate.ErrorAction
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Test

/**
 * Every kind of [Outcome.Failure] has a text and a way out (retry, sign in, settings), and the loaded state
 * carries that way out. The kinds come from the class itself, not from a list here: a new nested kind without
 * an example fails the first test. Java reflection (`declaredClasses`) stands in for Kotlin's sealedSubclasses,
 * since kotlin-reflect is not on the test classpath; Kotlin keeps the kinds nested in Failure.
 *
 * Counter-checks (measured 22.12.2026, each alone):
 *   A  errorAction() maps Rejected to RETRY → red “every failure kind has a text and its action”
 *   B  errorAction() maps Plaintext to RETRY → red there too
 *   C  loadError() without errorAction(f) (Load.Failure keeps the default RETRY) → red
 *      “a failed fetch carries the action of its kind”
 */
class FailureActionsTest {

    private val examples: Map<Class<*>, Outcome.Failure> = listOf(
        Outcome.Failure.Network(), Outcome.Failure.Timeout, Outcome.Failure.Cancelled, Outcome.Failure.EmptyResponse(),
        Outcome.Failure.Rejected(), Outcome.Failure.Server(503), Outcome.Failure.Refusal(), Outcome.Failure.Plaintext,
        Outcome.Failure.Unknown(),
    ).associateBy { it.javaClass }

    private val expected = mapOf(
        Outcome.Failure.Rejected::class.java to ErrorAction.LOGIN,
        Outcome.Failure.Plaintext::class.java to ErrorAction.SETTINGS,
    )

    private val kinds = Outcome.Failure::class.java.declaredClasses
        .filter { Outcome.Failure::class.java.isAssignableFrom(it) && it != Outcome.Failure::class.java }

    @Test
    fun `every failure kind has an example`() {
        assertEquals(9, kinds.size)
        assertEquals(kinds.map { it.simpleName }.sorted(), examples.keys.map { it.simpleName }.sorted())
    }

    @Test
    fun `every failure kind has a text and its action`() {
        for (kind in kinds) {
            val f = examples.getValue(kind)
            assertNotEquals("${kind.simpleName} has no text", 0, errorTextId(f))
            assertEquals(kind.simpleName, expected[kind] ?: ErrorAction.RETRY, errorAction(f))
        }
    }

    @Test
    fun `a failed fetch carries the action of its kind`() {
        for (kind in kinds) {
            val f = examples.getValue(kind)
            val load = loadError(f)
            assertEquals(kind.simpleName, errorAction(f), load.action)
            assertEquals(kind.simpleName, errorMessage(f), load.message)
        }
        assertEquals(ErrorAction.LOGIN, loadError(Outcome.Failure.Rejected()).action)
        assertEquals(ErrorAction.SETTINGS, loadError(Outcome.Failure.Plaintext).action)
    }
}
