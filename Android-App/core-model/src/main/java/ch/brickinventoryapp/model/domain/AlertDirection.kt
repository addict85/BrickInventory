package ch.brickinventoryapp.model.domain

import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.InternalSerializationApi
import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.descriptors.SerialKind
import kotlinx.serialization.descriptors.StructureKind
import kotlinx.serialization.descriptors.buildSerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder

/**
 * When a price alert reports. On the wire "below" or "above" ([identifier]); in
 * code the type, so that no comparison with a word rebuilds the rule. [v1] is the
 * value of API v1: rows stored before the move to v2 still carry it.
 */
@Serializable(with = AlertDirectionSerializer::class)
public enum class AlertDirection(public val identifier: String, private val v1: String) {
    BELOW("below", "unter"),
    OVER("above", "ueber");

    public companion object {
        public fun from(identifier: String?): AlertDirection? = identifier?.trim()?.lowercase()?.let { w ->
            entries.firstOrNull { it.identifier == w || it.v1 == w }
        }
    }
}

/**
 * Writes the [AlertDirection.identifier]. Unknown reads as [AlertDirection.BELOW],
 * the server's default: a new value shall not discard the whole list.
 */
@OptIn(InternalSerializationApi::class, ExperimentalSerializationApi::class)
internal object AlertDirectionSerializer : KSerializer<AlertDirection> {
    override val descriptor: SerialDescriptor =
        buildSerialDescriptor(AlertDirection::class.java.name, SerialKind.ENUM) {
            AlertDirection.entries.forEach { element(it.identifier, buildSerialDescriptor(it.identifier, StructureKind.OBJECT)) }
        }

    override fun serialize(encoder: Encoder, value: AlertDirection) = encoder.encodeString(value.identifier)

    override fun deserialize(decoder: Decoder): AlertDirection = AlertDirection.from(decoder.decodeString()) ?: AlertDirection.BELOW
}
