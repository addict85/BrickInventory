package ch.brickinventoryapp.dataapi.device

/** Open connections carried the old trust; after every change they are discarded. */
fun interface ConnectionDrop {
    fun discard()
}
