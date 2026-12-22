package ch.brickinventoryapp.share.ui.screens

import androidx.compose.foundation.clickable
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.FolderShared
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import ch.brickinventoryapp.dataapi.share.ReceivedShare
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.HintText
import ch.brickinventoryapp.ui.components.Prompt
import ch.brickinventoryapp.ui.components.Subpage
import ch.brickinventoryapp.ui.components.UndoMessage
import ch.brickinventoryapp.ui.components.WithTooltip
import ch.brickinventoryapp.ui.util.fmtTag

/**
 * „Shared with me“: one row per confirmed share, owner and server. Removing takes the row away at once; the share
 * is only ended when the snackbar closes without „undo“ ([removed], [onUndo], [onRemoveDone]).
 */
@Composable
public fun ReceivedScreen(
    shares: List<ReceivedShare>,
    onOpen: (String) -> Unit,
    onRemove: (String) -> Unit,
    onBack: () -> Unit,
    removed: ReceivedShare? = null,
    onUndo: (ReceivedShare) -> Unit = {},
    onRemoveDone: (ReceivedShare) -> Unit = {},
) {
    val snackbar = remember { SnackbarHostState() }
    UndoMessage(
        removed,
        stringResource(R.string.share_removed, removed?.ownerName.orEmpty()),
        snackbar,
        onUndo,
        onRemoveDone,
    )
    val openLabel = stringResource(R.string.cd_details_open)
    Subpage(stringResource(R.string.share_received_title), snackbar, onBack) {
        if (shares.isEmpty()) {
            HintText(Icons.Outlined.FolderShared, stringResource(R.string.share_none_title), stringResource(R.string.share_none_text))
        }
        for (share in shares) {
            ListItem(
                supportingContent = {
                    Text(
                        listOfNotNull(
                            share.host,
                            fmtTag(share.expiresAt)?.let { stringResource(R.string.share_until, it) }
                        ).joinToString(" · ")
                    )
                },
                trailingContent = {
                    WithTooltip(stringResource(R.string.share_remove)) {
                        IconButton(onClick = { onRemove(share.id) }) { Icon(Icons.Outlined.Delete, stringResource(R.string.share_remove)) }
                    }
                },
                // Named like every other row that opens something: TalkBack says what a double tap does.
                modifier = Modifier.clickable(role = Role.Button, onClickLabel = openLabel) { onOpen(share.id) }
                    .testTag("share-${share.id}"),
            ) { Text(stringResource(R.string.share_banner, share.ownerName)) }
        }
    }
}

/** Removing an open share leaves its page, where no snackbar could offer „undo“: there it asks first. */
@Composable
internal fun RemovePrompt(owner: String, onConfirm: () -> Unit, onCancel: () -> Unit) = Prompt(
    title = stringResource(R.string.share_remove_title),
    text = stringResource(R.string.share_remove_text, owner),
    confirm = stringResource(R.string.share_remove),
    onConfirm = onConfirm,
    onCancel = onCancel,
    symbol = Icons.Outlined.Delete,
)
