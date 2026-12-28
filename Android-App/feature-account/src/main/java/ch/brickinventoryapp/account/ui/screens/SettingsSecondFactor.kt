package ch.brickinventoryapp.account.ui.screens

import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.core.net.toUri
import ch.brickinventoryapp.account.ui.SecondFactorUiState
import ch.brickinventoryapp.auth.SecretClipboard
import ch.brickinventoryapp.auth.StepGuard
import ch.brickinventoryapp.auth.forTarget
import ch.brickinventoryapp.auth.secretCopyable
import ch.brickinventoryapp.model.step.StepAction
import ch.brickinventoryapp.model.util.otpauthAddress
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.ButtonRow
import ch.brickinventoryapp.ui.components.ErrorMessage
import ch.brickinventoryapp.ui.components.PrivacyShield
import ch.brickinventoryapp.ui.components.SettingsCard
import ch.brickinventoryapp.ui.components.announce
import ch.brickinventoryapp.ui.components.charByChar
import ch.brickinventoryapp.ui.components.readAloudAs
import ch.brickinventoryapp.ui.components.secondaryButtonBorder
import ch.brickinventoryapp.ui.components.secondaryButtonColors
import ch.brickinventoryapp.ui.theme.LocalStatusColors
import ch.brickinventoryapp.ui.theme.Shapes
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.title
import ch.brickinventoryapp.ui.util.LocalSdkLevel
import ch.brickinventoryapp.uishell.auth.NoConfirmation
import ch.brickinventoryapp.uistate.errorMessage
import ch.brickinventoryapp.uistate.loading

/** The suggested name; the user picks the location in the system's save dialog. */
internal const val CODES_FILE = "brickinventory-wiederherstellungscodes.txt"

/** false if the chosen location wasn't writable; then "Share" remains. */
internal fun writeCodes(resolver: ContentResolver, target: Uri, codes: List<String>): Boolean = runCatching {
    resolver.openOutputStream(target, "wt")?.use { it.write((codes.joinToString("\n") + "\n").toByteArray()) } != null
}.getOrDefault(false)

/** How the codes leave the screen: [save] to a file; [shareOffered] only when no file can be written. */
internal class CodesExport(val save: () -> Unit, val shareOffered: Boolean)

/** Some managed or stripped devices have no document provider; there sharing is the only way out. */
internal fun canCreateDocument(ctx: Context): Boolean =
    ActivityResultContracts.CreateDocument("text/plain").createIntent(ctx, CODES_FILE).resolveActivity(ctx.packageManager) != null

/**
 * The codes as a file to a chosen location (ACTION_CREATE_DOCUMENT): when sharing, the target app would read along,
 * and some put the text in their history or a cloud. [onSaved] runs as soon as the file is written, so the caller
 * drops the codes from its state at once instead of keeping them until the screen is left.
 */
@Composable
internal fun rememberCodesExport(codes: List<String>, onSaved: () -> Unit): CodesExport {
    val context = LocalContext.current
    val resolver = context.contentResolver
    val current by rememberUpdatedState(codes)
    val saved by rememberUpdatedState(onSaved)
    val provider = remember(context) { canCreateDocument(context) }
    var failed by remember { mutableStateOf(false) }
    val choose = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("text/plain")) { target ->
        if (target == null) return@rememberLauncherForActivityResult
        if (writeCodes(resolver, target, current)) saved() else failed = true
    }
    return CodesExport(
        save = { runCatching { choose.launch(CODES_FILE) }.onFailure { failed = true } },
        shareOffered = !provider || failed,
    )
}

/**
 * The emergency codes to an app of choice (password manager, notes): only on tap and
 * via the system's picker, not via the clipboard, which would keep them in its history.
 * Only offered by [rememberCodesExport] when no document provider takes the file.
 */
internal fun partsCodes(ctx: Context, title: String, codes: List<String>) {
    val send = Intent(Intent.ACTION_SEND).apply {
        type = "text/plain"
        putExtra(Intent.EXTRA_TEXT, codes.joinToString("\n"))
        putExtra(Intent.EXTRA_TITLE, title)
    }
    runCatching { ctx.startActivity(Intent.createChooser(send, title)) }
}

/** false if no app takes the link (manifest: <queries> for otpauth). */
internal fun openWithSelection(ctx: Context, uri: String, title: String): Boolean {
    val view = Intent(Intent.ACTION_VIEW, uri.toUri())
    if (view.resolveActivity(ctx.packageManager) == null) return false
    return runCatching { ctx.startActivity(Intent.createChooser(view, title)) }.isSuccess
}

