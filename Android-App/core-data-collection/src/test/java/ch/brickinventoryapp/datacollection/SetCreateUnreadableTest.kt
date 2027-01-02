package ch.brickinventoryapp.datacollection

import ch.brickinventoryapp.dataapi.collection.SetCreateStep
import ch.brickinventoryapp.datacollection.stream.SetCreateSseClient
import ch.brickinventoryapp.dataremote.testing.TestApi
import ch.brickinventoryapp.model.domain.EntryRequest
import ch.brickinventoryapp.model.json.BrickJson
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Creating a set via the stream: an unreadable event is an error. It could be the
 * completion event, and without completion the user never learns whether the set is there.
 *
 * Counter-check (patch patch create-unreadable-swallowed): verarbeite() silently returns
 * false again on an unreadable payload → red “an unreadable event
 * ends as an error” (the stream ends after the master data without completion).
 */
class SetCreateUnreadableTest {

    private val server = MockWebServer().apply { start() }

    @After
    fun tearDown() { server.shutdown() }

    @Test
    fun `an unreadable event ends as an error`() {
        server.enqueue(
            MockResponse().setHeader("Content-Type", "text/event-stream")
                .setBody("data: {\"step\":\"meta\",\"set\":\"Falke\"}\n\ndata: {kaputt\n\n")
        )
        val steps = runBlocking {
            withTimeout(5_000) {
                SetCreateSseClient(
                    TestApi.redirected(server),
                    Dispatchers.IO,
                    BrickJson
                ).create(EntryRequest("10305")).toList()
            }
        }

        assertEquals(SetCreateStep.MasterData("Falke"), steps[0])
        assertTrue("expected an error, was ${steps.last()}", steps.last() is SetCreateStep.Failure)
        assertEquals(2, steps.size)
    }
}
