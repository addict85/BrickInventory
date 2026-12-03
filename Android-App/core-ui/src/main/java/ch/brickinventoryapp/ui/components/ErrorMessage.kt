package ch.brickinventoryapp.ui.components

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.TextStyle
import ch.brickinventoryapp.model.text.Message
import ch.brickinventoryapp.ui.sentence

/**
 * Every error the app shows as text: in the error colour and announced as soon as it appears, so a blind person hears
 * that something failed. [style] keeps the size of the place it stands in (a form, a card, a dialog). [announce] off
 * only for errors inside a list, where every row would otherwise speak at once; the page's own error is announced.
 */
@Composable
public fun ErrorMessage(
    text: String,
    modifier: Modifier = Modifier,
    style: TextStyle = MaterialTheme.typography.bodyMedium,
    announce: Boolean = true,
) {
    Text(text, if (announce) modifier.announce() else modifier, color = MaterialTheme.colorScheme.error, style = style)
}

@Composable
public fun ErrorMessage(
    message: Message,
    modifier: Modifier = Modifier,
    style: TextStyle = MaterialTheme.typography.bodyMedium,
    announce: Boolean = true,
): Unit = ErrorMessage(message.sentence(), modifier, style, announce)