/**
 * Second factor: set up, disable, new recovery codes. The otpauth link always goes through the system
 * picker: it carries the secret, and a default handler would get it unnoticed. Without an app the key stays
 * for typing (from API 33 also copying).
 */
@Composable
internal fun SecondFactorCard(
    secondFactorUiState: SecondFactorUiState,
    onSetUp: () -> Unit,
    onConfirm: (String) -> Unit,
    onNewCodes: () -> Unit,
    onTurnOff: () -> Unit,
    onBack: () -> Unit,
    /** The device lock before new codes or a new key stand in plain text; the route passes the activity's. */
    guard: StepGuard = NoConfirmation,
) {
    // The confirmation code only in remember, see above.
    val draft = remember { FactorDraft() }
    // Clear the field as soon as a step succeeds — an old code would fail at the next one.
    LaunchedEffect(secondFactorUiState.active, secondFactorUiState.secret, secondFactorUiState.codes) {
        draft.code = ""
    }
    // New codes and a new key appear in plain text right after: only behind the
    // device lock (step protection). No password or code: the login is enough.
    val protection = guard.forTarget(StepAction.SECOND_FACTOR)
    val codesReason = stringResource(R.string.step_codes)
    val loading = secondFactorUiState.fetch.loading

    SettingsCard(title = stringResource(R.string.zf_title), icon = Icons.Default.Security) {
        Text(
            stringResource(R.string.zf_hint),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
        if (loading) LinearProgressIndicator(Modifier.fillMaxWidth())
        secondFactorUiState.fetch.errorMessage?.let { ErrorMessage(it) }

        when {
            // 1. Fresh codes: show once, then clear away. No screen capture of them.
            secondFactorUiState.codes.isNotEmpty() -> FreshCodes(secondFactorUiState.codes, onBack)
            // 2. Setup running: key into the app, confirm the code.
            secondFactorUiState.secret != null -> {
                KeyForTheApp(secondFactorUiState.secret, secondFactorUiState.otpauth)
                FactorCodeField(draft, stringResource(R.string.zf_confirm_code))
                ButtonRow(
                    confirm = stringResource(R.string.zf_confirm),
                    onConfirm = {
                        if (draft.code.isBlank()) {
                            draft.codeMissing = true
                            draft.focus.requestFocus()
                        } else {
                            onConfirm(draft.code)
                        }
                    },
                    onCancel = onBack,
                    running = loading,
                )
            }
            // 3. Active: new codes or disable.
            secondFactorUiState.active == true -> {
                // A status, not an action: body text with a check, not the primary colour of a link.
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Spacing.small)) {
                    Icon(Icons.Default.CheckCircle, null, tint = LocalStatusColors.current.success, modifier = Modifier.size(20.dp))
                    Text(
                        pluralStringResource(R.plurals.zf_active, secondFactorUiState.codesRemaining, secondFactorUiState.codesRemaining),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurface
                    )
                }
                // Wrapping: in one Row at 200 % the first button took the width and squeezed
                // „Abschalten“ to a sliver, or pushed it off the card.
                FlowRow(
                    horizontalArrangement = Arrangement.spacedBy(Spacing.small),
                    verticalArrangement = Arrangement.spacedBy(Spacing.small)
                ) {
                    OutlinedButton(
                        onClick = { protection.confirm(codesReason) { onNewCodes() } },
                        enabled = !loading,
                        modifier = Modifier.heightIn(min = 48.dp),
                        colors = secondaryButtonColors(),
                        border = secondaryButtonBorder(!loading)
                    ) { Text(stringResource(R.string.zf_new_codes)) }
                    OutlinedButton(
                        onClick = onTurnOff,
                        enabled = !loading,
                        modifier = Modifier.heightIn(min = 48.dp),
                        colors = secondaryButtonColors(),
                        border = secondaryButtonBorder(!loading)
                    ) { Text(stringResource(R.string.zf_disable)) }
                }
            }
            // 4. Not set up.
            secondFactorUiState.active == false -> {
                Button(
                    onClick = { protection.confirm(codesReason) { onSetUp() } },
                    enabled = !loading,
                    modifier = Modifier.fillMaxWidth().heightIn(min = 44.dp)
                ) { Text(stringResource(R.string.zf_setup), fontWeight = FontWeight.SemiBold) }
            }
        }
    }
}

