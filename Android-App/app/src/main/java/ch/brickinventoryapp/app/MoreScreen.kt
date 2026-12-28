package ch.brickinventoryapp.app

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.CompareArrows
import androidx.compose.material.icons.automirrored.outlined.ListAlt
import androidx.compose.material.icons.automirrored.outlined.Logout
import androidx.compose.material.icons.automirrored.outlined.OpenInNew
import androidx.compose.material.icons.outlined.Assessment
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.FolderShared
import androidx.compose.material.icons.outlined.Group
import androidx.compose.material.icons.outlined.Inventory2
import androidx.compose.material.icons.outlined.NotificationsActive
import androidx.compose.material.icons.outlined.Redeem
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material.icons.outlined.Tune
import androidx.compose.material.icons.outlined.UploadFile
import androidx.compose.material3.Checkbox
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.takeOrElse
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.dp
import androidx.navigation.NavController
import androidx.navigation.NavGraph.Companion.findStartDestination
import ch.brickinventoryapp.account.ui.AccountTarget
import ch.brickinventoryapp.collection.ui.CollectionTarget
import ch.brickinventoryapp.finances.ui.FinanceTarget
import ch.brickinventoryapp.management.ui.ManagementTarget
import ch.brickinventoryapp.parts.ui.PartsTarget
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.share.ui.ShareTarget
import ch.brickinventoryapp.ui.components.GroupTitle
import ch.brickinventoryapp.ui.components.Prompt
import ch.brickinventoryapp.ui.theme.ReadingWidth
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.theme.centeredUntil

/** Edits only this device has: how many, whether a send runs right now, and [send] to try it. */
class UnsentState(val count: Int = 0, val sending: Boolean = false, val send: () -> Unit = {})

/** Opens the server administration of the web app; the app has no admin settings of its own. */
internal object ServerAdministration

/** One entry of “More”; [id] is the entry's id in shared/more-menu.json. */
internal data class MoreEntry(val id: String, val title: Int, val symbol: ImageVector, val target: Any)

/** One group of “More”; [id] as in shared/more-menu.json. */
internal data class MoreSection(val id: String, val title: Int, val entries: List<MoreEntry>, val adminOnly: Boolean = false)

/**
 * The groups and entries of “More” — the same list, order and names as the web page
 * (shared/more-menu.json, checked by MorePageTest). One group, one kind of page.
 */
internal val MORE_SECTIONS = listOf(
    // Within a group the most used first: price alerts, the build list.
    MoreSection(
        "prices",
        R.string.nav_group_prices,
        listOf(
            MoreEntry("alerts", R.string.alerts_group, Icons.Outlined.NotificationsActive, AccountTarget.PriceAlerts),
            MoreEntry("vouchers", R.string.vouchers_title, Icons.Outlined.Redeem, FinanceTarget.Vouchers),
            MoreEntry("comparison", R.string.comparison_title, Icons.AutoMirrored.Outlined.CompareArrows, CollectionTarget.Comparison),
        )
    ),
    MoreSection(
        "stock",
        R.string.nav_group_manage,
        listOf(
            MoreEntry("partslist", R.string.nav_partslist, Icons.AutoMirrored.Outlined.ListAlt, PartsTarget.PartsList()),
            MoreEntry("locations", R.string.storage_manage, Icons.Outlined.Inventory2, AccountTarget.StorageLocations),
            MoreEntry("data", R.string.csv_upload_title, Icons.Outlined.UploadFile, AccountTarget.CsvImport),
            MoreEntry("trash", R.string.trash_title, Icons.Outlined.Delete, AccountTarget.Trash),
        )
    ),
    MoreSection(
        "account",
        R.string.nav_group_account,
        listOf(
            MoreEntry("profile", R.string.nav_settings, Icons.Outlined.Settings, AccountTarget.Settings),
            MoreEntry("household", R.string.household_title, Icons.Outlined.Group, AccountTarget.Household),
            MoreEntry("received", R.string.share_received_title, Icons.Outlined.FolderShared, ShareTarget.Received),
            MoreEntry("shares", R.string.shares_title, Icons.Outlined.Share, AccountTarget.Shares),
        )
    ),
    MoreSection(
        "admin",
        R.string.nav_group_server,
        listOf(
            MoreEntry("settings", R.string.more_server_admin, Icons.Outlined.Tune, ServerAdministration),
            MoreEntry("monitor", R.string.main_menu_monitoring, Icons.Outlined.Assessment, ManagementTarget.Monitoring),
        ),
        adminOnly = true
    ),
)

