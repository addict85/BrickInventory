package ch.brickinventoryapp.offline

import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/**
 * How a domain model [T] lies as a row in the store: as its own form [A] with mapping in both directions. This way the
 * disk does not follow every change to the server model. An incompatible change gets a new [version]; the row carries
 * it in the field `fassung` (without it: version 1) and, since schema 6, in its own column, and older versions are
 * read by [older].
 */
internal class StoreShape<T, A>(
    private val serializer: KSerializer<A>,
    private val there: (T) -> A,
    private val her: (A) -> T,
    val version: Int = 1,
    private val older: Map<Int, (Json, JsonObject) -> T> = emptyMap(),
) {
    fun encode(json: Json, value: T): String {
        val row = json.encodeToJsonElement(serializer, there(value)).jsonObject
        return if (version == 1) row.toString() else JsonObject(row + (STORED_VERSION_FIELD to JsonPrimitive(version))).toString()
    }

    /**
     * [shape] is the version from the row's own column: with it the text is parsed once, straight into the form.
     * Null (a row without the column, an outbox item) reads the version from the text.
     */
    fun decode(json: Json, text: String, shape: Int?): T =
        if (shape == version && (version == 1 || json.configuration.ignoreUnknownKeys)) {
            her(json.decodeFromString(serializer, text))
        } else {
            decode(json, text)
        }

    fun decode(json: Json, text: String): T {
        val row = json.parseToJsonElement(text).jsonObject
        val of = row[STORED_VERSION_FIELD]?.jsonPrimitive?.intOrNull ?: 1
        if (of == version) return her(json.decodeFromJsonElement(serializer, JsonObject(row - STORED_VERSION_FIELD)))
        val reader = older[of] ?: throw SerializationException("Store row in version $of, reading $version")
        return reader(json, JsonObject(row - STORED_VERSION_FIELD))
    }

    private companion object {
        /** The version field's name in stored rows; German, as rows already written carry it. */
        const val STORED_VERSION_FIELD = "fassung"
    }
}
