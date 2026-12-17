package ch.brickinventoryapp.dataapi.message

import ch.brickinventoryapp.model.text.Message
import kotlinx.coroutines.flow.StateFlow

/**
 * One path for transient messages — the snackbar has exactly one place on the screen, so there is exactly one
 * channel to it. With one channel per ViewModel every place that uses a ViewModel would need a forwarding
 * block; if it is missing, the messages disappear silently.
 */
public interface MessageChannel {
    public val message: StateFlow<Message?>
    public fun show(message: Message?)

    /**
     * Like [show], but says whether [message] will come up: false when the queue was full and dropped it.
     * Whoever waits for its own message to be seen must know, or it waits forever.
     */
    public fun offer(message: Message): Boolean

    /** A finished sentence; null shows nothing. */
    public fun show(text: String?): Unit = show(text?.let(Message::Text))
    public fun acknowledge()
}
