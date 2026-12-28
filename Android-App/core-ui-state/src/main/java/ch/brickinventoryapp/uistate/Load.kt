package ch.brickinventoryapp.uistate

import ch.brickinventoryapp.model.text.Message

/**
 * The state of a fetch for the UI, one form for all screens instead of
 * one pair `loading`/`error` each: loading, data and error exclude each other,
 * and a `when` over it must name every case.
 */
public sealed interface Load<out T> {
    public data object Loading : Load<Nothing>

    /** [state]: time of the store if the data comes from it offline; null means fresh. */
    public data class Data<out T>(val value: T, val state: Long? = null) : Load<T> {
        public val offline: Boolean get() = state != null
    }

    /** No data: [kind] chooses icon and advice, [message] is the sentence for it, [action] the way out. */
    public data class Failure(
        val kind: ErrorClass,
        val message: Message,
        val action: ErrorAction = ErrorAction.RETRY,
    ) : Load<Nothing>
}

public val Load<*>.loading: Boolean get() = this is Load.Loading

public val Load<*>.errorMessage: Message? get() = (this as? Load.Failure)?.message

public val Load<*>.errorKind: ErrorClass? get() = (this as? Load.Failure)?.kind

public val Load<*>.errorAction: ErrorAction get() = (this as? Load.Failure)?.action ?: ErrorAction.RETRY

/** The data, as long as there is any; while loading and after an error null. */
public fun <T> Load<T>.dataOrNull(): T? = (this as? Load.Data<T>)?.value
