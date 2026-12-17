package ch.brickinventoryapp.app

import androidx.compose.runtime.Composable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.navigation.NavHostController
import androidx.navigation.compose.rememberNavController

/**
 * While the app lock stands, [content] is not composed at all: dialogs and sheets are windows of their own
 * above the lock screen, and a route underneath would still hold voucher numbers and PINs. The NavController
 * lives outside the gate and the saveable state is kept by key, so unlocking returns to the same screen.
 * Both live per [session] (SessionScope): a sign-out starts the next user on fresh ViewModels and an empty back stack.
 */
@Composable
internal fun LockGate(locked: Boolean, session: Long = 0L, content: @Composable (NavHostController) -> Unit) {
    SessionScope(session) {
        val navController = rememberNavController()
        val saved = rememberSaveableStateHolder()
        if (!locked) saved.SaveableStateProvider(UNLOCKED) { content(navController) }
    }
}

private const val UNLOCKED = "unlocked"
