package ch.brickinventoryapp.ui.components

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.CloudDone
import androidx.compose.material.icons.filled.CloudOff
import androidx.compose.material.icons.filled.CloudUpload
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import ch.brickinventoryapp.model.util.fmtStatus
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.theme.Shapes
import ch.brickinventoryapp.ui.theme.Spacing
import ch.brickinventoryapp.ui.util.appNumberLocale
import ch.brickinventoryapp.ui.util.twentyFourHours
import ch.brickinventoryapp.uistate.OutboxNotice
import kotlinx.coroutines.delay

/**
 * A banner over a list that doesn't come from the server but from disk storage, together with the changes
 * waiting for the next connection. Without a surface it got lost between the switcher and the search field;
 * with `null`, nothing. [onAgain] fetches the list again: pull-to-refresh alone cannot be seen.
 */
@Composable
public fun OfflineHint(
    state: Long?,
    modifier: Modifier = Modifier,
    /** The scaffold's outbox: the hint names what waits and opens the list (OutboxNotice). */
    outbox: OutboxNotice = OutboxNotice.None,
    onAgain: (() -> Unit)? = null,
) {
    if (state == null) return
    DisposableEffect(outbox) {
        outbox.hintShown(true)
        onDispose { outbox.hintShown(false) }
    }
    val open = outbox.pending
    NoticeBanner(
        symbol = Icons.Default.CloudOff,
        title = stringResource(
            R.string.offline_state,
            fmtStatus(state, appNumberLocale(), twentyFour = twentyFourHours())
        ),
        text = if (open > 0) pluralStringResource(R.plurals.offline_wait, open, open) else null,
        modifier = modifier,
        action = onAgain?.let { stringResource(R.string.common_retry) to it },
        onShow = outbox.onShow.takeIf { open > 0 },
    )
}

/**
 * The banner above the content as long as changes are waiting in the outbox — on every
 * tab, because you can change something offline anywhere. Announced, so TalkBack names
 * the number when it changes; when the last one has gone out it says so for a moment,
 * since a banner that merely vanishes is announced by nobody.
 */
@Composable
public fun OutboxBar(
    count: Int,
    onShow: (() -> Unit)?,
    modifier: Modifier = Modifier,
    /** „Jetzt senden“: the next scheduled attempt can be hours away after an outage. */
    onSend: (() -> Unit)? = null,
) {
    var last by remember { mutableIntStateOf(count) }
    var sent by remember { mutableStateOf(false) }
    LaunchedEffect(count) {
        sent = last > 0 && count == 0
        last = count
        if (sent) {
            delay(SENT_SHOWN_MS)
            sent = false
        }
    }
    if (sent) {
        NoticeBanner(symbol = Icons.Default.CloudDone, title = stringResource(R.string.outbox_sent), text = null, modifier = modifier)
        return
    }
    if (count <= 0) return
    NoticeBanner(
        symbol = Icons.Default.CloudUpload,
        title = pluralStringResource(R.plurals.offline_wait, count, count),
        text = null,
        modifier = modifier,
        action = onSend?.let { stringResource(R.string.outbox_send_now) to it },
        onShow = onShow,
    )
}

/**
 * Edits the server did not take over: a bar of its own, because they wait for a decision, not for the
 * network, and stay after the outbox is empty. Opens the same list.
 */
@Composable
public fun HeldBar(count: Int, onShow: (() -> Unit)?, modifier: Modifier = Modifier) {
    if (count <= 0) return
    NoticeBanner(
        symbol = Icons.Default.Warning,
        title = pluralStringResource(R.plurals.offline_held, count, count),
        text = null,
        modifier = modifier,
        onShow = onShow,
    )
}

/**
 * A neutral surface with a border: offline is not an error, the changes are safely stored.
 * tertiaryContainer is red in Classic and Noppe and would report an error where there
 * is none; red stays reserved for a discarded sync (snackbar from the outbox reporter).
 */
@Composable
private fun NoticeBanner(
    symbol: ImageVector,
    title: String,
    text: String?,
    modifier: Modifier = Modifier,
    action: Pair<String, () -> Unit>? = null,
    /** Tapping the banner lists what waits; a chevron says it leads somewhere. */
    onShow: (() -> Unit)? = null,
) {
    val show = stringResource(R.string.outbox_show)
    Surface(
        modifier.fillMaxWidth().padding(horizontal = Spacing.medium, vertical = Spacing.tiny).announce()
            .then(
                if (onShow != null) {
                    Modifier.clip(Shapes.bar).clickable(onClickLabel = show, role = Role.Button) { onShow() }
                } else {
                    Modifier
                }
            ),
        shape = Shapes.bar,
        color = MaterialTheme.colorScheme.surface,
        contentColor = MaterialTheme.colorScheme.onSurface,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
    ) {
        Row(
            Modifier.padding(horizontal = Spacing.medium, vertical = Spacing.small),
            horizontalArrangement = Arrangement.spacedBy(Spacing.small),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(
                symbol,
                contentDescription = null,
                modifier = Modifier.size(withFont(18.dp)),
                tint = MaterialTheme.colorScheme.primary
            )
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(Spacing.hairline)) {
                Text(title, style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.SemiBold)
                if (text != null) {
                    Text(
                        text,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
            if (action != null) TextButton(onClick = action.second) { Text(action.first) }
            if (onShow != null) {
                Icon(
                    Icons.AutoMirrored.Filled.KeyboardArrowRight,
                    contentDescription = null,
                    tint = MaterialTheme.colorScheme.onSurfaceVariant
                )
            }
        }
    }
}

/** How long „sent“ stands after the outbox emptied: long enough to be read and announced. */
internal const val SENT_SHOWN_MS: Long = 4_000L
