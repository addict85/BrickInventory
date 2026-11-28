package ch.brickinventoryapp.account.ui.screens

import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.os.Build
import android.provider.Settings
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.core.app.NotificationManagerCompat
import androidx.lifecycle.compose.LifecycleResumeEffect
import ch.brickinventoryapp.model.util.PRICE_ALERT_CHANNEL
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.SettingsCard
import ch.brickinventoryapp.ui.components.ToggleRow
import ch.brickinventoryapp.ui.components.withFont
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.title

/**
 * The switch for price-alert notifications on this device; the server's email is
 * the account-wide half. The permission (from Android 13) is asked here for the
 * first time, right next to what it's for. The switch stays on even if
 * it's refused: it says "I want this", the permission "the system allows
 * it" — whoever grants it later gets the notifications without any further action.
 */
@Composable
internal fun PriceAlertCard(an: Boolean, toggleOn: (Boolean) -> Unit) {
    val context = LocalContext.current
    var blocked by rememberSaveable { mutableStateOf(priceAlertsBlocked(context)) }
    // Re-read on every return: the way out of the hint is the system settings.
    LifecycleResumeEffect(context) {
        blocked = priceAlertsBlocked(context)
        onPauseOrDispose { }
    }
    // The answer only changes the hint; the switch keeps the wish either way.
    val question = androidx.activity.compose.rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { blocked = priceAlertsBlocked(context) }

    SettingsCard(
        title = stringResource(R.string.detail_alert),
        icon = Icons.Default.Notifications,
    ) {
        ToggleRow(stringResource(R.string.alert_notify), an, { newValue ->
            // The permission FIRST and on the main thread: it opens a
            // system dialog, and that doesn't belong behind background work.
            if (newValue && Build.VERSION.SDK_INT >= 33) {
                question.launch(android.Manifest.permission.POST_NOTIFICATIONS)
            }
            toggleOn(newValue)
        }, hint = stringResource(R.string.alert_notify_hint))
        if (an && blocked) NotificationsBlockedHint { openNotificationSettings(context) }
    }
}

/**
 * The switch is on, but Android drops the notifications: without this the switch looked
 * like it worked while nothing arrived. Only the system settings can change it.
 */
@Composable
private fun NotificationsBlockedHint(onOpenSettings: () -> Unit) {
    Column(Modifier.fillMaxWidth().padding(top = Spacing.small)) {
        Row(verticalAlignment = Alignment.Top) {
            Icon(Icons.Default.NotificationsOff, null, Modifier.size(withFont(18.dp)),
                tint = MaterialTheme.colorScheme.error)
            Spacer(Modifier.width(Spacing.small))
            Text(stringResource(R.string.alert_notify_blocked), style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        TextButton(onClick = onOpenSettings) { Text(stringResource(R.string.alert_open_system_settings)) }
    }
}

/**
 * Whether Android would drop a price alert: notifications off for the app (from Android 13 also
 * a refused permission) or the price-alert channel muted. The switch only records the wish.
 */
private fun priceAlertsBlocked(context: Context): Boolean {
    val manager = NotificationManagerCompat.from(context)
    if (!manager.areNotificationsEnabled()) return true
    return manager.getNotificationChannel(PRICE_ALERT_CHANNEL)?.importance == NotificationManager.IMPORTANCE_NONE
}

/** This app's notification page; quirky devices without it simply stay where they are. */
private fun openNotificationSettings(context: Context) {
    runCatching {
        context.startActivity(
            Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        )
    }
}
