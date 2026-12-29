package ch.brickinventoryapp.account.ui.screens

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.material3.OutlinedButton
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.Hyphens
import androidx.compose.ui.text.style.LineBreak
import androidx.compose.ui.unit.dp
import androidx.hilt.lifecycle.viewmodel.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import ch.brickinventoryapp.account.ui.DesignChoice
import ch.brickinventoryapp.account.ui.viewmodel.AccountDesignViewModel
import ch.brickinventoryapp.account.ui.viewmodel.CrashReportViewModel
import ch.brickinventoryapp.account.ui.viewmodel.SettingsActions
import ch.brickinventoryapp.account.ui.viewmodel.SettingsViewModel
import ch.brickinventoryapp.model.appearance.Brightness
import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.session.AppUiState
import ch.brickinventoryapp.state.ui.viewmodel.AppearanceActions
import ch.brickinventoryapp.state.ui.viewmodel.AppearanceViewModel
import ch.brickinventoryapp.state.ui.viewmodel.TrustViewModel
import ch.brickinventoryapp.ui.components.ErrorMessage
import ch.brickinventoryapp.ui.components.LocalAppVersion
import ch.brickinventoryapp.ui.components.SegmentChoice
import ch.brickinventoryapp.ui.components.SelectionField
import ch.brickinventoryapp.ui.components.SettingsCard
import ch.brickinventoryapp.ui.components.ToggleRow
import ch.brickinventoryapp.ui.components.UndoMessage
import ch.brickinventoryapp.ui.components.appLanguageOptions
import ch.brickinventoryapp.ui.components.rememberMessages
import ch.brickinventoryapp.ui.components.secondaryButtonBorder
import ch.brickinventoryapp.ui.components.secondaryButtonColors
import ch.brickinventoryapp.ui.components.withFont
import ch.brickinventoryapp.ui.description
import ch.brickinventoryapp.ui.theme.ReadingWidth
import ch.brickinventoryapp.ui.theme.SYSTEM_COLORS_MIN_SDK
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.theme.brightnessSelectable
import ch.brickinventoryapp.ui.theme.centeredUntil
import ch.brickinventoryapp.ui.title
import ch.brickinventoryapp.ui.util.openExtern
import ch.brickinventoryapp.uishell.auth.AppLockChoice
import ch.brickinventoryapp.uishell.auth.AppLocks
import ch.brickinventoryapp.uistate.errorMessage

/** What settings shows; the route gathers it from the flows of three ViewModels. */
public data class SettingsState(
    val appState: AppUiState,
    val brightness: String,
    val design: Design,
    val systemColors: Boolean,
    val hidePreview: Boolean,
    val widgetValues: Boolean,
    val userCa: Boolean,
    /** This account's design; null on an older server without one, or until it has loaded. */
    val accountDesign: DesignChoice? = null,
    /** Why the last design choice failed. */
    val designError: Message? = null,
)

/** Where settings lead out of the page; only the graph knows the NavController and the trust dialog. */
public interface SettingsExits {
    /** Switch to server setup. No default, so a forgotten pass-through fails to compile. */
    public fun switchServer()

    /** User CAs on or off; turning on asks first (UserCaDialog in MainActivity). */
    public fun setUserCa(on: Boolean)

    /** Profile, password, second factor and devices: the account page. */
    public fun openAccount()

    /** One's own design; null means the admin's default. */
    public fun chooseDesign(own: Design?)
}

/** Settings at the navigation destination; display and trust live on the Activity. */
@Composable
internal fun SettingsRoute(
    onServerSwitch: () -> Unit,
    onAccount: () -> Unit,
    scrollState: ScrollState,
    appearance: AppearanceViewModel,
    trust: TrustViewModel,
    locks: AppLocks,
) {
    val vm: SettingsViewModel = hiltViewModel()
    val account: AccountDesignViewModel = hiltViewModel()
    val crashes: CrashReportViewModel = hiltViewModel()
    val appState by vm.state.collectAsStateWithLifecycle()
    val crashReport by crashes.latest.collectAsStateWithLifecycle()
    val crashGone by crashes.removal.value.collectAsStateWithLifecycle()
    UndoMessage(
        crashGone,
        stringResource(R.string.crash_report_deleted),
        rememberMessages(),
        crashes.removal::undo,
        crashes.removal::execute
    )
    val brightness by appearance.brightness.collectAsStateWithLifecycle()
    val design by appearance.appTheme.collectAsStateWithLifecycle()
    val systemColors by appearance.systemColors.collectAsStateWithLifecycle()
    val hidePreview by appearance.hidePreview.collectAsStateWithLifecycle()
    val widgetValues by appearance.widgetValues.collectAsStateWithLifecycle()
    val userCa by trust.userCa.enabled.collectAsStateWithLifecycle()
    val accountDesign by account.designPage.collectAsStateWithLifecycle()
    val exits = object : SettingsExits {
        override fun switchServer() = onServerSwitch()
        override fun setUserCa(on: Boolean) { if (on) trust.userCa.requests() else trust.userCa.turnOff() }
        override fun openAccount() = onAccount()
        override fun chooseDesign(own: Design?) = account.chooseDesign(own)
    }
    SettingsScreen(
        uiState = SettingsState(
            appState, brightness, design, systemColors,
            hidePreview, widgetValues, userCa, accountDesign.design, accountDesign.save.errorMessage
        ),
        actions = vm,
        appearance = appearance,
        exits = exits,
        scrollState = scrollState,
        crashReport = crashReport,
        onDeleteCrashReport = crashes::delete,
        locks = locks,
    )
}

