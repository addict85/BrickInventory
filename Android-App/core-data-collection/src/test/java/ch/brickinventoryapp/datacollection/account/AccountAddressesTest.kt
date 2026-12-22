package ch.brickinventoryapp.datacollection.account

import ch.brickinventoryapp.datacollection.account.testing.testAccountRepository
import ch.brickinventoryapp.dataremote.testing.PathServer
import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.model.domain.AccountCreation
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.ProfileChange
import ch.brickinventoryapp.model.domain.ProfileSaved
import ch.brickinventoryapp.model.domain.QrPairing
import ch.brickinventoryapp.model.domain.SecondFactorStatus
import ch.brickinventoryapp.model.domain.StepUpProof
import ch.brickinventoryapp.model.outcome.Outcome
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The own account's calls (AccountRepositoryImpl) against a test server: profile, password, second factor,
 * passkeys, devices, settings and QR pairing each reach their address, carry the step-up proof where the server
 * asks for one, and read the answer into the view. The screens of feature-account check what they show; this test
 * checks what crosses the wire, which no screen sees.
 *
 * Counter-checks (by hand, not run in this change):
 *   A  StepUpProof.asRequest without the code → red „the proof travels with every guarded change“;
 *   B  updateProfile reading `emailSent` as `emailChanged` → red „the answers become the views“ (ProfileSaved);
 *   C  qrLogin without the pickup check → red „a pairing without pickup is refused“;
 *   D  the address of deletePasskey without the id → red „every account action reaches its address“.
 */
class AccountAddressesTest {

    private val bodies = mutableMapOf<String, String>()
    private val paths = PathServer().apply {
        priority = { _, path -> 200 to (bodies[path.substringBefore('?')] ?: """{"success":true}""") }
    }
    private val account = testAccountRepository(paths.onTick())
    private val proof = StepUpProof(password = "secret", code = "123456")

    @After
    fun tearDown() {
        paths.checkReadIn()
        paths.server.shutdown()
    }

    @Test
    fun `every account action reaches its address`() = runBlocking {
        val results = listOf(
            account.disableSecondFactor(proof),
            account.secondFactorNewCodes(proof),
            account.deleteAccount(proof),
            account.deletePasskey(4, proof),
            account.passkeyRegisterOptions(proof),
            account.revokeToken("t-9"),
            account.endOther(),
            account.discardQr("p-1"),
            account.updateSettings(CurrencyCode("EUR"), Condition.USED),
            account.setRemoveEmptyVouchers(true),
            account.setUserDefaultCondition(null),
            account.forgotPassword("lea@example.org"),
            account.secondFactorConfirm("654321"),
        )
        assertTrue("$results", results.all { it is Outcome.Success })
        assertEquals(
            listOf(
                "POST /api/v2/auth/second-factor/disable", "POST /api/v2/auth/second-factor/codes", "DELETE /api/v2/auth/account",
                "DELETE /api/v2/auth/passkeys/4", "POST /api/v2/auth/passkey/register/options", "DELETE /api/v2/settings/tokens/t-9",
                "POST /api/v2/settings/sessions/end-others", "POST /api/v2/auth/qr-login/discard", "PUT /api/v2/settings",
                "PUT /api/v2/settings", "POST /api/v2/settings/user/default-condition", "POST /api/v2/auth/forgot-password",
                "POST /api/v2/auth/second-factor/confirm",
            ),
            paths.requests.toList(),
        )
        assertEquals("""{"currency":"EUR","price_condition":"U"}""", paths.bodyBytes[8])
        assertEquals("""{"remove_empty_vouchers":"1"}""", paths.bodyBytes[9])
        assertEquals("no own default is an empty one", """{"condition":""}""", paths.bodyBytes[10])
    }

    @Test
    fun `the proof travels with every guarded change`() = runBlocking {
        account.disableSecondFactor(proof)
        account.deleteAccount(proof)
        account.deletePasskey(4, proof)
        account.updateProfile(ProfileChange("lea", "lea@example.org", "Lea", null), proof)
        for (body in paths.bodyBytes) assertTrue(body, "\"code\":\"123456\"" in body)
        assertTrue(
            paths.bodyBytes[3],
            "\"password_current\":\"secret\"" in paths.bodyBytes[3] && "\"username\":\"lea\"" in paths.bodyBytes[3]
        )
        account.changePassword("old", "new-and-long", "123456", null, revokePasskeys = true)
        val change = paths.bodyBytes.last()
        assertTrue(
            change,
            "\"current\":\"old\"" in change && "\"newPassword\":\"new-and-long\"" in change && "\"passkeys_revoked\":true" in change
        )
    }

    @Test
    fun `the answers become the views`() = runBlocking {
        bodies["/api/v2/auth/second-factor"] = """{"success":true,"active":true,"codes_left":4}"""
        bodies["/api/v2/auth/profile"] = """{"success":true,"emailChanged":true,"emailSent":false}"""
        bodies["/api/v2/auth/register"] = """{"success":true,"email_sent":true}"""
        bodies["/api/v2/auth/qr-login"] = """{"success":true,"pickup":"p-1","code":"7Q4K","expires_in":120}"""
        bodies["/api/v2/settings/tokens/t-9"] = """{"success":true,"deleted":1}"""
        assertEquals(Outcome.Success(SecondFactorStatus(true, 4)), account.secondFactorStatus())
        assertEquals(
            Outcome.Success(ProfileSaved(newAddress = true, mailSent = false)),
            account.updateProfile(ProfileChange("lea", "new@example.org", null, null), proof)
        )
        val created = account.register(AccountCreation("lea", "lea@example.org", null, null, "long-password", "de"))
        assertEquals(true, (created as Outcome.Success).data.emailSent)
        assertEquals(Outcome.Success(QrPairing("p-1", "7Q4K", 120)), account.qrLogin("token", "Pixel"))
        assertEquals(Outcome.Success(1), account.revokeToken("t-9"))
        // The rest reads its view from an empty answer without failing.
        val reads = listOf(
            account.getRegistrationStatus(), account.getPasskeys(), account.getTokens(), account.getSettings(),
            account.getAppTheme(), account.setOwnDesign(Design.STUD), account.getDefaultCondition(), account.pickUpQr("p-1", true),
            account.setUpSecondFactor("secret"), account.getMe(), account.passkeyOptions("login"),
            account.registerPasskey("{}", "Pixel"),
        )
        assertTrue("$reads", reads.all { it is Outcome.Success })
        assertEquals("""{"theme":"noppe"}""", paths.bodyBytes[paths.requests.indexOf("POST /api/v2/settings/user/theme")])
    }

    @Test
    fun `a pairing without pickup is refused, a profile without user too`() = runBlocking {
        bodies["/api/v2/auth/qr-login"] = """{"success":true,"pickup":"","code":"7Q4K"}"""
        bodies["/api/v2/auth/profile"] = """{"success":true,"user":null,"error":"gone"}"""
        assertEquals(Outcome.Failure.Refusal(), account.qrLogin("token", "Pixel"))
        assertEquals(Outcome.Failure.Refusal("gone"), account.getProfile())
    }

    @Test
    fun `a passkey sign-in sends the assertion and reads the login`() = runBlocking {
        bodies["/api/v2/auth/passkey/login"] = """{"success":true,"token":"tok","user":{"id":3,"username":"lea"}}"""
        val login = account.loginPasskey("https://brick.example.org", JsonObject(emptyMap()), "app")
        assertTrue("$login", login is Outcome.Success)
        assertTrue(paths.bodyBytes.last(), "\"scope\":\"app\"" in paths.bodyBytes.last())
    }
}
