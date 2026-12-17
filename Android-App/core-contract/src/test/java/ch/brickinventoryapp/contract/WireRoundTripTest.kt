package ch.brickinventoryapp.contract

import ch.brickinventoryapp.model.json.BrickJson
import kotlinx.serialization.serializer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.lang.reflect.Method

/**
 * Every wire type reads back what it writes: the store keeps server responses as BrickJson and the
 * outbox replays requests from it, so a field that encodes under one name or form and decodes under
 * another would be lost after a restart. The types come from the generated test builders
 * (ContractSamples), so a new type is checked without its own row; every field carries its own value
 * (SampleFiller), so two fields that swap names on the way cannot both pass.
 *
 * Counter-checks (each alone; expected red on the named type, to be confirmed by the first run):
 *   DesignOrNothing.serialize writing `value.name` → the types with `theme`/`app_theme` ("…theme");
 *   AlarmDirectionSerializer writing the v1 word → the price-alert types ("…direction");
 *   StateSerializer (Condition) writing `name` → every type with a condition;
 *   BrickJson with `encodeDefaults = false` → not red (all fields set): that is BrickJsonTest's row.
 */
class WireRoundTripTest {

    /** The wire types the generator writes a builder for; enums travel as fields of the others. */
    private val wireTypes: List<Class<*>> = Class.forName("ch.brickinventoryapp.contract.testing.ContractSamplesKt").methods
        .filter { it.name.startsWith("test") && '$' !in it.name }
        .map(Method::getReturnType)
        .filter { it.name.startsWith("ch.brickinventoryapp.contract.") && !it.isEnum }
        .distinct()
        .sortedBy { it.name }

    @Test
    fun `every wire type reads back what it writes`() {
        assertTrue("the builders name the wire types: ${wireTypes.size}", wireTypes.size > 100)
        for (type in wireTypes) {
            val sent = checkNotNull(SampleFiller.fill(type))
            val wire = serializer(type)
            val text = BrickJson.encodeToString(wire, sent)
            val read = BrickJson.decodeFromString(wire, text)
            sameFields(sent, read, type.simpleName)
            assertEquals(type.simpleName, sent, read)
        }
    }

    /** Field by field, so that a failure names the field that changed on the way and not only the type. */
    private fun sameFields(sent: Any?, read: Any?, path: String) {
        when {
            sent is List<*> && read is List<*> -> {
                assertEquals("$path (length)", sent.size, read.size)
                sent.indices.forEach { sameFields(sent[it], read[it], "$path[$it]") }
            }
            sent is Map<*, *> && read is Map<*, *> -> {
                assertEquals("$path (keys)", sent.keys, read.keys)
                sent.keys.forEach { sameFields(sent[it], read[it], "$path[$it]") }
            }
            sent != null && read != null && sent.javaClass.name.startsWith("ch.brickinventoryapp.contract.") && !sent.javaClass.isEnum ->
                SampleFiller.instanceGetters(sent.javaClass)
                    .filter { (it.name.startsWith("get") && it.name != "getClass") || it.name.startsWith("is") }
                    .forEach { sameFields(it.invoke(sent), it.invoke(read), "$path.${it.name}") }
            else -> assertEquals(path, sent, read)
        }
    }
}
