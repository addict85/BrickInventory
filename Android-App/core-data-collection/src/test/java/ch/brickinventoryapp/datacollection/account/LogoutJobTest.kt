package ch.brickinventoryapp.datacollection.account

import ch.brickinventoryapp.dataapi.account.AccountRepository
import ch.brickinventoryapp.dataapi.session.LogoutPath
import ch.brickinventoryapp.datacollection.account.testing.testAccountRepository
import ch.brickinventoryapp.dataremote.api.AccountApi
import ch.brickinventoryapp.dataremote.redemption.LogoutState
import ch.brickinventoryapp.dataremote.redemption.RedemptionJob
import ch.brickinventoryapp.dataremote.testing.completingConverter
import ch.brickinventoryapp.network.di.AccessState
import ch.brickinventoryapp.network.di.ServerGuard
import ch.brickinventoryapp.network.util.NetworkPolicy
import kotlinx.coroutines.runBlocking
import okhttp3.OkHttpClient
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test
import retrofit2.Retrofit
import java.io.File
import java.util.concurrent.TimeUnit

/**
 * Signing out without network does not leave the token valid at the server: if
 * the short attempt fails, a job goes into the queue that retries until the
 * server confirms. Here sign-out through the account repository; the canceller and the
 * decision per run are checked in core-data (RedemptionTest).
 *
 * Counter-checks:
 *   A  Abmeldung.atServer() without planner.scheduleWork() → red “if the attempt fails, a
 *      job goes into the queue”
 *   B  classifyRedemption(): 401 as LATER → red “a token that is already no
 *      longer valid needs no job”
 */
class LogoutJobTest {

    private val server = MockWebServer().apply { start() }
    private val dir = File(System.getProperty("java.io.tmpdir"), "bim-ew-${System.nanoTime()}")

    @After
    fun tearDown() {
        runCatching { server.shutdown() }
        dir.deleteRecursively()
    }

    private fun account(): AccountRepository {
        val situation = object : AccessState {
            override fun serverUrl() = server.url("/").toString().trimEnd('/')
            override fun token() = "geheim"
            override fun tokenOrigin(): String? = NetworkPolicy.origin(serverUrl())
            override fun generation() = 0L
        }
        val client = OkHttpClient.Builder()
            .addInterceptor(ServerGuard(situation, true, development = true, sessionExpired = {}))
            .readTimeout(2, TimeUnit.SECONDS).build()
        return testAccountRepository(
            Retrofit.Builder().baseUrl(server.url("/")).client(client)
                .addConverterFactory(completingConverter())
                .build().create(AccountApi::class.java)
        )
    }

    private val job = RedemptionJob("https://brick.example", "GEHEIMTEXT")

    private fun logout(): Pair<LogoutPath, List<RedemptionJob>> {
        val scheduled = mutableListOf<RedemptionJob>()
        val gone = runBlocking { LogoutState(account(), { job }, { scheduled += it }).atServer() }
        return gone to scheduled
    }

    @Test
    fun `if the attempt succeeds, the queue stays empty`() {
        server.enqueue(MockResponse().setBody("""{"success":true}"""))
        assertEquals(LogoutPath.IMMEDIATE to emptyList<RedemptionJob>(), logout())
    }

    @Test
    fun `if the attempt fails, a job goes into the queue`() {
        server.enqueue(MockResponse().setResponseCode(503))
        assertEquals(LogoutPath.CAUGHT_UP to listOf(job), logout())
        server.shutdown()
        assertEquals("Likewise without a server", LogoutPath.CAUGHT_UP to listOf(job), logout())
    }

    @Test
    fun `a token that is already no longer valid needs no job`() {
        server.enqueue(MockResponse().setResponseCode(401).setBody("""{"error":"x"}"""))
        assertEquals(LogoutPath.IMMEDIATE to emptyList<RedemptionJob>(), logout())
        server.enqueue(MockResponse().setResponseCode(404))
        assertEquals(
            "A server without a sign-out endpoint will never have it",
            LogoutPath.WITHOUT_JOB to emptyList<RedemptionJob>(),
            logout()
        )
    }
}
