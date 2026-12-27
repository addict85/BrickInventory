package ch.brickinventoryapp.ui.screens

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.Settings
import androidx.activity.compose.LocalActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.State
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.LifecycleResumeEffect
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.TabletopSplit
import ch.brickinventoryapp.ui.components.announce
import ch.brickinventoryapp.ui.theme.Shapes
import ch.brickinventoryapp.ui.theme.Spacing

/** Whether the camera is allowed, and how to ask for it (see [rememberCameraPermission]). */
@Stable
public class CameraPermission(
    private val uiState: State<Boolean>,
    private val locked: State<Boolean>,
    private val question: () -> Unit,
    private val settings: () -> Unit,
) {
    public val granted: Boolean get() = uiState.value

    /** The system no longer shows a prompt; it can only be allowed in the app's own settings now. */
    public val permanentDenied: Boolean get() = !uiState.value && locked.value

    /** The system's prompt — also when opening the scanner, which is why never settings. */
    public fun requests(): Unit = question()

    /** The button in the hint: if the prompt is locked out, it leads into settings instead of nowhere. */
    public fun allow(): Unit = if (permanentDenied) settings() else question()
}

/**
 * The camera permission via ActivityResult (accompanist-permissions is unmaintained), re-read on every return.
 * A denial without the system wanting a rationale means "don't ask again": only settings help then.
 */
@Composable
public fun rememberCameraPermission(): CameraPermission {
    val context = LocalContext.current
    val activity = LocalActivity.current
    val granted = remember { mutableStateOf(cameraGranted(context)) }
    val locked = remember { mutableStateOf(false) }
    val starter = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { yes ->
        granted.value = yes
        locked.value = !yes && activity != null &&
            !ActivityCompat.shouldShowRequestPermissionRationale(activity, Manifest.permission.CAMERA)
    }
    LifecycleResumeEffect(context) {
        granted.value = cameraGranted(context)
        onPauseOrDispose { }
    }
    return remember(starter, context) {
        CameraPermission(granted, locked, { starter.launch(Manifest.permission.CAMERA) }) { openAppSettings(context) }
    }
}

private fun cameraGranted(context: Context): Boolean =
    ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED

