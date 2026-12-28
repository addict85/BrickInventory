package ch.brickinventoryapp.state.session

import ch.brickinventoryapp.dataapi.session.BindingState
import ch.brickinventoryapp.resources.R

/** Why the server does not bind this device and what helps; null where signing in again can still bind it. */
public fun BindingState.refusedText(): Int? = when (this) {
    BindingState.NONE, BindingState.PENDING, BindingState.FAILED -> null
    BindingState.REFUSED_DEVICE -> R.string.binding_refused_device
    BindingState.REFUSED_APP -> R.string.binding_refused_app
    BindingState.REFUSED_PATCH -> R.string.binding_refused_patch
}
