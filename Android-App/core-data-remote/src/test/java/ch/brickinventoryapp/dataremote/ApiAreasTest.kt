package ch.brickinventoryapp.dataremote

import ch.brickinventoryapp.dataremote.api.SetsApi
import ch.brickinventoryapp.dataremote.testing.TestApi
import ch.brickinventoryapp.dataremote.testing.completingConverter
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.assertTrue
import org.junit.Test
import retrofit2.Retrofit

/**
 * The interface to the server is split by areas, and an area inherits the query addresses it shares
 * (SetsApi : PartsQueryApi). Retrofit must build such an area including the inherited addresses.
 * That a repository sees only its area is detekt's RepositoryArea; that an address is in one area
 * only, the generator's (contract-kotlin-api.js).
 *
 * Counter-check: `: PartsQueryApi` removed from SetsApi → does not compile (getParts unresolved).
 */
class ApiAreasTest {

    @Test
    fun `Retrofit builds an area including inherited addresses`() {
        val server = MockWebServer()
        server.enqueue(TestApi.response("""{"success":true,"parts":[],"total":0}"""))
        server.start()
        try {
            val sets = Retrofit.Builder().baseUrl(server.url("/"))
                .addConverterFactory(completingConverter())
                .build().create(SetsApi::class.java)
            runBlocking { sets.getParts(page = 1, pageSize = 5, setNumber = "75192-1") }
            val path = server.takeRequest().path.orEmpty()
            assertTrue(path, path.startsWith("/api/v2/parts") && "set_number=75192-1" in path)
        } finally {
            server.shutdown()
        }
    }
}
