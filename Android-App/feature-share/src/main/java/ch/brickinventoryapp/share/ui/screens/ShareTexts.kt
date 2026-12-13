package ch.brickinventoryapp.share.ui.screens

import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ErrorOutline
import androidx.compose.material.icons.outlined.EventBusy
import androidx.compose.material.icons.outlined.GppBad
import androidx.compose.material.icons.outlined.LinkOff
import androidx.compose.material.icons.outlined.LockReset
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.stringResource
import ch.brickinventoryapp.dataapi.share.SharedView
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.share.ui.viewmodel.ShareProblem

@Composable
internal fun viewName(view: SharedView): String = stringResource(
    when (view) {
        SharedView.SETS -> R.string.share_view_sets
        SharedView.PARTS -> R.string.share_view_parts
        SharedView.MINIFIGS -> R.string.share_view_minifigs
        SharedView.WANTED -> R.string.share_view_wanted
        SharedView.FINANCES -> R.string.share_view_finances
    },
)

/** Icon, heading and sentence of a problem that stands for the whole share. [owner] may be empty. */
internal data class ProblemText(val symbol: ImageVector, val title: String, val text: String)

@Composable
internal fun problemText(problem: ShareProblem, owner: String): ProblemText = when (problem) {
    is ShareProblem.Ended -> ProblemText(
        Icons.Outlined.EventBusy,
        stringResource(R.string.share_ended_title),
        when {
            owner.isBlank() -> stringResource(R.string.share_link_ended_text)
            problem.expired -> stringResource(R.string.share_expired_text, owner)
            else -> stringResource(R.string.share_revoked_text, owner)
        },
    )
    ShareProblem.SessionInvalid ->
        ProblemText(Icons.Outlined.LockReset, stringResource(R.string.share_session_title), stringResource(R.string.share_session_text))
    is ShareProblem.Certificate -> ProblemText(
        Icons.Outlined.GppBad,
        stringResource(R.string.share_certificate_title),
        stringResource(if (problem.pinned) R.string.share_certificate_pinned_text else R.string.share_certificate_text),
    )
    ShareProblem.LinkLost ->
        ProblemText(Icons.Outlined.LinkOff, stringResource(R.string.share_link_lost_title), stringResource(R.string.share_link_lost_text))
    ShareProblem.WrongCode -> ProblemText(Icons.Outlined.ErrorOutline, stringResource(R.string.share_wrong_code), "")
    ShareProblem.TooMany -> ProblemText(Icons.Outlined.ErrorOutline, stringResource(R.string.share_too_many), "")
    ShareProblem.Offline ->
        ProblemText(Icons.Outlined.ErrorOutline, stringResource(R.string.error_offline_title), stringResource(R.string.error_offline_text))
    is ShareProblem.Other -> ProblemText(Icons.Outlined.ErrorOutline, stringResource(R.string.share_failed), problem.message)
}
