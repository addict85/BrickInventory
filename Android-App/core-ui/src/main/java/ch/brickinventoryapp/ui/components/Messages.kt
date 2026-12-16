package ch.brickinventoryapp.ui.components

import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.ProvidableCompositionLocal
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier

/**
 * The app's one message host (AppNavigation). ViewModels report through it; a screen that kept a host of its
 * own left their messages waiting until the next tab, and the queue blocked every message after them.
 */
public val LocalMessages: ProvidableCompositionLocal<SnackbarHostState?> = staticCompositionLocalOf { null }

/** The host an outer scaffold already shows; a scaffold nested in it (detail next to its list) adds no second. */
public val LocalShownMessages: ProvidableCompositionLocal<SnackbarHostState?> = staticCompositionLocalOf { null }

/** The app's message host; a preview or test without the app gets one of its own. */
@Composable
public fun rememberMessages(): SnackbarHostState {
    val app = LocalMessages.current
    return app ?: remember { SnackbarHostState() }
}

/** A scaffold's snackbar slot for [state]; empty where an outer scaffold already shows it. */
@Composable
public fun MessageHost(state: SnackbarHostState, modifier: Modifier = Modifier) {
    if (LocalShownMessages.current !== state) SnackbarHost(state, modifier)
}
