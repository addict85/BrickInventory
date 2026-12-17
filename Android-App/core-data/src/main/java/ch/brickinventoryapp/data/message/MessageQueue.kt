package ch.brickinventoryapp.data.message

import ch.brickinventoryapp.dataapi.message.MessageChannel
import ch.brickinventoryapp.model.text.Message
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/** The snackbar's one queue; Hilt binds it once (LocalModule), tests build their own. */
public class MessageQueue : MessageChannel {

    private val _message = MutableStateFlow<Message?>(null)
    private val queue = ArrayDeque<Message>()

    /** The message whose turn it is; null means: nothing to show. */
    override val message: StateFlow<Message?> = _message.asStateFlow()

    /**
     * Queues [message]; null shows nothing. A second message waits until the
     * first is acknowledged instead of replacing it. The same message twice
     * in a row comes only once, and no more than [PLACES] wait.
     */
    override fun show(message: Message?) {
        if (message != null) offer(message)
    }

    override fun offer(message: Message): Boolean = synchronized(queue) {
        when {
            _message.value == null -> _message.value = message
            message == (queue.lastOrNull() ?: _message.value) -> Unit
            queue.size < PLACES -> queue.addLast(message)
            else -> return@synchronized false
        }
        true
    }

    /** The displayed message is done (seen or superseded); the next one moves up. */
    override fun acknowledge() {
        synchronized(queue) { _message.value = queue.removeFirstOrNull() }
    }

    private companion object {
        /** Nobody reads more than a few messages in a row; the oldest count. */
        const val PLACES = 5
    }
}
