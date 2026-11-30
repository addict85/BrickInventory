package ch.brickinventoryapp.app

import ch.brickinventoryapp.testing.Sources
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * Structure of the Android workflow (structure check): the counter-checks job measures every
 * counter-check against a real test class, and the release path runs with fixed tooling,
 * names the certificate and hands out no installable APK outside of a tag.
 *
 * Counter-checks (measured red as patches):
 *   counter-checks-job-soft     continue-on-error in the job `counter-checks` → red “the counter-checks job …”
 *   release-image-floating   job `sign` (android-signing.yml) on ubuntu-latest → red “the release path …”
 *   workflow-image-floating  job `counter-checks` on ubuntu-latest → red “the release path …”
 *   (local) in the header of a patch `Red:` followed by a message instead of a test name → red “the counter-checks job …”
 *   (local) job `counter-checks-fit` calls the tool without `--check` → red “the counter-checks job …”
 *   (local) `- '.github/workflows/android-signing.yml'` removed from the filter of `changes` → red “the release path …”
 *   (local) a copy of a patch (21 patches) → red “… at most 20: security core only”
 */
class AndroidWorkflowTest {

    private val workflow = Sources.workflow()
    private val signingPath = Sources.workflow("android-signing.yml")
    private val approval = Sources.workflow("android-release.yml")

    /** The body of a job up to the next job. */
    private fun job(name: String, text: String = workflow): String {
        val part = text.split(Regex("""\n  ${Regex.escape(name)}:\n""")).getOrNull(1)
        assertTrue("job $name missing", part != null)
        return part!!.split(Regex("""\n  [\w-]+:\n""")).first()
    }

    /** The run block of the step with this name. */
    private fun step(name: String, text: String = workflow): String {
        val z = text.lines()
        val i = z.indexOfFirst { it.trim() == "- name: $name" }
        assertTrue("step “$name” missing", i >= 0)
        val r = (i + 1 until z.size).first { Regex("""^\s+run: \|\s*$""").matches(z[it]) }
        val deep = z[r + 1].length - z[r + 1].trimStart().length
        val end = (r + 1 until z.size).firstOrNull { z[it].isNotBlank() && z[it].length - z[it].trimStart().length < deep } ?: z.size
        return z.subList(r + 1, end).joinToString("\n")
    }

    private fun header(patch: File, field: String) =
        Regex("^$field: (.+)$", RegexOption.MULTILINE).find(patch.readText().substringBefore("\ndiff --git "))?.groupValues?.get(1)

    @Test
    fun `the counter-checks job measures every patch counter-check against a real test class`() {
        val j = job("counter-checks")
        assertTrue("the job does not call the tool", "python3 tools/counter-checks.py counter-checks" in j)
        assertFalse("a green counter-check must turn the run red", "continue-on-error" in j)
        val fit = job("counter-checks-fit")
        assertTrue("every push checks that all patches still apply", "python3 tools/counter-checks.py --check counter-checks" in fit)
        assertFalse("the fit check runs without Gradle", "gradlew" in fit || "setup-java" in fit)
        val patches = File(Sources.project, "counter-checks").listFiles { f -> f.name.endsWith(".patch") }.orEmpty()
        assertTrue("Only ${patches.size} patches — does the search still apply?", patches.size >= 15)
        // Patches only for the security core (TLS, Keystore, token, step-up); pitest covers the
        // rest of the security modules, every other counter-check stands in its test header.
        assertTrue("${patches.size} patches, at most 20: security core only (CLAUDE.md)", patches.size <= 20)
        val classes = patches.map { p ->
            assertTrue("${p.name}: header without counter-check or red", header(p, "Counter-check") != null && header(p, "Red") != null)
            val full = header(p, "Test").orEmpty()
            val file = File(Sources.project, "${header(p, "Module")}/src/test/java/${full.replace('.', '/')}.kt")
            assertTrue("${p.name}: $full does not lie in ${header(p, "Module")}", file.isFile)
            // `counter-checks.py` searches `Red` in the names of the failed tests, not in their
            // messages; a message text would mean “stayed green” although the test was red.
            val names = Regex("""fun `([^`]+)`|fun (\w+)\(""").findAll(file.readText()).map { it.value }.toList()
            assertTrue("${p.name}: red “${header(p, "Red")}” is not a test name in $full",
                names.any { header(p, "Red").orEmpty() in it })
            full.substringAfterLast('.')
        }.toSet()
        for (k in listOf("CertificatePinTest", "TokenVaultTest", "StepApprovalTest")) assertTrue("$k needs a counter-check", k in classes)
    }

    @Test
    fun `the release path has fixed tooling, a named certificate and no probe APK to install`() {
        val jobs = listOf("build" to workflow, "handover" to workflow, "sign" to signingPath, "describe" to signingPath,
            "apk-check" to signingPath, "tag" to approval, "release" to approval)
        for ((j, text) in jobs) assertTrue("$j runs on a changing image", "runs-on: ubuntu-24.04" in job(j, text))
        val all = listOf(workflow, signingPath, approval, Sources.workflow("android-attestation.yml"))
        assertTrue("an Android job runs on ubuntu-latest", all.none { "ubuntu-latest" in it })
        assertFalse("tools “the newest of the image”", all.any { "build-tools/*/" in it })
        val sign = step("Signieren", signingPath)
        assertTrue(Regex("""TOOLS="\${'$'}ANDROID_HOME/build-tools/\d+\.\d+\.\d+"""").containsMatchIn(sign))
        assertTrue("the signing tools are not checked against fixed checksums",
            Regex("""[0-9a-f]{64} "\${'$'}TOOLS/zipalign"[\s\\]+[0-9a-f]{64} "\${'$'}TOOLS/lib/apksigner\.jar"[\s\\]+\| sha256sum -c -""")
                .containsMatchIn(sign))
        val should = File(Sources.project, "tools/release-certificate.sha256").readLines()
            .map { it.substringBefore('#').trim() }.firstOrNull { Regex("^[0-9a-f]{64}$").matches(it) }
        assertTrue("docs/RELEASE.md does not name the stored certificate",
            should != null && "SHA-256 $should" in File(Sources.project, "docs/RELEASE.md").readText())
        val provide = step("BrickInventory.apk als Release bereitstellen", approval)
        for (s in listOf("tools/release-certificate.sha256", "Signierzertifikat SHA-256: \\`\$CERT\\`", "apksigner verify --print-certs"))
            assertTrue("release step without “$s”", s in provide)
        // One path list (job `changes`) for push and pull request: a workflow change must build too.
        val paths = job("changes")
        assertTrue("the path filter misses a workflow", "- '.github/workflows/android.yml'" in paths && "- '.github/workflows/android-signing.yml'" in paths)
        assertTrue("tags must build whatever changed", "startsWith(github.ref, 'refs/tags/')" in paths)
        assertTrue("an installable APK outside a tag",
            Regex("""if \[ "\${'$'}REAL" != "true" \]; then\n\s+mv "\${'$'}APK_OUT" "\${'$'}OUT_DIR/apk/release/BrickInventory\.apk\.probe-nicht-installieren"""")
                .containsMatchIn(sign))
        assertTrue("BrickInventory.apk.probe-nicht-installieren" in step("Probe-APK für die Prüfung benennen", signingPath))
        assertFalse("checksums-compare" in job("checksums"))
        val together = job("checksums-summary")
        assertTrue("checksum-compare.py" in together)
        assertEquals("the summary is produced without Gradle", false,
            Regex("gradlew|setup-gradle").containsMatchIn(together))
    }
}
