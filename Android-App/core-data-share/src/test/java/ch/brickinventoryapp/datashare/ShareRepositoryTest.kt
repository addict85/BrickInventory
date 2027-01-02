package ch.brickinventoryapp.datashare

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import ch.brickinventoryapp.dataapi.instructions.DownloadFailed
import ch.brickinventoryapp.dataapi.share.ShareResult
import ch.brickinventoryapp.dataapi.share.SharedInstruction
import ch.brickinventoryapp.dataapi.share.SharedPartsQuery
import ch.brickinventoryapp.dataapi.share.SharedPdf
import ch.brickinventoryapp.dataapi.share.SharedSetsQuery
import ch.brickinventoryapp.dataapi.share.SharedView
import ch.brickinventoryapp.dataremote.testing.ShareTls
import ch.brickinventoryapp.dataremote.testing.ShareTls.CADDY_ROOT
import ch.brickinventoryapp.dataremote.testing.ShareTls.cert
import ch.brickinventoryapp.dataremote.testing.ShareTls.trusting
import ch.brickinventoryapp.datashare.testing.NO_ACCOUNT
import ch.brickinventoryapp.model.data.SparePartChoice
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.domain.CurrencyCode
import ch.brickinventoryapp.model.domain.Money
import ch.brickinventoryapp.model.domain.PartView
import ch.brickinventoryapp.model.domain.SetSort
import ch.brickinventoryapp.model.domain.TilePrice
import ch.brickinventoryapp.model.domain.WantedSort
import ch.brickinventoryapp.model.json.BrickJson
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.model.trust.fingerprintReadable
import ch.brickinventoryapp.model.util.LockWipe
import ch.brickinventoryapp.security.GuestKeys
import ch.brickinventoryapp.security.TokenEncryption
import ch.brickinventoryapp.security.spkiFingerprint
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import okhttp3.Dns
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.SocketPolicy
import okio.Buffer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File
import java.net.InetAddress
import java.util.Base64
import java.util.concurrent.TimeUnit
import javax.net.ssl.X509ExtendedTrustManager

