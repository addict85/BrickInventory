package ch.brickinventoryapp.uishell.auth

import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import ch.brickinventoryapp.auth.StrictMode
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.ui.components.OverlayGuard
import ch.brickinventoryapp.ui.theme.windowSurface

/**
 * The one-time offer of the strict lock for an install that had it off. Tapping away does not answer: the offer
 * comes only once, so only the two buttons settle it.
 */
@Composable
public fun StrictModeOffer(strict: StrictMode) {
    val offered by strict.offered.collectAsStateWithLifecycle()
    if (!offered) return
    val title = stringResource(R.string.app_lock_strict_offer_title)
    AlertDialog(
        containerColor = windowSurface(),
        onDismissRequest = {},
        modifier = Modifier.semantics { paneTitle = title },
        title = { Text(title, Modifier.semantics { heading() }) },
        text = {
            OverlayGuard()
            Text(stringResource(R.string.app_lock_strict_offer_text))
        },
        confirmButton = {
            TextButton(onClick = { strict.answerOffer(true) }) { Text(stringResource(R.string.app_lock_strict_offer_yes)) }
        },
        dismissButton = {
            TextButton(onClick = { strict.answerOffer(false) }) { Text(stringResource(R.string.app_lock_strict_offer_no)) }
        },
    )
}
