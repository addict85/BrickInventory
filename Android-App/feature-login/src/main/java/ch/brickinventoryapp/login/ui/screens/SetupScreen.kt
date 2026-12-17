package ch.brickinventoryapp.login.ui.screens

import androidx.camera.core.*
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Cloud
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.QrCodeScanner
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.login.ui.QrLoginPayload
import ch.brickinventoryapp.login.ui.SetupCheck
import ch.brickinventoryapp.login.ui.parseQrPayload
import ch.brickinventoryapp.model.address.AddressError
import ch.brickinventoryapp.model.address.AddressRules
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.BrandsHeader
import ch.brickinventoryapp.ui.components.ErrorMessage
import ch.brickinventoryapp.ui.components.LocalAppVersion
import ch.brickinventoryapp.ui.components.withFont
import ch.brickinventoryapp.ui.sentence
import ch.brickinventoryapp.ui.theme.AppCard
import ch.brickinventoryapp.ui.theme.Shapes
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.uiauth.AppLockChoice
import ch.brickinventoryapp.uiauth.LocalAppLock

/**
 * Set up a server: via QR code or by hand, https only. If an
 * http address from an older version is still there, a card at the top explains the path.
 */
@Composable
public fun SetupScreen(
    currentUrl: String,
    onSave: (url: String) -> Unit,
    /** Which address setup accepts; the route passes core-network's rules. */
    addresses: AddressRules,
    /** Second value: the typed-off fingerprint, if [mustTypeIn] demands it, otherwise null. */
    onQrScanned: ((QrLoginPayload, String?) -> Unit)? = null,
    development: Boolean = addresses.development,
    /** The remembered pin for the code's address and fingerprint, if it deviates. */
    previousPin: (url: String, fingerprint: String?) -> String? = { _, _ -> null },
    /** Whether the code's fingerprint needs to be typed off (QrPinRules.mustTypeIn); when in doubt, yes. */
    mustTypeIn: (url: String, fingerprint: String?) -> Boolean = { _, fp -> fp != null },
    /** Whether adopting the code pins the server for good (QrPinRules.newTrust); when in doubt, yes. */
    newTrust: (url: String, fingerprint: String?, leaf: String?) -> Boolean = ::namesAKey,
    /** The app language ("system" or a code such as "de"); without [onLanguage] (preview, test) no button. */
    language: String = "system",
    onLanguage: ((String) -> Unit)? = null,
    /** What „Weiter“ found at the address ([onSave] asks); [onSaveAnyway] skips the question. */
    check: SetupCheck = SetupCheck.Idle,
    onSaveAnyway: (url: String) -> Unit = {},
    /** The address is edited again: the previous finding no longer applies. */
    onEdit: () -> Unit = {},
    /** „Open a shared collection“: a guest needs no server of their own; null while the device holds no share. */
    onOpenShares: (() -> Unit)? = null,
) {
    var url          by rememberSaveable { mutableStateOf(currentUrl) }
    // The error only after leaving the field or the first „Weiter“: „https:“ is no error while typing.
    // A stored address is not being typed, so its error shows at once.
    var touched      by rememberSaveable { mutableStateOf(currentUrl.isNotBlank()) }
    var showScanner  by rememberSaveable { mutableStateOf(false) }
    // Saveable: after a rotation the scan would otherwise silently be back at null.
    var scanInvalid by rememberSaveable { mutableStateOf(false) }
    // A QR code can come from anyone: the address is only taken over after a yes.
    // Not saveable: the code carries a sign-in token, and saved state lands on
    // disk on a process death (like the password and code in LoginScreen). After a
    // rotation, one simply scans it again.
    var qrSuggestion  by remember { mutableStateOf<QrLoginPayload?>(null) }
    val keyboard     = LocalSoftwareKeyboardController.current
    val error       = if (url.isBlank()) null else addresses.addressError(url, development)

    // Reads the state, not [error]: the keyboard's Done may hold a closure from before the last keystroke.
    fun save() {
        touched = true
        if (url.isBlank() || addresses.addressError(url, development) != null || check == SetupCheck.Running) return
        keyboard?.hide()
        onSave(addresses.normalize(url))
    }

    if (showScanner) {
        QrSetupScannerScreen(
            onResult = { raw ->
                showScanner = false
                val payload = parseQrPayload(raw, addresses)
                if (payload != null) qrSuggestion = payload else scanInvalid = true
            },
            onDismiss = { showScanner = false }
        )
        return
    }

    qrSuggestion?.let { suggestion ->
        QrSuggestionDialog(
            suggestion = suggestion,
            currentUrl = currentUrl,
            development = development,
            addresses = addresses,
            previousPin = previousPin,
            mustTypeIn = mustTypeIn,
            newTrust = newTrust,
            onCancel = { qrSuggestion = null },
            onAdopt = { typed ->
                qrSuggestion = null
                url = suggestion.url
                onQrScanned?.invoke(suggestion, typed)
            },
        )
    }

    // Header (brand, hint about an old entry) and action (QR, address, next) as two
    // parts: in landscape they sit side by side, otherwise „Weiter“ was below the fold.
    val focus = remember { FocusRequester() }
    val input = AddressInput(url, error, touched, check, focus)
    TwoPartLayout(
        partPadding = Spacing.huge,
        singlePadding = PaddingValues(Spacing.huge),
        header = {
            BrandsHeader(subtitle = stringResource(R.string.setup_subtitle))
            onLanguage?.let { LanguageButton(language, it, Modifier.align(Alignment.CenterHorizontally)) }
            if (addresses.plaintextLegacyStock(currentUrl, development)) {
                Spacer(Modifier.height(Spacing.large))
                LegacyStockCard(currentUrl)
            }
        },
        pinned = { ContinueButton(input, ::save) },
    ) { wide ->
        if (!wide) Spacer(Modifier.height(Spacing.huge))
        ScanChoice(main = url.isBlank() || error != null, scanInvalid = scanInvalid) {
            scanInvalid = false
            showScanner = true
        }
        Spacer(Modifier.height(Spacing.large))
        AddressCard(
            input,
            buttonInCard = !wide,
            onUrl = {
                url = it
                if (check != SetupCheck.Running) onEdit()
            },
            onLeft = { if (url.isNotBlank()) touched = true },
            save = ::save
        ) {
            CheckResult(check, onChange = {
                onEdit()
                focus.requestFocus()
            }, onAnyway = { onSaveAnyway(addresses.normalize(url)) })
        }
        SharesEntry(onOpenShares)
        SetupFooter()
    }
}

