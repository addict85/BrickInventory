package ch.brickinventoryapp.state.ui

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update

/**
 * One page's state as the collaborators of its ViewModel see it: read and change, but not hand on as a
 * flow. The ViewModel alone exposes it, as a StateFlow, so no collaborator becomes a second source.
 */
public class PageState<T>(private val flow: MutableStateFlow<T>) {
    public val value: T get() = flow.value

    public fun update(transform: (T) -> T): Unit = flow.update(transform)
}
