package ch.brickinventoryapp.dataapi.session

/**
 * Binds a fresh access to the device's request key, so a copied token opens nothing without the device. Only right
 * after signing in: the server accepts the key only then.
 */
public fun interface RequestBinding {
    public fun afterSignIn()

    public companion object {
        public val NONE: RequestBinding = RequestBinding { }
    }
}