/** „Open a shared collection“ below the address, only while the device holds a received share. */
@Composable
private fun SharesEntry(open: (() -> Unit)?) {
    if (open == null) return
    Spacer(Modifier.height(Spacing.large))
    OutlinedButton(onClick = open, modifier = Modifier.fillMaxWidth().testTag("setup-shares")) {
        Text(stringResource(R.string.share_open_entry))
    }
}

/**
 * A hint with instructions, not an error: a neutral surface with a border and lock,
 * because it is about encryption. primaryContainer was pink in Noppe and looked
 * like a malfunction with the info icon. The steps as a list instead of flowing text.
 */
@Composable
private fun LegacyStockCard(currentUrl: String) {
    Card(
        modifier = Modifier.fillMaxWidth(),
        colors = CardDefaults.cardColors(
            containerColor = MaterialTheme.colorScheme.surface,
            contentColor = MaterialTheme.colorScheme.onSurface
        ),
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
    ) {
        Row(Modifier.padding(Spacing.large), horizontalArrangement = Arrangement.spacedBy(Spacing.medium)) {
            Icon(
                Icons.Default.Lock,
                null,
                Modifier.size(withFont(24.dp)),
                tint = MaterialTheme.colorScheme.primary
            )
            Column(verticalArrangement = Arrangement.spacedBy(Spacing.small)) {
                Text(stringResource(R.string.setup_legacy_stock_title), fontWeight = FontWeight.Bold)
                Text(
                    stringResource(R.string.setup_legacy_stock_text, currentUrl),
                    style = MaterialTheme.typography.bodyMedium
                )
                listOf(R.string.setup_legacy_stock_step_qr, R.string.setup_legacy_stock_step_address)
                    .forEachIndexed { i, step ->
                        Row(horizontalArrangement = Arrangement.spacedBy(Spacing.small)) {
                            // A fixed digit column with tabular figures: "1." is narrower than
                            // "2.", and the steps started at different distances from the left.
                            Text(
                                "${i + 1}.",
                                Modifier.width(withFont(20.dp)),
                                style = MaterialTheme.typography.bodyMedium.copy(fontFeatureSettings = "tnum"),
                                fontWeight = FontWeight.SemiBold
                            )
                            Text(stringResource(step), style = MaterialTheme.typography.bodyMedium)
                        }
                    }
                Text(
                    stringResource(R.string.setup_legacy_stock_after),
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }
    }
}

/**
 * The QR code is the recommended path (address and certificate in one step) and
 * is therefore filled, until an address stands there by hand: then „Weiter“ is the path.
 */
@Composable
private fun ScanChoice(main: Boolean, scanInvalid: Boolean, onScan: () -> Unit) {
    MainButton(
        main = main,
        onClick = onScan,
        modifier = Modifier.fillMaxWidth().heightIn(min = 56.dp)
    ) {
        Icon(Icons.Default.QrCodeScanner, null, Modifier.size(withFont(20.dp)))
        Spacer(Modifier.width(Spacing.small))
        Text(stringResource(R.string.setup_scan_qr), fontWeight = FontWeight.SemiBold)
    }
    // A new user does not know yet that the code comes from the web app on the computer.
    Spacer(Modifier.height(Spacing.small))
    Text(
        stringResource(R.string.setup_qr_where),
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        textAlign = TextAlign.Center,
        modifier = Modifier.fillMaxWidth(),
    )

    if (scanInvalid) {
        Spacer(Modifier.height(Spacing.small))
        ErrorMessage(stringResource(R.string.setup_invalid_qr), style = MaterialTheme.typography.bodySmall)
    }

    Spacer(Modifier.height(Spacing.large))

    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        HorizontalDivider(Modifier.weight(1f))
        // The spacing comes from the padding, not from spaces in the text; otherwise the lines would touch.
        Text(
            stringResource(R.string.setup_or_manual),
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(horizontal = Spacing.medium)
        )
        HorizontalDivider(Modifier.weight(1f))
    }
}

/** The address field's value, its rule finding, whether to show it, and what „Weiter“ found. */
private class AddressInput(
    val url: String,
    val error: AddressError?,
    val touched: Boolean,
    val check: SetupCheck,
    val focus: FocusRequester,
)

/**
 * The address by hand. The shared card (AppCard) instead of one of its own: a surface with
 * elevation like every card in the app, inner spacing from the scale.
 */
@Composable
private fun AddressCard(
    input: AddressInput,
    /** False beside the brand: there „Weiter“ stays pinned at the bottom of the column (TwoPartLayout). */
    buttonInCard: Boolean,
    onUrl: (String) -> Unit,
    onLeft: () -> Unit,
    save: () -> Unit,
    result: @Composable () -> Unit
) {
    val shown = input.error.takeIf { input.touched }
    var focused by remember { mutableStateOf(false) }
    AppCard {
        Column(Modifier.padding(Spacing.large)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Default.Cloud, null, tint = MaterialTheme.colorScheme.primary)
                Spacer(Modifier.width(Spacing.small))
                Text(stringResource(R.string.setup_server_url), fontWeight = FontWeight.SemiBold)
            }
            Spacer(Modifier.height(Spacing.medium))
            OutlinedTextField(
                shape = Shapes.field,
                value = input.url,
                onValueChange = onUrl,
                label = { Text(stringResource(R.string.setup_url_label)) },
                placeholder = { Text(stringResource(R.string.setup_url_placeholder)) },
                modifier = Modifier.fillMaxWidth().focusRequester(input.focus).onFocusChanged {
                    if (focused && !it.isFocused) onLeft()
                    focused = it.isFocused
                },
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { save() }),
                supportingText = { AddressHint(shown) },
                isError = shown != null,
            )
            if (buttonInCard) {
                Spacer(Modifier.height(Spacing.large))
                ContinueButton(input, save)
            }
            result()
        }
    }
}