/**
 * The destination “More” of the bottom bar: all pages that are not an inventory tab, in
 * groups on ONE page. All icons outlined, as Material intends for lists. The screen only
 * names the destination; how it is navigated to is decided by the graph ([openOfMore]).
 */
@Composable
fun MoreScreen(
    onTarget: (Any) -> Unit,
    isAdmin: Boolean,
    /** Sign-out; [removeShares] when the received shares go with it. */
    onLogout: (removeShares: Boolean) -> Unit,
    modifier: Modifier = Modifier,
    /** Whether this device holds shares received as a guest: then sign-out offers to remove them too. */
    hasShares: Boolean = false,
    unsent: UnsentState = UnsentState(),
) {
    // Sign-out ends the session on this device; a mistap would mean password and second factor
    // from the start. That is why it asks like deleting a set.
    var logoutAsks by rememberSaveable { mutableStateOf(false) }
    // On by default: sign-out hands the device over, and received shares open without an account.
    var removeShares by rememberSaveable { mutableStateOf(true) }
    if (logoutAsks) {
        // Trying to send comes first: what still arrives needs no decision, and the number below falls with it.
        LaunchedEffect(Unit) { if (unsent.count > 0) unsent.send() }
        val lossy = unsent.count > 0
        Prompt(
            title = stringResource(R.string.logout_confirm_title),
            text = when {
                lossy && unsent.sending -> stringResource(R.string.logout_unsent_sending)
                lossy -> pluralStringResource(R.plurals.logout_unsent_text, unsent.count, unsent.count)
                else -> stringResource(R.string.logout_confirm_text)
            },
            confirm = stringResource(if (lossy) R.string.logout_unsent_confirm else R.string.main_menu_logout),
            onConfirm = {
                logoutAsks = false
                onLogout(hasShares && removeShares)
            },
            onCancel = { logoutAsks = false },
            symbol = Icons.AutoMirrored.Outlined.Logout,
            extra = if (hasShares) ({ RemoveSharesChoice(removeShares) { removeShares = it } }) else null,
        )
    }
    val sections = MORE_SECTIONS.filter { isAdmin || !it.adminOnly }
    // On the tablet two columns of about equal height: prices, tools and administration on the left,
    // stock and account on the right.
    BoxWithConstraints(modifier.fillMaxSize()) {
        val twoColumn = maxWidth >= MORE_TWO_COLUMN_MIN_WIDTH
        val scroll = rememberScrollState()
        val frame = Modifier.fillMaxSize().verticalScroll(scroll)
            .centeredUntil(if (twoColumn) ReadingWidth.list else ReadingWidth.form).padding(vertical = Spacing.small)
        Column(frame) {
            if (twoColumn) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(Spacing.veryLarge)) {
                    val left = sections.filter { it.id in LEFT_COLUMN }
                    Column(Modifier.weight(1f)) { left.forEachIndexed { i, s -> MoreSectionContent(s, i > 0, onTarget) } }
                    Column(Modifier.weight(1f)) {
                        (sections - left.toSet()).forEachIndexed { i, s -> MoreSectionContent(s, i > 0, onTarget) }
                    }
                }
            } else {
                sections.forEachIndexed { i, s -> MoreSectionContent(s, i > 0, onTarget) }
            }
            LogoutEntry { logoutAsks = true }
        }
        ContinuesBelow(scroll, Modifier.align(Alignment.BottomCenter))
    }
}

