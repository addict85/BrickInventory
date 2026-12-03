package ch.brickinventoryapp.ui.components

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.ProvidableCompositionLocal
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import ch.brickinventoryapp.auth.StepGuard
import ch.brickinventoryapp.auth.WithoutLock
import ch.brickinventoryapp.auth.forTarget
import ch.brickinventoryapp.model.step.StepAction
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.theme.windowSurface

/**
 * Without a provider, nothing happens: if an activity forgot it, the protection would otherwise
 * be silently off. MainActivity sets DevicesStepProtection, tests their own.
 */
public val LocalStepGuard: ProvidableCompositionLocal<StepGuard> = staticCompositionLocalOf { StepGuard { _, _ -> } }

/** The follow-up question for [WithoutLock]; tapping away cancels it, an overlapping tap doesn't count. */
@Composable
public fun WithoutLockWarning(withoutLock: WithoutLock) {
    val w = withoutLock.waiting.collectAsState().value ?: return
    val title = stringResource(R.string.step_without_lock_title)
    AlertDialog(
        containerColor = windowSurface(),
        onDismissRequest = withoutLock::cancel,
        modifier = Modifier.semantics { paneTitle = title },
        title = { Text(title, Modifier.semantics { heading() }) },
        text = {
            OverlayGuard()
            Text(stringResource(R.string.step_without_lock_text, w.reason))
        },
        confirmButton = {
            TextButton(onClick = withoutLock::proceed) { Text(stringResource(R.string.step_without_lock_next)) }
        },
        dismissButton = {
            TextButton(onClick = withoutLock::cancel) { Text(stringResource(R.string.common_cancel)) }
        },
    )
}

/**
 * Shows [content] only after confirmation and asks on its own when it opens.
 * If the app leaves the foreground, the area is locked again.
 */
@Composable
public fun StepLock(reason: String, action: StepAction = StepAction.LOCAL, content: @Composable () -> Unit) {
    // A page behind the screen lock is sensitive: no tap slipped in underneath.
    OverlayGuard()
    val basis = LocalStepGuard.current
    val protection = remember(basis, action) { basis.forTarget(action) }
    var unlocked by remember { mutableStateOf(false) }
    val question = { protection.confirm(reason) { unlocked = true } }
    LaunchedEffect(protection) { if (!unlocked) question() }
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { unlocked = false }
    if (unlocked) {
        content()
    } else {
        Box(Modifier.fillMaxSize(), Alignment.Center) {
            Button(onClick = question) { Text(stringResource(R.string.step_unlock)) }
        }
    }
}