/**
 * „Weiter“. Filled: tonal, it sat almost invisible on the card (1.02:1) and looked active when it was
 * actually disabled. Disabled, it stays pale until the address is valid.
 */
@Composable
private fun ContinueButton(input: AddressInput, save: () -> Unit) {
    val running = input.check == SetupCheck.Running
    Button(
        onClick = save,
        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
        enabled = input.url.isNotBlank() && input.error == null && !running,
    ) {
        if (running) {
            CircularProgressIndicator(Modifier.size(withFont(18.dp)), strokeWidth = 2.dp)
            Spacer(Modifier.width(Spacing.small))
            Text(stringResource(R.string.setup_checking), fontWeight = FontWeight.Bold)
        } else {
            Text(stringResource(R.string.setup_continue), fontWeight = FontWeight.Bold)
        }
    }
}

/**
 * What the question found, with the way on: change the address, or save it anyway where the
 * address may well be right (no network, another error of the server).
 */
@Composable
private fun CheckResult(check: SetupCheck, onChange: () -> Unit, onAnyway: () -> Unit) {
    val text = when (check) {
        SetupCheck.NotFound -> stringResource(R.string.setup_address_not_found)
        SetupCheck.NotBrickInventory -> stringResource(R.string.setup_not_brickinventory)
        is SetupCheck.Failed -> check.message.sentence()
        SetupCheck.Idle, SetupCheck.Running, SetupCheck.Saved -> return
    }
    Spacer(Modifier.height(Spacing.medium))
    ErrorMessage(text, style = MaterialTheme.typography.bodyMedium)
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Spacing.small, Alignment.End)) {
        TextButton(onClick = onChange) { Text(stringResource(R.string.setup_change_address)) }
        if (check != SetupCheck.NotBrickInventory) {
            OutlinedButton(onClick = onAnyway) {
                Text(stringResource(R.string.setup_save_anyway))
            }
        }
    }
}

