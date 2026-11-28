package ch.brickinventoryapp.state.testing

import android.content.Context
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.state.ui.errorTextArgument
import ch.brickinventoryapp.state.ui.errorTextId
import ch.brickinventoryapp.state.ui.viewmodel.Texts

/**
 * Texts of the ViewModels from the real resources, so that a photo shows „Serverfehler (500)“
 * instead of the placeholder „fehler“ of the JVM tests (NumbersTexts).
 */
class ContextTexts(private val ctx: Context) : Texts {
    override fun text(id: Int, vararg args: Any?): String =
        if (args.isEmpty()) ctx.getString(id) else ctx.getString(id, *args)
    override fun quantity(id: Int, count: Int, vararg args: Any?): String =
        ctx.resources.getQuantityString(id, count, *args)
    override fun message(error: Outcome.Failure): String {
        if (error.message.isNotBlank()) return error.message
        val id = errorTextId(error)
        return errorTextArgument(error)?.let { text(id, it) } ?: text(id)
    }
    override fun loggedIn() = true
}