/**
 * A guest share against a real TLS server: the code step, the stored credential, the lists, the end of a share
 * and a certificate that does not carry the link's fingerprint. The server's chain is a home server's own CA (the
 * fixed certificates of OldServerPinTest); the "system" knows that CA only where a test says so.
 *
 * Counter-checks (each alone, then reverted):
 *   A  GuestShareStore.write() stores the JSON instead of vault.encrypt(...) → red „confirm stores the guest token
 *      encrypted …“ (token and owner name readable in shared_prefs)
 *   B  ShareClients without the fingerprint (always system trust) → red „a certificate without the link's root is
 *      refused …“ (the request reaches the server)
 *   C  call() without the certificate branch (every IOException is Network) → red „a certificate without …“
 *      (Network instead of CertificateRejected)
 *   D  refusal() without the 410 branch → red „a revoked share ends …“ (Failed instead of Ended)
 *   E  ShareClients with an OkHttp disk cache in the app's cacheDir → red „the lists stay in memory …“ (the set name
 *      in a cached response)
 *   F  causes() following only getCause(), not the suppressed failures → red „a refused pin stays a certificate
 *      problem when another address …“ (Network: the refused 127.0.0.2 is thrown, the pin refusal suppressed)
 *   H  GuestShareStore's @Inject constructor without lockWipe.register → red „the device lock drops …“ (records
 *      still held); ShareRepositoryImpl without its registration → red there too (picture-1 from memory, 3 requests)
 *   G  shares as store.all.map { … }.stateIn(scope) → red „a revoked share ends …“ in CI on 0c09d319 (the list
 *      still held the share right after remove(); the mapping ran later on the IO scope)
 *   J  imageUrl() resolving a path without comparing the origin → red „a picture address that resolves to …“
 *   I  (14.12.2026) instructionPdf() calling downloadShareInstruction() with "" as auth → red „a set's
 *      instructions and their PDF …“ (no Share header)
 *   J  instructionPdf() reading the body without the isSuccessful check → red „a set's instructions and their
 *      PDF …“ (the 404's error text instead of DownloadFailed(404))
 *   K  (15.12.2026) instructionPdf() always calling downloadShareInstruction() → red „a set's instructions and
 *      their PDF …“ (the owner's own PDF asked at …/instructions/7); set() dropping `manual` → red there too
 *   L  (15.12.2026) asTilePrice() without the market-price fallback of an older server → red „the owner's filters
 *      go on the wire …“ (TilePrice(null, null, null))
 *   M  wanted() sending null instead of `condition?.identifier` → red „the owner's filters …“ (no condition=U)
 *   O  (15.12.2026) requestCode() without the pinPending() check → red „a link's own root counts only once typed
 *      in …“ (the request reaches the server); pinPending() without the system-root branch → red there too
 *   Q  pinPending() taking clients.systemRoots for every host → red „a link's own root counts only once typed in …“
 *      (localhost:… and 192.168.1.20:3000 count at once)
 *   S  inEnglish() always null → red „the owner's filters …“ (no search_also: the guest finds no „Stein“)
 *   P  (15.12.2026) remove() without clients.drop() → red „a revoked share ends …“ (one open connection, the same
 *      client)
 *   T  takeLeave() without withTimeoutOrNull, before the store is cleared → red „a silent share server …“
 *   U  shareBase without ShortAnswers → red „an answer without end …“ (the 20 MB are read and shown)
 *   N  partsFacts() asking the colours before looking at the first answer → red „hidden purchase prices …“
 *      (5 requests); the overview mapping with costBasis ?: Money.NULL → red there too (0 instead of null) *   R  (not measured) removeAll() without its remove() loop → red „removing all ends each share at its
 *      server …“ (no logout request); without store.clearAll() → red there too (the trusted host stays on disk)
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class ShareRepositoryTest {

    private val ctx: Context = ApplicationProvider.getApplicationContext()
    private val server = MockWebServer()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    /** Reversible, but never the plaintext: a reader of the preferences file must not find the token. */
    private val vault = object : TokenEncryption {
        override fun encrypt(plaintext: String) = "v1:" + Base64.getEncoder().encodeToString(plaintext.reversed().toByteArray())
        override fun decrypt(saved: String) = String(Base64.getDecoder().decode(saved.removePrefix("v1:"))).reversed()
    }

    private val lockWipe = LockWipe()

    private fun repository(
        system: X509ExtendedTrustManager = trusting(CADDY_ROOT),
        dns: Dns = Dns.SYSTEM,
        store: GuestShareStore = GuestShareStore(ctx, vault, BrickJson, lockWipe),
        clients: ShareClients = ShareClients({ system }, BrickJson, dns),
    ) = ShareRepositoryImpl(store, clients, Dispatchers.IO, scope, lockWipe, GuestKeys.NONE, NO_ACCOUNT)

    /** What the guest screens read, over the same access. */
    private val ShareRepositoryImpl.content: SharedContentImpl get() = SharedContentImpl(this)

    @After
    fun tearDown() {
        server.shutdown()
        scope.cancel()
    }

    private fun start(vararg bodies: Pair<Int, String>) {
        server.useHttps(ShareTls.serverSockets(), false)
        for ((status, body) in bodies) server.enqueue(MockResponse().setResponseCode(status).setBody(body))
        server.start()
    }

    private fun host() = "localhost:${server.port}"

    private suspend fun confirmed(repo: ShareRepositoryImpl, fp: String? = null): String {
        assertEquals(ShareResult.Ok(Unit), repo.requestCode(host(), fp, LINK))
        val r = repo.confirm(host(), fp, LINK, " 12345678 ")
        assertTrue("confirm: $r", r is ShareResult.Ok)
        return (r as ShareResult.Ok).value.id
    }

    @Test
    fun `confirm stores the guest token encrypted and sends it as the Share header`() = runBlocking {
        start(200 to SENT, 200 to CONFIRMED, 200 to SETS)
        val repo = repository()
        val id = confirmed(repo)
        val open = server.takeRequest(1, TimeUnit.SECONDS)!!
        assertEquals("/api/v2/share/open", open.path)
        assertTrue(open.body.readUtf8().contains("\"client\":\"app\""))
        val confirm = server.takeRequest(1, TimeUnit.SECONDS)!!.body.readUtf8()
        assertTrue(confirm, confirm.contains("\"code\":\"12345678\"") && confirm.contains("\"client\":\"app\""))

        val shared = repo.shares.value.single()
        assertEquals("Anna" to setOf(SharedView.SETS, SharedView.FINANCES), shared.ownerName to shared.views)
        val prefs = File(ctx.applicationInfo.dataDir, "shared_prefs").listFiles().orEmpty().joinToString("\n") { it.readText() }
        assertTrue("no guest record written", prefs.contains("v1:"))
        for (secret in listOf(GUEST, "Anna", LINK)) assertFalse("$secret in plaintext preferences", prefs.contains(secret))

        assertTrue(repo.content.sets(id, SharedSetsQuery(), 1) is ShareResult.Ok)
        assertEquals("Share $GUEST", server.takeRequest(1, TimeUnit.SECONDS)!!.getHeader("Authorization"))
    }

    @Test
    fun `the lists stay in memory, nothing of the owner's collection reaches the disk`() = runBlocking {
        start(200 to SENT, 200 to CONFIRMED, 200 to SETS, 200 to VALUED_SETS)
        val repo = repository()
        val id = confirmed(repo)
        val sets = repo.content.sets(id, SharedSetsQuery(), 1) as ShareResult.Ok
        assertEquals("Geteiltes Set", sets.value.sets.single().name)
        val finances = repo.content.valuedSets(id, "", "value") as ShareResult.Ok
        assertEquals(null, finances.value.sets.single().purchasePrice)
        assertTrue("a database was created: ${ctx.databaseList().toList()}", ctx.databaseList().isEmpty())
        val written = File(ctx.applicationInfo.dataDir).walkTopDown().filter { it.isFile }.toList()
        for (f in written) assertFalse("${f.name} holds the owner's data", f.readText().contains("Geteiltes Set"))
    }

    @Test
    fun `the device lock drops guest tokens and pictures from memory, unlocked they load again`() = runBlocking {
        start(200 to SENT, 200 to CONFIRMED, 200 to "picture-1", 200 to "picture-2")
        val store = GuestShareStore(ctx, vault, BrickJson, lockWipe)
        val repo = repository(store = store)
        val id = confirmed(repo)
        assertEquals("picture-1", repo.image(id, "/img/a.jpg")?.decodeToString())
        assertEquals("from memory", "picture-1", repo.image(id, "/img/a.jpg")?.decodeToString())
        assertEquals(GUEST, store.all.value?.single()?.guestToken)

        lockWipe.wipe()
        assertEquals("the decrypted records are gone", null, store.all.value)
        assertEquals("fetched anew, with the token read again", "picture-2", repo.image(id, "/img/a.jpg")?.decodeToString())
        assertEquals(4, server.requestCount)
    }

    @Test
    fun `a picture address that resolves to another host sends nothing, the guest token least of all`() = runBlocking {
        start(200 to SENT, 200 to CONFIRMED, 200 to "picture-1")
        val repo = repository()
        val id = confirmed(repo)
        val port = server.port
        for (address in listOf("/\\127.0.0.1:$port/x", "//127.0.0.1:$port/x", "\\\\127.0.0.1:$port/x", "/\\/127.0.0.1:$port/x")) {
            assertEquals(address, null, repo.image(id, address))
        }
        assertEquals("no request but the two of the code step", 2, server.requestCount)
        assertEquals("its own pictures still come", "picture-1", repo.image(id, "/img/a.jpg")?.decodeToString())
    }

    @Test
    fun `a set's instructions and their PDF come with the guest session, the PDF only into memory`() = runBlocking {
        start(200 to SENT, 200 to CONFIRMED, 200 to SET, 200 to PDF, 404 to MISSING, 200 to PDF)
        val repo = repository()
        val id = confirmed(repo)
        val detail = (repo.content.set(id, "75001-1") as ShareResult.Ok).value
        assertEquals("Geteiltes Set", detail.set.name)
        assertEquals(
            listOf(
                SharedInstruction(7, "Heft 1", "https://example.org/a.pdf", true),
                SharedInstruction(7, "Eigenes", "/api/v2/share/sets/75001-1/uploads/7", true, manual = true),
            ),
            detail.instructions,
        )
        val loaded = mutableListOf<Long>()
        val pdf = repo.instructionPdf(SharedPdf(id, "75001-1", 7)) { got, _ -> loaded += got }
        assertEquals(PDF, pdf.decodeToString())
        assertEquals(PDF.length.toLong(), loaded.last())
        repeat(3) { server.takeRequest() }
        val request = server.takeRequest(1, TimeUnit.SECONDS)!!
        assertEquals("/api/v2/share/sets/75001-1/instructions/7", request.path)
        assertEquals("Share $GUEST", request.getHeader("Authorization"))
        val refused = runCatching { repo.instructionPdf(SharedPdf(id, "75001-1", 8)) { _, _ -> } }.exceptionOrNull()
        assertEquals(404, (refused as? DownloadFailed)?.status)
        server.takeRequest()
        assertEquals(PDF, repo.instructionPdf(SharedPdf(id, "75001-1", 7, manual = true)) { _, _ -> }.decodeToString())
        assertEquals("/api/v2/share/sets/75001-1/uploads/7", server.takeRequest(1, TimeUnit.SECONDS)?.path)
        val written = File(ctx.applicationInfo.dataDir).walkTopDown().filter { it.isFile }.toList()
        for (f in written) assertFalse("${f.name} holds the PDF", f.readText().contains("%PDF-1.4"))
    }

    @Test
    fun `the owner's filters go on the wire and the answers become the owner's views`() = runBlocking {
        start(200 to SENT, 200 to CONFIRMED, 200 to SETS, 200 to PARTS, 200 to WANTED, 200 to EMPTY_PURCHASES)
        val repo = repository()
        val id = confirmed(repo)
        val sets = (repo.content.sets(id, SharedSetsQuery("rot", "Star Wars", SetSort.PRICE_DESCENDING), 2) as ShareResult.Ok).value
        val set = sets.sets.single()
        // An older server's single `image` path becomes the owner's local image; the tile falls back to the market price.
        assertEquals("/images/sets/75001-1.jpg" to null, set.imageLocal to set.imageUrl)
        assertEquals(TilePrice(Money.from(99.5), 12.5, "market"), sets.prices["75001-1"])
        assertEquals(listOf("Probe"), sets.themes)
        val query = SharedPartsQuery(search = "Stein 2", spare = SparePartChoice.ONLY, order = "name", withSets = true)
        val parts = repo.content.parts(id, query, 1) as ShareResult.Ok
        assertEquals(PartView("3001", partName = "Stein 2x4", colorId = 5, colorName = "Rot", totalQuantity = 7), parts.value.rows.single())
        val wanted = (repo.content.wanted(id, "", Condition.USED, WantedSort.NAME, 1) as ShareResult.Ok).value
        assertEquals(Condition.USED to CurrencyCode.CHF, wanted.rows.single().condition to wanted.rows.single().currency)
        assertEquals(ShareResult.Ok(emptyList<Any>()), repo.content.setPurchases(id, "75001-1"))
        repeat(2) { server.takeRequest() }
        assertEquals(
            "/api/v2/share/sets?search=rot&theme=Star%20Wars&sort=price_desc&page=2&page_size=60",
            server.takeRequest(1, TimeUnit.SECONDS)!!.path,
        )
        assertEquals(
            "/api/v2/share/parts?search=Stein%202&search_also=brick%202&spare=1&order=name&with_sets=1&page=1&page_size=60",
            server.takeRequest(1, TimeUnit.SECONDS)!!.path
        )
        assertEquals("/api/v2/share/wanted?condition=U&sort=name_asc&page=1&page_size=60", server.takeRequest(1, TimeUnit.SECONDS)!!.path)
        assertEquals("/api/v2/share/sets/75001-1/acquisitions", server.takeRequest(1, TimeUnit.SECONDS)!!.path)
    }

    @Test
    fun `hidden purchase prices stay null in the overview, and the first refusal of the parts sheet stands for it`() = runBlocking {
        start(200 to SENT, 200 to CONFIRMED, 200 to OVERVIEW, 403 to NOT_SHARED)
        val repo = repository()
        val id = confirmed(repo)
        val overview = (repo.content.financeOverview(id, "1y") as ShareResult.Ok).value
        assertEquals(Money.from(120.5), overview.cards.marketValue)
        assertEquals(null to null, overview.cards.costBasis to overview.cards.pnlAmount)
        assertEquals(ShareResult.ViewNotAllowed, repo.content.partsFacts(id))
        repeat(2) { server.takeRequest() }
        assertEquals("/api/v2/share/finances/overview?period=1y", server.takeRequest(1, TimeUnit.SECONDS)!!.path)
        assertEquals("/api/v2/share/parts/stats", server.takeRequest(1, TimeUnit.SECONDS)!!.path)
        assertEquals("colours and categories are not asked after the refusal", 4, server.requestCount)
    }

    @Test
    fun `a revoked share ends with the server's reason and can be removed`() = runBlocking {
        start(200 to SENT, 200 to CONFIRMED, 410 to EXPIRED, 200 to LOGGED_OUT)
        val clients = ShareClients({ trusting(CADDY_ROOT) }, BrickJson)
        val repo = repository(clients = clients)
        val id = confirmed(repo)
        assertEquals(ShareResult.Ended(expired = true), repo.content.sets(id, SharedSetsQuery(), 1))
        val held = clients.server(host(), null)
        repo.remove(id)
        assertTrue(repo.shares.value.isEmpty())
        repeat(3) { server.takeRequest() }
        assertEquals("/api/v2/share/logout", server.takeRequest(1, TimeUnit.SECONDS)!!.path)
        // Nothing of the removed share's server stays open: its client is gone with its idle connections.
        assertEquals("open connections after removal", 0, held.http.connectionPool.connectionCount())
        assertNotSame("the removed share's client stays", held, clients.server(host(), null))
    }

    @Test
    fun `removing all ends each share at its server and leaves nothing of the guest`() = runBlocking {
        start(200 to SENT, 200 to CONFIRMED, 200 to LOGGED_OUT)
        val store = GuestShareStore(ctx, vault, BrickJson, lockWipe)
        val repo = repository(store = store)
        confirmed(repo)
        store.trustHost("fremd.example")
        repo.removeAll()
        assertTrue(repo.shares.value.isEmpty())
        repeat(2) { server.takeRequest() }
        assertEquals("/api/v2/share/logout", server.takeRequest(1, TimeUnit.SECONDS)!!.path)
        val left = ctx.getSharedPreferences(GuestShareStore.FILE, Context.MODE_PRIVATE).all.keys
        assertTrue("nothing of the guest stays: $left", left.isEmpty())
    }

    /** A friend's server that is switched off: sign-out deletes the account's data only after this. */
    @Test
    fun `a silent share server holds up neither a removal nor removing all`() = runBlocking {
        start(200 to SENT, 200 to CONFIRMED)
        val silence = MockResponse().setSocketPolicy(SocketPolicy.NO_RESPONSE)
        server.enqueue(silence)
        val repo = repository()
        val id = confirmed(repo)
        val start = System.nanoTime()
        fun took() = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - start)
        val removal = launch(Dispatchers.IO) { repo.remove(id) }
        withTimeout(2_000) { repo.shares.first { it.isEmpty() } }
        assertTrue("gone from the list only after ${took()} ms", took() < 2_000)
        removal.join()
        assertTrue("the removal took ${took()} ms", took() < 6_000)

        for (body in listOf(SENT, CONFIRMED)) server.enqueue(MockResponse().setBody(body))
        server.enqueue(silence)
        confirmed(repo)
        val all = System.nanoTime()
        repo.removeAll()
        val ms = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - all)
        assertTrue("removing all took $ms ms", ms < 2_000)
        assertTrue(repo.shares.value.isEmpty())
    }

    /** Chunked, so no length warns of it; spaces are valid JSON between the values, the parser would take them all. */
    @Test
    fun `an answer without end stops before it fills the memory`() = runBlocking {
        start(200 to SENT, 200 to CONFIRMED)
        val body = Buffer().writeUtf8(SETS.dropLast(1))
        val blank = ByteArray(1024 * 1024) { ' '.code.toByte() }
        repeat(20) { body.write(blank) }
        server.enqueue(MockResponse().setChunkedBody(body.writeUtf8("}"), 64 * 1024))
        val repo = repository()
        val sets = repo.content.sets(confirmed(repo), SharedSetsQuery(), 1)
        val failure = (sets as? ShareResult.Failure)?.cause
        assertTrue("$sets", failure is Outcome.Failure.Network)
    }

    /** The last 32 hex characters, as the guest copies them from the owner's web app or the browser. */
    private fun ShareRepositoryImpl.typeIn(fp: String) =
        assertTrue("typed in", typePin(host(), fp, fingerprintReadable(fp).replace(":", "").takeLast(32)))

    @Test
    fun `a certificate without the link's root is refused before any request`() = runBlocking {
        start(200 to SENT)
        // The system trusts the server's CA, but the link names another root, typed in: the pin wins.
        val repo = repository(trusting(CADDY_ROOT))
        val wrongRoot = spkiFingerprint(cert(ROOT))
        repo.typeIn(wrongRoot)
        assertEquals(ShareResult.CertificateRejected(pinned = true), repo.requestCode(host(), wrongRoot, LINK))
        assertEquals("no request may reach the server", 0, server.requestCount)
        // The right root passes even where the system does not know the CA.
        val pinned = repository(trusting(ROOT))
        pinned.typeIn(spkiFingerprint(cert(CADDY_ROOT)))
        assertEquals(ShareResult.Ok(Unit), pinned.requestCode(host(), spkiFingerprint(cert(CADDY_ROOT)), LINK))
    }

    @Test
    fun `a link's own root counts only once typed in, a system root at once`() = runBlocking {
        start(200 to SENT)
        val own = spkiFingerprint(cert(CADDY_ROOT))
        val repo = repository(trusting(ROOT))
        assertTrue(repo.pinPending(host(), own))
        assertEquals(ShareResult.CertificateRejected(pinned = true), repo.requestCode(host(), own, LINK))
        assertEquals("without the check code no request goes out", 0, server.requestCount)
        assertFalse("a wrong check code does not count", repo.typePin(host(), own, "0".repeat(32)))
        assertTrue(repo.pinPending(host(), own))
        repo.typeIn(own)
        assertFalse(repo.pinPending(host(), own))
        assertEquals(ShareResult.Ok(Unit), repo.requestCode(host(), own, LINK))
        // Where the system knows the root, the link only narrows what is valid anyway: on a public name.
        val public = repository(trusting(CADDY_ROOT))
        assertFalse(public.pinPending("brick.example:443", own))
        // On this device or a private network no public CA certifies, so the system root counts only typed in.
        for (local in listOf(host(), "192.168.1.20:3000", "[fd00::1]:443", "10.0.0.2", "[fe80::1]", "127.0.0.1:8443")) {
            assertTrue(local, public.pinPending(local, own))
        }
        public.typeIn(own)
        assertFalse("typed in, the local host counts", public.pinPending(host(), own))
    }

    @Test
    fun `a refused pin stays a certificate problem when another address of the host failed first`() = runBlocking {
        start(200 to SENT)
        // As on a runner with "::1 localhost": the first address refuses, the second presents the wrong chain.
        // OkHttp then throws the first failure and only suppresses the pin refusal.
        val firstRefuses = Dns { listOf(InetAddress.getByName("127.0.0.2"), InetAddress.getByName("127.0.0.1")) }
        val repo = repository(trusting(CADDY_ROOT), firstRefuses)
        repo.typeIn(spkiFingerprint(cert(ROOT)))
        assertEquals(ShareResult.CertificateRejected(pinned = true), repo.requestCode(host(), spkiFingerprint(cert(ROOT)), LINK))
        assertEquals("no request may reach the server", 0, server.requestCount)
    }

    private companion object {
        val LINK = "L".repeat(43)
        const val GUEST = "guest-token-0123456789"
        const val EXPIRED = """{"success":false,"code":"share_expired","error":"abgelaufen"}"""
        const val LOGGED_OUT = """{"success":true}"""
        const val SENT = """{"success":true,"sent":true}"""
        const val SHARE = """{"owner_name":"Anna","views":["sets","finances"],"show_purchase_prices":false,"expires_at":"2027-03-12T10:00:00Z"}"""
        val CONFIRMED = """{"success":true,"share":$SHARE,"guest_token":"$GUEST"}"""
        const val SETS = """{"success":true,"total":1,"currency":"CHF","themes":["Probe"],"sets":[{"set_number":"75001-1",""" +
            """"name":"Geteiltes Set","year":2020,"theme":"Probe","pieces":50,"minifigs":0,"quantity":1,"condition":"new",""" +
            """"conditions":["new"],"market_price":99.5,"purchase_price":null,"pnl_percent":12.5,"image":"/images/sets/75001-1.jpg"}]}"""
        const val SET = """{"success":true,"currency":"CHF","set":{"set_number":"75001-1","name":"Geteiltes Set",""" +
            """"year":2020,"theme":"Probe","pieces":50,"minifigs":0,"quantity":1,"condition":"new","conditions":["new"],""" +
            """"market_price":null,"purchase_price":null,"pnl_percent":null,"image":null},"instructions":[{"id":7,""" +
            """"description":"Heft 1","url":"https://example.org/a.pdf","has_file":true,"manual":false},""" +
            """{"id":7,"description":"Eigenes","url":"/api/v2/share/sets/75001-1/uploads/7","has_file":true,"manual":true}]}"""
        const val PARTS = """{"success":true,"total":1,"page":1,"page_size":60,"parts":[{"part_number":"3001",""" +
            """"part_name":"Stein 2x4","color_id":5,"color_name":"Rot","color_hex":null,"quantity":7,"image":null}]}"""
        const val WANTED = """{"success":true,"total":1,"page":1,"page_size":60,"currency":"CHF","items":[{"set_number":"10294-1",""" +
            """"name":"Titanic","year":2021,"pieces":9090,"condition":"U","market_price":650.0,"image":null}]}"""
        const val EMPTY_PURCHASES = """{"success":true,"acquisitions":[]}"""
        const val NOT_SHARED = """{"success":false,"code":"share_view_not_allowed","error":"nicht geteilt"}"""
        const val CHART = """{"period":"1y","resolution":"month","enough_history":false,"points":[],"x_ticks":[],""" +
            """"y_ticks":[],"reference_line":null,"change":null}"""
        val OVERVIEW = """{"success":true,"as_of":"2026-12-12T10:00:00Z","currency":"CHF","prices_oldest_at":null,""" +
            """"cards":{"cost_basis":null,"market_value":120.5,"pnl_amount":null,"pnl_percent":null,"total_paid":null,""" +
            """"total_market_value":120.5,"cost_partial":false,"value_partial":false},"positions":{"total":1,"valued":1,""" +
            """"without_market_price":0,"without_purchase_price":1,"estimated_purchase_prices":0,"foreign_currency_purchases":0},""" +
            """"excluded":{"without_market_price_cost":null,"without_purchase_price_value":0},"sections":{""" +
            """"sets":{"purchase":null,"value":120.5},"parts":{"purchase":null,"value":0},"figs":{"purchase":null,"value":0}},""" +
            """"price_range":null,"day_change":null,"chart":$CHART}"""
        const val VALUED_SETS = """{"success":true,"total":1,"page":1,"page_size":1,"currency":"CHF","value_total":120.5,""" +
            """"sets":[{"quantity":1,"condition":"N","conditions":["N"],"image_url":null,"image_local":null,"avg_price":120.5,""" +
            """"value_total":120.5,"purchase_price":null,"purchase_total":null,"pnl_percent":null,"acquisitions":[],""" +
            """"set_number":"75001-1","name":"Geteiltes Set","year":2020,"added_at":null,"min_price":null,"max_price":null,""" +
            """"qty_avg_price":null,"no_price":false,"bl_unknown":false,"price_pending":false,"error":null,"error_code":null}]}"""
        const val PDF = "%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\n%%EOF\n"
        const val MISSING = "File not found"

        const val ROOT = "MIIBlTCCATugAwIBAgIUCbgn7Upu9fEAMGToKKauXo+baGUwCgYIKoZIzj0EAwIwFzEVMBMGA1UEAwwMQnJpY2sgV3VyemVsMCAXDTI2MTAzMDE1NDI1OFoYDzIxMjYxMDA2MTU0MjU4WjAXMRUwEwYDVQQDDAxCcmljayBXdXJ6ZWwwWTATBgcqhkjOPQIBBggqhkjOPQMBBwNCAAR8FJcl3BEyvVpJgfQ/T5qw/+pweuS6179KUZKyiCZGxiBp5q11Lyk/Z/qZ3lYWC8vf5F1vn/BNqU7bbKB3HhkPo2MwYTAdBgNVHQ4EFgQUXGDtWh02N49g+YF9OEkqvnoC1EgwHwYDVR0jBBgwFoAUXGDtWh02N49g+YF9OEkqvnoC1EgwDwYDVR0TAQH/BAUwAwEB/zAOBgNVHQ8BAf8EBAMCAQYwCgYIKoZIzj0EAwIDSAAwRQIhALnFIf/TxItrcCD4WHUT6D3XfqsMqHQ8Rx7Qjc7304s4AiADtT8yG+NtvZHTDM/cmC/eJWf/LsA1xnJTA5yXuGlxzg=="
    }
}
