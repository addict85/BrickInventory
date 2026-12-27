package ch.brickinventoryapp.uishell.auth

import android.app.KeyguardManager
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.core.content.getSystemService
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import ch.brickinventoryapp.auth.AppLock
import ch.brickinventoryapp.auth.AppPinMode
import ch.brickinventoryapp.auth.StrictMode
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.OverlayGuard
import ch.brickinventoryapp.ui.components.SelectionField
import ch.brickinventoryapp.ui.components.ToggleRow
import ch.brickinventoryapp.ui.theme.Spacing

/**
 * What guards the app on this device: the lock after a while in the background, the strict lock and the PIN for
 * devices without a screen lock. One parameter, because setup, settings and the activity need them together; the
 * parts keep their own state, so the holder itself never changes.
 */
@Immutable
public class AppLocks(public val lock: AppLock, public val strict: StrictMode? = null, public val pin: AppPinMode? = null)

/** Covers the app until unlocked; asks on its own when it appears. */
@Composable
public fun AppLockScreen(unlockOn: () -> Unit) {
    OverlayGuard()
    LaunchedEffect(Unit) { unlockOn() }
    Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
        Box(Modifier.fillMaxSize(), Alignment.Center) {
            Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(Spacing.medium)) {
                Text(stringResource(R.string.app_lock_locked), style = MaterialTheme.typography.titleMedium)
                Button(onClick = unlockOn) { Text(stringResource(R.string.app_lock_unlock)) }
            }
        }
    }
}

/** The choice in settings; without a screen lock only turning it off. */
@Composable
public fun AppLockChoice(locks: AppLocks) {
    val lock = locks.lock
    val minutes by lock.minutes.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val possible = remember(context) { context.getSystemService<KeyguardManager>()?.isDeviceSecure == true }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Spacing.small)) {
        Text(
            stringResource(if (possible) R.string.app_lock_hint else R.string.app_lock_without_screen_lock),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        val from = stringResource(R.string.app_lock_from)
        val withNumber = AppLock.CHOICE.associateWith { stringResource(R.string.app_lock_minutes, it) }
        SelectionField(
            label = stringResource(R.string.app_lock_title),
            modifier = Modifier.fillMaxWidth(),
            options = AppLock.CHOICE.map { it to if (it == 0) from else withNumber.getValue(it) },
            chosen = minutes,
            onChoice = lock::setMinutes,
            enabled = possible,
        )
        locks.strict?.let { strict ->
            val on by strict.enabled.collectAsStateWithLifecycle()
            // Turning it off stays possible without a lock; turning it on needs one to authenticate with.
            ToggleRow(
                text = stringResource(R.string.app_lock_strict),
                on = on,
                toggleOn = strict::request,
                hint = stringResource(R.string.app_lock_strict_hint),
                enabled = possible || on,
            )
        }
        // The PIN stands in for the missing screen lock; with one, the strict lock above protects better.
        locks.pin?.let { pin ->
            val pinOn by pin.enabled.collectAsStateWithLifecycle()
            if (!possible || pinOn) AppPinChoice(pin)
        }
    }
}