/** This app's page in system settings; if it's missing (quirky devices), nothing happens. */
private fun openAppSettings(context: Context) {
    runCatching {
        context.startActivity(
            Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", context.packageName, null))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        )
    }
}

/**
 * „The camera is needed“ for the barcode scanner and SetupScreen. It names the [purpose] and offers the way
 * without the camera ([typeIn]), so a refusal is no dead end; when [denied] permanently, the hint says where to
 * allow it, otherwise „Allow“ would look like a dead button.
 */
@Composable
public fun CameraPermissionHint(
    purpose: String,
    typeIn: String,
    typeInOn: () -> Unit,
    denied: Boolean = false,
    onAllow: () -> Unit,
) {
    Box(Modifier.fillMaxSize(), Alignment.Center) {
        Column(Modifier.padding(Spacing.large), horizontalAlignment = Alignment.CenterHorizontally) {
            Text(
                stringResource(R.string.scanner_camera_needed),
                color = Color.White,
                fontWeight = FontWeight.Bold,
                textAlign = TextAlign.Center
            )
            Spacer(Modifier.height(Spacing.small))
            Text(purpose, color = Color.White, style = MaterialTheme.typography.bodyMedium, textAlign = TextAlign.Center)
            if (denied) {
                Spacer(Modifier.height(Spacing.small))
                Text(
                    stringResource(R.string.scanner_camera_locked),
                    Modifier.announce(),
                    color = Color.White,
                    style = MaterialTheme.typography.bodyMedium,
                    textAlign = TextAlign.Center
                )
            }
            Spacer(Modifier.height(Spacing.medium))
            Button(onClick = onAllow) {
                Text(stringResource(if (denied) R.string.scanner_camera_settings else R.string.scanner_allow))
            }
            TextButton(onClick = typeInOn, colors = ButtonDefaults.textButtonColors(contentColor = Color.White)) {
                Text(typeIn)
            }
        }
    }
}

/**
 * The overlay over the camera image: a frame, below it a dark banner with the hint and the buttons, one design for
 * barcode scanner and QR setup. In a wide window hint and buttons stand beside the frame, in tabletop posture below
 * the fold, where the hand is. [frame] gets the height it may take, so that nothing else is pushed off the screen.
 */
@Composable
public fun CameraOverlay(
    hint: String,
    bottom: @Composable ColumnScope.() -> Unit = {},
    frame: @Composable ColumnScope.(maxHeight: Dp) -> Unit,
) {
    TabletopSplit(
        Modifier.fillMaxSize(),
        top = {
            BoxWithConstraints(Modifier.fillMaxSize()) {
                Column(Modifier.fillMaxSize(), Arrangement.Center, Alignment.CenterHorizontally) {
                    frame(this@BoxWithConstraints.maxHeight * TABLETOP_FRAME)
                    Spacer(Modifier.height(Spacing.large))
                    HintBadge(hint)
                }
            }
        },
        bottom = {
            Column(Modifier.fillMaxSize(), Arrangement.Center, Alignment.CenterHorizontally) { bottom() }
        },
    ) {
        BoxWithConstraints(Modifier.fillMaxSize()) {
            if (maxWidth > maxHeight) {
                WideOverlay(hint, maxHeight * WIDE_FRAME, bottom, frame)
            } else {
                TallOverlay(hint, maxHeight * TALL_FRAME, bottom, frame)
            }
        }
    }
}

@Composable
private fun TallOverlay(
    hint: String,
    frameHeight: Dp,
    bottom: @Composable ColumnScope.() -> Unit,
    frame: @Composable ColumnScope.(maxHeight: Dp) -> Unit,
) {
    // The frame sits slightly above the center, where one holds the box.
    Column(Modifier.fillMaxSize(), Arrangement.Center, Alignment.CenterHorizontally) {
        Spacer(Modifier.weight(0.2f))
        frame(frameHeight)
        Spacer(Modifier.height(Spacing.large))
        HintBadge(hint)
        bottom()
        Spacer(Modifier.weight(0.8f))
    }
}

/** The sides stay free for the close button, which each scanner puts into its own upper corner. */
@Composable
private fun WideOverlay(
    hint: String,
    frameHeight: Dp,
    bottom: @Composable ColumnScope.() -> Unit,
    frame: @Composable ColumnScope.(maxHeight: Dp) -> Unit,
) {
    Row(Modifier.fillMaxSize().padding(horizontal = CLOSE_BUTTON_ROOM), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(WIDE_FRAME_SHARE), horizontalAlignment = Alignment.CenterHorizontally) { frame(frameHeight) }
        Column(
            Modifier.weight(1 - WIDE_FRAME_SHARE).fillMaxHeight().verticalScroll(rememberScrollState()),
            Arrangement.Center,
            Alignment.CenterHorizontally,
        ) {
            HintBadge(hint)
            bottom()
        }
    }
}

private const val TABLETOP_FRAME = 0.6f
private const val WIDE_FRAME = 0.8f
private const val WIDE_FRAME_SHARE = 0.62f
private const val TALL_FRAME = 0.45f
private val CLOSE_BUTTON_ROOM = 72.dp

/** The dark banner with the scanner's hint; read out when it changes. */
@Composable
private fun HintBadge(hint: String) {
    Surface(color = Color.Black.copy(alpha = 0.72f), shape = Shapes.tile) {
        Text(
            hint,
            Modifier.padding(horizontal = 18.dp, vertical = 10.dp).announce(),
            color = Color.White,
            style = MaterialTheme.typography.bodyMedium,
            textAlign = TextAlign.Center,
        )
    }
}
