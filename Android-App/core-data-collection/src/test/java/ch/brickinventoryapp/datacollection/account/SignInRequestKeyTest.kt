package ch.brickinventoryapp.datacollection.account

import ch.brickinventoryapp.dataremote.account.SignInBinding
import ch.brickinventoryapp.dataremote.testing.TestApi
import ch.brickinventoryapp.model.json.BrickJson
import ch.brickinventoryapp.network.util.ProofOrigin
import kotlinx.coroutines.test.runTest
import okhttp3.mockwebserver.MockWebServer
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The sign-in carries the request key (server: bound in the same request), and what the server answers decides
 * whether the separate deposit still runs.
 *
 * Counter-checks (each measured red once):
 *   A  `requestKey` not passed into LoginRequest → red "the sign-in carries the request key …" (no request_key)
 *   B  signedInWith() fed `true` regardless of the answer → red "a refusal with a second factor …"
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class SignInRequestKeyTest {

    private val server = MockWebServer().apply { start() }

    private class Binding : SignInBinding {
        var reported: Boolean? = null
        override suspend fun chainForSignIn(): List<String> = listOf("Y2hhaW4=", "cm9vdA==")
        override fun signedInWith(bound: Boolean) {
            reported = bound
        }
    }

    private fun repository(binding: Binding) = AccountRepositoryImpl(TestApi.forTarget(server), BrickJson, binding, ProofOrigin())

    @After
    fun tearDown() = server.shutdown()

    @Test
    fun `the sign-in carries the request key and reports the binding`() = runTest {
        val binding = Binding()
        server.enqueue(
            TestApi.response(
                """{"success":true,"token":"t1","never_expires":true,"cookie_missing":false,"request_key_bound":true,""" +
                    """"user":{"id":1,"username":"anna","is_admin":false}}"""
            )
        )
        repository(binding).login("https://nas.example", "anna", "geheim", null, "app", null)
        val body = JSONObject(server.takeRequest().body.readUtf8())
        val chain = body.getJSONObject("request_key").getJSONArray("chain")
        assertEquals(listOf("Y2hhaW4=", "cm9vdA=="), List(chain.length()) { chain.getString(it) })
        assertEquals(true, binding.reported)
    }

    @Test
    fun `a refusal with a second factor reports nothing`() = runTest {
        val binding = Binding()
        server.enqueue(TestApi.response("""{"success":false,"error":"Code fehlt","second_factor":true}""", 401))
        repository(binding).login("https://nas.example", "anna", "geheim", null, "app", null)
        assertEquals(null, binding.reported)
        assertFalse(server.takeRequest().body.readUtf8().isEmpty())
    }
}
