package ch.brickinventoryapp.account.ui.screens

import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.tooling.preview.Preview
import ch.brickinventoryapp.account.ui.InviteForm
import ch.brickinventoryapp.account.ui.SharesUiState
import ch.brickinventoryapp.account.ui.viewmodel.SharesActions
import ch.brickinventoryapp.dataapi.share.OwnShare
import ch.brickinventoryapp.dataapi.share.OwnShareStatus
import ch.brickinventoryapp.dataapi.share.ShareAccess
import ch.brickinventoryapp.dataapi.share.ShareEvent
import ch.brickinventoryapp.dataapi.share.SharedView
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.ui.preview.PreviewFrame
import ch.brickinventoryapp.ui.preview.previewActions
import ch.brickinventoryapp.uistate.ErrorClass
import ch.brickinventoryapp.uistate.Load
import java.time.Instant

// The owner's shares: with shares and recent accesses, the form locked without a mail server,
// and offline with its retry.

private val SHARES = listOf(
    OwnShare(
        id = 4, email = "anna@example.org", inviteeName = "Anna", ownerName = "Marco",
        views = setOf(SharedView.SETS, SharedView.FINANCES), showPurchasePrices = false,
        createdAt = Instant.parse("2026-11-02T09:00:00Z"), expiresAt = Instant.parse("2027-01-31T09:00:00Z"),
        lastOpenedAt = Instant.parse("2026-12-10T18:20:00Z"), status = OwnShareStatus.ACTIVE, devices = 2,
        recent = listOf(
            ShareAccess(Instant.parse("2026-12-10T18:20:00Z"), ShareEvent.OPENED, inApp = true),
            ShareAccess(Instant.parse("2026-12-01T07:45:00Z"), ShareEvent.CONFIRMED, inApp = false),
        ),
    ),
    OwnShare(
        id = 3, email = "ben@example.org", inviteeName = "Ben", ownerName = "Marco",
        views = setOf(SharedView.PARTS, SharedView.MINIFIGS), showPurchasePrices = true,
        createdAt = Instant.parse("2026-08-01T09:00:00Z"), expiresAt = Instant.parse("2026-10-30T09:00:00Z"),
        lastOpenedAt = null, status = OwnShareStatus.EXPIRED, devices = 0, recent = emptyList(),
    ),
)

@Preview(name = "shares", widthDp = 411, heightDp = 1600, locale = "de-rCH")
@Composable
private fun SharesPreview() = PreviewFrame {
    SharesPage(
        SharesUiState(fetch = Load.Data(Unit), loaded = true, mailReady = true, shares = SHARES),
        previewActions<SharesActions>(),
        remember { SnackbarHostState() },
        {},
    )
}

@Preview(name = "shares-mail-missing", widthDp = 411, heightDp = 1400, locale = "de-rCH")
@Composable
private fun SharesMailMissingPreview() = PreviewFrame(dark = true) {
    SharesPage(
        SharesUiState(fetch = Load.Data(Unit), loaded = true, mailReady = false),
        previewActions<SharesActions>(),
        remember { SnackbarHostState() },
        {},
    )
}

@Preview(name = "shares-form-errors", widthDp = 411, heightDp = 1400, locale = "de-rCH")
@Composable
private fun SharesFormErrorsPreview() = PreviewFrame {
    SharesPage(
        SharesUiState(
            fetch = Load.Data(Unit),
            loaded = true,
            mailReady = true,
            form = InviteForm(email = "anna@", views = emptySet(), checked = true),
        ),
        previewActions<SharesActions>(),
        remember { SnackbarHostState() },
        {},
    )
}

@Preview(name = "shares-offline", widthDp = 411, heightDp = 891, locale = "de-rCH")
@Composable
private fun SharesOfflinePreview() = PreviewFrame {
    SharesPage(
        SharesUiState(fetch = Load.Failure(ErrorClass.OFFLINE, Message.Text(""))),
        previewActions<SharesActions>(),
        remember { SnackbarHostState() },
        {},
    )
}
