package ch.brickinventoryapp.data.testing

import ch.brickinventoryapp.data.service.PdfJobStream
import ch.brickinventoryapp.data.util.PartListVault
import ch.brickinventoryapp.model.json.BrickJson
import ch.brickinventoryapp.security.StoreCipher
import okhttp3.OkHttpClient

// The transport's factories (test server, device stores, trust) lie in core-data-remote's fixtures;
// these build what only core-data holds.

/** The PDF job's event stream over [client]; the stream asks the placeholder address, the client redirects it. */
fun testPdfJobStream(client: OkHttpClient): PdfJobStream = PdfJobStream(client, BrickJson)

/** The parts-list vault with a fixed key: Robolectric has no Keystore. */
fun testPartListVault(key: Byte = 7): PartListVault = PartListVault(StoreCipher { ByteArray(32) { key } })
