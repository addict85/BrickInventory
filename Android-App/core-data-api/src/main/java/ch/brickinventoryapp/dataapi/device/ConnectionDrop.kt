package ch.brickinventoryapp.dataapi.device

/** Open connections carried the old trust; after every change they are discarded. */
public fun interface ConnectionDrop {
    public fun discard()
}