/**
 * A fade at the bottom edge while the list goes on below: on a phone the last group stopped exactly
 * at the bar and looked like the end of the page.
 */
@Composable
private fun ContinuesBelow(scroll: ScrollState, modifier: Modifier) {
    val surface = MaterialTheme.colorScheme.background
    AnimatedVisibility(scroll.canScrollForward, modifier, enter = fadeIn(), exit = fadeOut()) {
        Box(
            Modifier.fillMaxWidth().height(MORE_FADE_HEIGHT).clearAndSetSemantics {}
                .background(Brush.verticalGradient(listOf(surface.copy(alpha = 0f), surface)))
        )
    }
}

/** Sign-out last and set apart, in the error color. */
@Composable
private fun LogoutEntry(onClick: () -> Unit) {
    HorizontalDivider(Modifier.padding(vertical = Spacing.small))
    MoreItem(
        "logout",
        R.string.main_menu_logout,
        Icons.AutoMirrored.Outlined.Logout,
        color = MaterialTheme.colorScheme.error,
        onClick = onClick
    )
}

/** One block per group; `separator` is dropped at the head of a column. */
@Composable
private fun MoreSectionContent(section: MoreSection, separator: Boolean, onTarget: (Any) -> Unit) {
    GroupTitle(stringResource(section.title), separator = separator)
    for (entry in section.entries)
        MoreItem(
            entry.id,
            entry.title,
            entry.symbol,
            hint = if (entry.target == ServerAdministration) R.string.more_server_admin_hint else null
        ) { onTarget(entry.target) }
}

/**
 * Opens a destination of the page “More”. The settings do not stack twice; the monitoring stands
 * like a tab directly above the start so that “Back” does not lead through the admin pages.
 */
internal fun NavController.openOfMore(target: Any) = when (target) {
    AccountTarget.Settings -> navigate(target) { launchSingleTop = true }
    ManagementTarget.Monitoring -> navigate(target) {
        popUpTo(graph.findStartDestination().id) { saveState = true }
        launchSingleTop = true
        restoreState = false
    }
    else -> navigate(target)
}

/** From this window width on the groups stand in two columns. */
private val MORE_TWO_COLUMN_MIN_WIDTH = 840.dp

/** Height of the fade that says the list goes on. */
private val MORE_FADE_HEIGHT = 32.dp

/** The tablet's left column; the rest stands on the right. */
private val LEFT_COLUMN = setOf("prices", "tools", "admin")

/** One entry: icon, text, the whole row tappable (at least 56 dp high). */
@Composable
private fun MoreItem(
    id: String,
    title: Int,
    symbol: ImageVector,
    color: Color = Color.Unspecified,
    hint: Int? = null,
    onClick: () -> Unit,
) {
    ListItem(
        supportingContent = hint?.let { { Text(stringResource(it)) } },
        leadingContent = { Icon(symbol, null, tint = color.takeOrElse { MaterialTheme.colorScheme.onSurfaceVariant }) },
        trailingContent = if (hint != null) {
            { Icon(Icons.AutoMirrored.Outlined.OpenInNew, null, tint = MaterialTheme.colorScheme.onSurfaceVariant) }
        } else {
            null
        },
        colors = ListItemDefaults.colors(containerColor = Color.Transparent),
        modifier = Modifier.testTag("more-$id")
            .clickable(role = Role.Button, onClickLabel = stringResource(R.string.cd_page_open), onClick = onClick),
    ) { Text(stringResource(title), color = color) }
}

/** „Also remove received shares“ as a checkbox row: the whole row toggles it. */
@Composable
private fun RemoveSharesChoice(checked: Boolean, onChange: (Boolean) -> Unit) {
    Row(
        Modifier.fillMaxWidth().padding(top = Spacing.medium)
            .toggleable(value = checked, role = Role.Checkbox, onValueChange = onChange).testTag("logout-remove-shares"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Checkbox(checked = checked, onCheckedChange = null)
        Text(stringResource(R.string.logout_remove_shares), Modifier.padding(start = Spacing.small))
    }
}