/** The line below the address field: what is wrong with it, or how it should look. */
@Composable
private fun AddressHint(error: AddressError?) {
    val text = when (error) {
        AddressError.PLAINTEXT -> R.string.setup_plaintext_declined
        AddressError.UNREADABLE -> R.string.setup_url_unreadable
        AddressError.USER_INPUT -> R.string.setup_url_user_input
        AddressError.EXTRA -> R.string.setup_url_extra
        null -> R.string.setup_url_supporting
    }
    if (error != null) {
        Text(stringResource(text), color = MaterialTheme.colorScheme.error)
    } else {
        Text(stringResource(text))
    }
}

/** App lock and build number below the address card. */
@Composable
private fun ColumnScope.SetupFooter() {
    // Offered here because hardly anyone searches the settings after setup.
    // Without a provider (preview, test) the card is missing, as in the settings.
    LocalAppLock.current?.let { lock ->
        Spacer(Modifier.height(Spacing.large))
        AppCard {
            Column(Modifier.padding(Spacing.large), verticalArrangement = Arrangement.spacedBy(Spacing.small)) {
                AppLockChoice(lock)
                Text(
                    stringResource(R.string.app_lock_set_up),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }
    }
    // From the app's build info instead of as a literal: versionName is generated on every build
    // (app/build.gradle.kts). Without a name (preview, test) only "Build " would be left standing.
    val version = LocalAppVersion.current.name
    if (version.isNotBlank()) {
        Spacer(Modifier.height(Spacing.large))
        Text(
            stringResource(R.string.setup_build, version),
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.align(Alignment.CenterHorizontally)
        )
    }
}

/** Filled as the main action, otherwise tonal: there is always only ONE filled action. */
@Composable
private fun MainButton(main: Boolean, onClick: () -> Unit, modifier: Modifier, content: @Composable RowScope.() -> Unit) {
    if (main) {
        Button(onClick = onClick, modifier = modifier, content = content)
    } else {
        FilledTonalButton(onClick = onClick, modifier = modifier, content = content)
    }
}

/** Without the pin rules (preview, test): any key in a code for https counts as new trust. */
private fun namesAKey(url: String, fingerprint: String?, leaf: String?): Boolean =
    url.startsWith("https://", ignoreCase = true) && (fingerprint != null || leaf != null)