/** The code that confirms the setup; the field marks itself when Confirm finds it empty. */
private class FactorDraft {
    var code by mutableStateOf("")
    var codeMissing by mutableStateOf(false)
    val focus = FocusRequester()
}

@Composable
private fun FactorCodeField(draft: FactorDraft, label: String) {
    OutlinedTextField(
        value = draft.code, onValueChange = {
            draft.code = it.take(24)
            draft.codeMissing = false
        },
        label = { Text(label) },
        isError = draft.codeMissing,
        supportingText = if (draft.codeMissing) { { Text(stringResource(R.string.login_code_missing), Modifier.announce()) } } else null,
        modifier = Modifier.fillMaxWidth().focusRequester(draft.focus),
        singleLine = true, shape = Shapes.field,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Ascii)
    )
}

/** The fresh recovery codes, shown once: save (or share without a file provider), confirm they are secured, done. */
@Composable
private fun FreshCodes(codes: List<String>, onBack: () -> Unit) {
    val context = LocalContext.current
    val shareTitle = stringResource(R.string.zf_share_title)
    var secured by rememberSaveable(codes) { mutableStateOf(false) }
    PrivacyShield()
    Text(stringResource(R.string.zf_codes_title), fontWeight = FontWeight.SemiBold)
    Text(stringResource(R.string.zf_codes_hint), style = MaterialTheme.typography.bodySmall)
    // Read out character by character: as a word, TalkBack read "i9j0".
    Text(
        codes.joinToString("\n"),
        fontFamily = FontFamily.Monospace,
        modifier = Modifier.readAloudAs(codes.joinToString(", ") { charByChar(it) })
    )
    val export = rememberCodesExport(codes, onSaved = onBack)
    Button(onClick = export.save) { Text(stringResource(R.string.zf_codes_save)) }
    if (export.shareOffered) {
        OutlinedButton(onClick = {
            partsCodes(context, shareTitle, codes)
        }, colors = secondaryButtonColors(), border = secondaryButtonBorder()) { Text(stringResource(R.string.zf_share)) }
    }
    CodesSecured(secured) { secured = it }
    Button(onClick = onBack, enabled = secured) { Text(stringResource(R.string.zf_codes_done)) }
}

/**
 * The key: typed into the authenticator app is the main way, it works with every app and hands the secret to
 * nobody else (from API 33 also copied). The QR code serves an authenticator on a second device and passes
 * through no app here. Opening the otpauth link is a convenience for apps that register it: the system's
 * picker passes the secret to whichever app is chosen, so a hint says so.
 */
@Composable
internal fun KeyForTheApp(secret: String, otpauth: String?) {
    val context = LocalContext.current
    val selectionTitle = stringResource(R.string.zf_open_app)
    val keyLabel = stringResource(R.string.app_name)
    var withoutApp by rememberSaveable { mutableStateOf(false) }
    PrivacyShield()
    Text(stringResource(R.string.zf_step_type), style = MaterialTheme.typography.bodySmall)
    Text(
        secret.chunked(4).joinToString(" "),
        fontFamily = FontFamily.Monospace,
        style = MaterialTheme.typography.titleMedium
    )
    if (secretCopyable(LocalSdkLevel.current)) {
        Button(onClick = { SecretClipboard.copy(context, keyLabel, secret) }, modifier = Modifier.fillMaxWidth()) {
            Text(stringResource(R.string.zf_copy_key))
        }
    }
    otpauthAddress(otpauth)?.let { uri ->
        Text(stringResource(R.string.zf_qr_hint), style = MaterialTheme.typography.bodySmall)
        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) { OtpauthQr(uri) }
    }
    OutlinedButton(
        onClick = {
            val uri = otpauthAddress(otpauth)
            withoutApp = uri == null || !openWithSelection(context, uri, selectionTitle)
        },
        modifier = Modifier.fillMaxWidth(),
        colors = secondaryButtonColors(),
        border = secondaryButtonBorder(),
    ) { Text(stringResource(R.string.zf_open_app)) }
    Text(
        stringResource(R.string.zf_open_app_hint),
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant
    )
    if (withoutApp) {
        ErrorMessage(stringResource(R.string.zf_no_app), style = MaterialTheme.typography.bodySmall)
    }
}