/**
 * Settings — the one place for what can be set: this device, the account (the way to profile and security,
 * the design and the price choices; every choice applies right away), server and privacy. The categories with
 * their own page sit on "More" (MoreScreen.kt); signing out too, so it is not offered twice.
 */
@Composable
public fun SettingsScreen(
    uiState: SettingsState,
    actions: SettingsActions,
    appearance: AppearanceActions,
    exits: SettingsExits,
    /**
     * Scroll position — from OUTSIDE, for the same reason as in finances:
     * the route into the detail view discards this destination, and a
     * `rememberScrollState()` in here would be reset on returning.
     */
    scrollState: ScrollState,
    /** The newest crash report of this device; without one the card is missing. */
    crashReport: String? = null,
    onDeleteCrashReport: () -> Unit = {},
    /** The app locks of this device; without them (tests, previews) the choice is missing. */
    locks: AppLocks? = null,
) {
    Column(
        Modifier
            .fillMaxSize()
            .verticalScroll(scrollState)
            .centeredUntil(ReadingWidth.form)
            .padding(horizontal = Spacing.large, vertical = Spacing.large),
        // gross instead of the bare 10 dp from before: the cards are now
        // few and large, and there should be air between them.
        verticalArrangement = Arrangement.spacedBy(Spacing.large)
    ) {
        // Device and account apart: in one card nobody could tell that the language stays
        // on this phone while the currency follows the account to every device.
        // Every choice applies right away; a save button was a second rule to miss.
        SettingsCard(
            title = stringResource(R.string.settings_group_device),
            icon = Icons.Default.Smartphone
        ) {
            DisplaySettings(uiState, appearance, locks)
        }
        SettingsCard(
            title = stringResource(R.string.settings_group_account),
            icon = Icons.Default.Person
        ) {
            PageLink(Icons.Default.AccountCircle, stringResource(R.string.settings_account_open), exits::openAccount)
            Text(
                stringResource(R.string.settings_group_account_hint),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
            // The design follows the account like the currency; under "Konto" it stood apart from
            // brightness and language, on a page about passwords.
            DesignChoiceFields(uiState.accountDesign, uiState.designError, exits::chooseDesign)
            PriceSettings(uiState.appState, actions)
        }

        // The server address is a setting like currency and language, not an action
        // on the running session.
        ServerCard(
            serverUrl = uiState.appState.serverUrl,
            onSwitch = exits::switchServer,
            userCa = uiState.userCa,
            onUserCa = exits::setUserCa,
        )

        PrivacyCard()
        CrashReportCard(crashReport, onDeleteCrashReport)
    }
}

/** A row that opens another page, the whole row at once. */
@Composable
internal fun PageLink(icon: ImageVector, text: String, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp)
            .clickable(role = Role.Button, onClickLabel = stringResource(R.string.cd_page_open), onClick = onClick),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(Spacing.medium),
    ) {
        Icon(icon, null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(
            text,
            Modifier.weight(1f),
            style = MaterialTheme.typography.bodyLarge
        )
        Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

/**
 * This account's design: the admin's default or one of its own. Without [design] (older server)
 * the choice stays off.
 */
@Composable
private fun DesignChoiceFields(design: DesignChoice?, error: Message?, onChoice: (Design?) -> Unit) {
    if (design == null) return
    // A choice of seven: a field with a menu like language and currency; null stands for
    // "the server's default".
    val default = stringResource(design.default.title())
    SelectionField(
        label = stringResource(R.string.settings_color_scheme),
        modifier = Modifier.fillMaxWidth(),
        options = listOf<Pair<Design?, String>>(null to stringResource(R.string.account_design_default, default)) +
            Design.entries.map { it to stringResource(it.title()) },
        chosen = design.own,
        onChoice = { value -> if (value != design.own) onChoice(value) },
    )
    // What defines the chosen design: telling `werkbank` apart from the dark classic by the
    // picture alone was hardly possible. "Applies on all devices" already heads the card.
    Text(
        stringResource((design.own ?: design.default).description()),
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant
    )
    error?.let { ErrorMessage(it, style = MaterialTheme.typography.bodySmall) }
}

/** Language, brightness and the per-device switches. */
@Composable
private fun DisplaySettings(uiState: SettingsState, appearance: AppearanceActions, locks: AppLocks?) {
    SelectionField(
        stringResource(R.string.settings_language),
        appLanguageOptions(),
        chosen = uiState.appState.language,
        onChoice = { appearance.setLanguage(it) },
        modifier = Modifier.fillMaxWidth(),
    )

    // Display per device: System follows the phone, Light and Dark always apply.
    Signature(stringResource(R.string.settings_dark_label))
    val selectable = brightnessSelectable(uiState.design, uiState.systemColors, android.os.Build.VERSION.SDK_INT)
    SegmentChoice(
        listOf(
            Brightness.SYSTEM to stringResource(R.string.settings_light_system),
            Brightness.LIGHT to stringResource(R.string.settings_light_light),
            Brightness.DARK to stringResource(R.string.settings_light_dark)
        ),
        chosen = uiState.brightness,
        onChoice = { appearance.setBrightness(it) },
        enabled = selectable,
    )
    // Werkbank is already dark: the choice is off, and the sentence says why.
    if (!selectable) {
        Text(
            stringResource(R.string.settings_light_fixed),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
    }

    // Material You: in addition to the six designs, per device. System colors only
    // exist from Android 12; below that the switch is missing entirely.
    if (android.os.Build.VERSION.SDK_INT >= SYSTEM_COLORS_MIN_SDK) {
        SettingSwitch(
            R.string.settings_system_colors,
            R.string.settings_system_colors_hint,
            uiState.systemColors
        ) { appearance.setSystemColors(it) }
    }

    // Per device, default off: whoever shows the overview to others wants no preview.
    SettingSwitch(
        R.string.settings_preview_hide,
        R.string.settings_preview_hide_hint,
        uiState.hidePreview
    ) { appearance.setPreviewHidden(it) }

    // Per device, default off: whoever shares the phone locks the app after a while in the background.
    locks?.let { AppLockChoice(it) }

    // Per device, default off: the widget sits on the home screen without unlocking.
    SettingSwitch(
        R.string.settings_widget_values,
        R.string.settings_widget_values_hint,
        uiState.widgetValues
    ) { appearance.setWidgetValues(it) }
}

/** A setting that is on or off, with its explanation below the name; the whole row toggles. */
@Composable
private fun SettingSwitch(title: Int, hint: Int, checked: Boolean, onChange: (Boolean) -> Unit) {
    Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp)
            .toggleable(value = checked, role = Role.Switch, onValueChange = onChange),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        // Room between the explanation and the switch: the text ran right up to it.
        Column(Modifier.weight(1f).padding(end = Spacing.large)) {
            // A long word breaks at a syllable, not before its last letter („Hintergrundbil-d“).
            Text(
                stringResource(title),
                style = MaterialTheme.typography.bodyMedium.copy(hyphens = Hyphens.Auto, lineBreak = LineBreak.Paragraph)
            )
            Text(
                stringResource(hint),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )
        }
        Switch(checked = checked, onCheckedChange = null)
    }
}

/** Currency, pricing basis and one's own default condition when adding. */
@Composable
private fun PriceSettings(appState: AppUiState, actions: SettingsActions) {
    val currency = appState.currency
    val priceCondition = appState.priceCondition
    // Falls back to the server's global default on entry
    // (`defaultPriceCondition`), not to the pricing basis for valuations. `null`
    // means: no own default — not the same as NEW.
    val ownDefault = appState.userDefaultCondition
    val effectiveUserDefault = ownDefault ?: appState.defaultPriceCondition

    // Currency and pricing basis go to the server together (one endpoint).
    SelectionField(
        stringResource(R.string.settings_currency),
        CurrencyCode.SELECTABLE.map { it to it.code },
        chosen = currency,
        onChoice = { actions.saveSettings(it, priceCondition) },
        modifier = Modifier.fillMaxWidth(),
    )

    Signature(stringResource(R.string.settings_price_condition))
    Text(
        stringResource(R.string.settings_price_basis),
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant
    )
    SegmentChoice(
        listOf(
            Condition.NEW to stringResource(R.string.settings_condition_new),
            Condition.USED to stringResource(R.string.settings_condition_used)
        ),
        chosen = priceCondition,
        onChoice = { actions.saveSettings(currency, it) },
    )

    // Three options, so there's a way back to the server's default; the
    // hint names what it's based on.
    Signature(stringResource(R.string.settings_default_condition))
    val works = if (effectiveUserDefault == Condition.USED) {
        stringResource(R.string.condition_used)
    } else {
        stringResource(R.string.condition_new)
    }
    Text(
        stringResource(R.string.settings_default_condition_hint) + " " +
            stringResource(R.string.settings_default_condition_effective, works),
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant
    )
    SegmentChoice(
        listOf<Pair<Condition?, String>>(
            null to stringResource(R.string.settings_default_condition_global),
            Condition.NEW to stringResource(R.string.condition_new),
            Condition.USED to stringResource(R.string.condition_used)
        ),
        chosen = ownDefault,
        onChoice = { actions.saveUserDefaultCondition(it) },
    )
}

/** The caption of a setting within a card. */
@Composable
private fun Signature(text: String) {
    Text(
        text,
        style = MaterialTheme.typography.labelLarge,
        fontWeight = FontWeight.SemiBold,
        modifier = Modifier.semantics { heading() }
    )
}

/**
 * Which server the app talks to — and the way to switch it. The address
 * sits alongside, because that's exactly why one looks at it; with two installs
 * (test and production) that's the difference from wrong data.
 */
@Composable
private fun ServerCard(
    serverUrl: String,
    onSwitch: () -> Unit,
    userCa: Boolean,
    onUserCa: (Boolean) -> Unit,
) {
    SettingsCard(title = stringResource(R.string.main_menu_change_server), icon = Icons.Default.Cloud) {
        Text(
            serverUrl.ifBlank { "—" },
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Spacer(Modifier.height(Spacing.small))
        // 48 dp like the logout button: at the screen edge the touch area got clipped to the 40 dp shape.
        OutlinedButton(
            onClick = onSwitch,
            modifier = Modifier.heightIn(min = 48.dp),
            colors = secondaryButtonColors(),
            border = secondaryButtonBorder()
        ) {
            Icon(Icons.Default.Cloud, null, modifier = Modifier.size(withFont(18.dp)))
            Spacer(Modifier.width(Spacing.small))
            Text(stringResource(R.string.main_menu_change_server))
        }
        // Per device and effective right away (util/ServerTrust.kt); switched off, only system CAs.
        // Only for one's own server; foreign hosts always check against the system.
        // Notice in the error color: it's a risk, not a convenience setting.
        ToggleRow(
            stringResource(R.string.settings_user_ca),
            userCa,
            onUserCa,
            hint = stringResource(R.string.settings_user_ca_hint),
            hintColor = MaterialTheme.colorScheme.error
        )
    }
}

/**
 * Who the app talks to (MASVS-PRIVACY): the same list as in `PLAYSTORE.md`. Below it the source link the AGPL asks
 * for (section 13); `source_url` is the one value a modified build changes to name its own code. Then the licenses
 * of the libraries the app ships, which their licenses ask to pass on. Last the data sources and the LEGO
 * trademark notice, the same words as on the web app's "More" page.
 */
@Composable
private fun PrivacyCard() {
    val ctx = LocalContext.current
    val source = stringResource(R.string.source_url)
    val version = LocalAppVersion.current
    var licenses by rememberSaveable { mutableStateOf(false) }
    SettingsCard(title = stringResource(R.string.privacy_title), icon = Icons.Default.PrivacyTip) {
        // The freely distributed build carries no Google services, so the list must not name them.
        val privacy = if (version.storeUpdates) R.string.privacy_text else R.string.privacy_text_no_store
        Text(stringResource(privacy), style = MaterialTheme.typography.bodyMedium)
        // Nobody else tells the user of the freely distributed build about a security update.
        if (!version.storeUpdates) {
            Text(stringResource(R.string.about_updates_yourself, version.name), style = MaterialTheme.typography.bodyMedium)
        }
        OutlinedButton(
            onClick = { openExtern(ctx, source) },
            colors = secondaryButtonColors(),
            border = secondaryButtonBorder(true),
            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag(SOURCE_LINK),
        ) { Text(stringResource(R.string.source_code)) }
        OutlinedButton(
            onClick = { licenses = true },
            colors = secondaryButtonColors(),
            border = secondaryButtonBorder(true),
            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag(LICENSES_OPEN),
        ) { Text(stringResource(R.string.licenses_open)) }
        Text(stringResource(R.string.about_data_sources), style = MaterialTheme.typography.bodySmall)
        Text(stringResource(R.string.about_bricklink), style = MaterialTheme.typography.bodySmall)
        Text(stringResource(R.string.about_trademark), style = MaterialTheme.typography.bodySmall)
        val contact = stringResource(R.string.about_contact, stringResource(R.string.contact_mail))
        Text(contact, style = MaterialTheme.typography.bodySmall)
    }
    if (licenses) {
        val libraries = remember { shippedLibraries(ctx) }
        ThirdPartyLicensesDialog(libraries) { licenses = false }
    }
}

internal const val SOURCE_LINK = "source-link"
