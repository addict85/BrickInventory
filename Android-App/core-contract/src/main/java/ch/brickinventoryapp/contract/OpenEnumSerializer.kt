package ch.brickinventoryapp.contract

import kotlinx.serialization.KSerializer
import kotlinx.serialization.descriptors.PrimitiveKind
import kotlinx.serialization.descriptors.PrimitiveSerialDescriptor
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder

/**
 * Reads a value of the contract this app does not know as [unknown]. Apps in the field meet newer servers: with the
 * generated serializer one new value in one row failed the whole list.
 */
internal open class OpenEnumSerializer<E : Enum<E>>(
    name: String,
    private val unknown: E,
    private vararg val known: Pair<String, E>,
) : KSerializer<E> {
    override val descriptor: SerialDescriptor = PrimitiveSerialDescriptor("ch.brickinventoryapp.contract.$name", PrimitiveKind.STRING)

    override fun serialize(encoder: Encoder, value: E) {
        encoder.encodeString(known.firstOrNull { it.second == value }?.first.orEmpty())
    }

    override fun deserialize(decoder: Decoder): E {
        val text = decoder.decodeString()
        return known.firstOrNull { it.first == text }?.second ?: unknown
    }
}
