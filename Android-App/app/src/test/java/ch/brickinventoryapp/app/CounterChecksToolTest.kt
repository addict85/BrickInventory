package ch.brickinventoryapp.app

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.util.concurrent.TimeUnit

/**
 * The tool of the CI job `counter-checks` (`tools/counter-checks.py`), executed in
 * a throwaway repository with a Gradle stand-in: it writes a
 * JUnit report, red exactly when the file contains “broken”.
 *
 * Counter-checks:
 *   A  in miss() `if not red` deleted → red “a counter-check that stays
 *      green makes the job red”
 *   B  a missing report counted as red (`return True, …`) → red “without
 *      a test report nothing counts as red”
 *   C  `git apply -R` omitted → red “a red counter-check passes …”
 *      (the file stays broken)
 *   D  in affected() always all patches returned → red “on a push it measures
 *      only …” (harmless-elsewhere stayed green) and “without an affected patch …” (exit 1)
 *   E  `return 0` for an empty selection deleted → red “without an affected patch …”
 *   F  the emptiness check again after the split into parts → red “on a push it
 *      measures only …” (part 2/2 returns 1, “No counter-checks under …”)
 *   G  in check() `git apply --check` skipped → red “the check mode …” (exit 0 for the
 *      outdated patch); the test-class lookup dropped → red, the same test (exit 0 for
 *      `Test: …MissingTest`)
 *   H  in check() the test-name lookup of `Red` dropped → red “the check mode …”
 *      (exit 0 for `Red: not a name`); MAX_PATCHES = 21 → red “the check mode …” (exit 0 for 21)
 *
 * Counter-checks, measured red as patches (patch since removed):
 *   counter-checks-empty-is-error  no affected counter-check counts as an error again
 *       → red “without an affected patch the run is green, without a base it measures all”
 *   counter-checks-selection-all  the selection on a push measures all patches again
 *       → red “on a push it measures only the patches whose target changed”
 */
class CounterChecksToolTest {

    private val root = File(System.getProperty("java.io.tmpdir"), "bim-counter-check-${System.nanoTime()}").apply { mkdirs() }
    private val project = File(root, "project").apply { mkdirs() }
    private val file = File(project, "source.txt")
    private val folder = File(project, "counter-checks").apply { mkdirs() }
    private val gradle = File(root, "gradle-stand-in.sh")

    init {
        file.writeText("intact\n")
        File(project, "core-data/src/test/java/ch/brickinventoryapp").apply { mkdirs() }
            .resolve("SourceTest.kt").writeText("class SourceTest {\n    fun `the source is intact`() {}\n}\n")
        gradle.writeText("""
            module=${'$'}{1#:}; module=${'$'}{module%%:*}; cls=${'$'}4
            grep -q uncompilable source.txt && { echo "e: compile error"; exit 1; }
            mkdir -p "${'$'}module/build/test-results/testDebugUnitTest"
            failure=""; grep -q broken source.txt && failure="<failure message='red'/>"
            printf '<testsuite><testcase name="the source is intact">%s</testcase><testcase name="other"/></testsuite>' "${'$'}failure" \
              > "${'$'}module/build/test-results/testDebugUnitTest/TEST-${'$'}cls.xml"
            [ -z "${'$'}failure" ]
        """.trimIndent())
        git("init", "-q")
        git("add", ".")
        git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "start")
    }

    @After
    fun tearDown() { root.deleteRecursively() }

    private fun git(vararg args: String): String {
        val p = ProcessBuilder(listOf("git") + args).directory(root).redirectErrorStream(true).start()
        val text = p.inputStream.bufferedReader().readText()
        check(p.waitFor(30, TimeUnit.SECONDS) && p.exitValue() == 0) { text }
        return text
    }

    /** A counter-check that sets [target] to [content], with header. */
    private fun probe(name: String, content: String, red: String? = null, target: File = file, test: String = "SourceTest") {
        target.writeText("$content\n")
        val diff = git("diff")
        git("checkout", "--", ".")
        File(folder, "$name.patch").writeText(
            "Counter-check: $name\nModule: core-data\nTest: ch.brickinventoryapp.$test\n" +
                (red?.let { "Red: $it\n" } ?: "") + "\n" + diff)
    }

    private fun jobRun(basis: String? = null, part: String? = null, mode: String? = null): Pair<Int, String> {
        val pb = ProcessBuilder(listOfNotNull("python3", File("../tools/counter-checks.py").absolutePath, mode, folder.path))
            .directory(project).redirectErrorStream(true)
        pb.environment()["COUNTER_CHECK_GRADLE"] = "sh ${gradle.path}"
        if (basis != null) pb.environment()["COUNTER_CHECK_BASE"] = basis else pb.environment().remove("COUNTER_CHECK_BASE")
        pb.environment().remove("GITHUB_STEP_SUMMARY")
        pb.environment().remove("COUNTER_CHECK_RESULTS")
        pb.environment()["COUNTER_CHECK_CORE"] = "SourceTest"
        if (part != null) pb.environment()["COUNTER_CHECK_PART"] = part else pb.environment().remove("COUNTER_CHECK_PART")
        val p = pb.start()
        val text = p.inputStream.bufferedReader().readText()
        check(p.waitFor(60, TimeUnit.SECONDS)) { text }
        return p.exitValue() to text
    }

    @Test
    fun `a red counter-check passes, and afterwards the source is intact again`() {
        probe("makes-broken", "broken", red = "is intact")
        val (code, text) = jobRun()
        assertEquals(text, 0, code)
        assertTrue(text, text.contains("red makes-broken.patch"))
        assertEquals("intact\n", file.readText())
    }

    @Test
    fun `a counter-check that stays green makes the job red`() {
        probe("harmless", "harmless")
        val (code, text) = jobRun()
        assertEquals(text, 1, code)
        assertTrue(text, text.contains("stayed green"))
        assertTrue(text, text.contains("::error title=Gegenprobe greift nicht::"))
    }

    @Test
    fun `without a test report nothing counts as red`() {
        probe("breaks-build", "uncompilable")
        val (code, text) = jobRun()
        assertEquals(text, 1, code)
        assertTrue(text, text.contains("no test report"))
        assertEquals("intact\n", file.readText())
    }

    @Test
    fun `the named test must be the red one`() {
        probe("wrong-test", "broken", red = "other")
        val (code, text) = jobRun()
        assertEquals(text, 1, code)
        assertTrue(text, text.contains("“other” stayed green"))
    }

    @Test
    fun `on a push it measures only the patches whose target changed`() {
        val other = File(project, "other.txt").apply { writeText("quiet\n") }
        git("add", ".")
        git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "other")
        val basis = git("rev-parse", "HEAD").trim()
        file.writeText("intact\nstill intact\n")
        git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qam", "source")
        probe("makes-broken", "broken", red = "is intact")
        probe("harmless-elsewhere", "loud", target = other)
        val (code, text) = jobRun(basis)
        assertEquals(text, 0, code)
        assertTrue(text, text.contains("1 of 2 counter-checks affected") && text.contains("red makes-broken.patch"))
        assertTrue(text, !text.contains("harmless-elsewhere"))
        // Fewer affected patches than parts: the empty part is green, not “no counter-checks”.
        val (empty, without) = jobRun(basis, part = "2/2")
        assertEquals(without, 0, empty)
        assertTrue(without, without.contains("Part 2/2"))
    }

    @Test
    fun `without an affected patch the run is green, without a base it measures all`() {
        probe("harmless", "harmless")
        val header = git("rev-parse", "HEAD").trim()
        val (code, text) = jobRun(header)
        assertEquals(text, 0, code)
        assertTrue(text, text.contains("None of the 1 counter-checks"))
        val (unknown, all) = jobRun("0000000000000000000000000000000000000000")
        assertEquals(all, 1, unknown)
        assertTrue(all, all.contains("stayed green"))
    }

    @Test
    fun `an outdated patch and an empty folder are errors, not success`() {
        assertEquals(1, jobRun().first)
        probe("outdated", "broken")
        file.writeText("changed\n")
        val (code, text) = jobRun()
        assertEquals(text, 1, code)
        assertTrue(text, text.contains("no longer applies"))
    }

    @Test
    fun `the check mode needs no Gradle and names every patch that no longer fits`() {
        probe("makes-broken", "broken", red = "is intact")
        val (code, text) = jobRun(mode = "--check")
        assertEquals(text, 0, code)
        assertTrue(text, text.contains("1 of 1 counter-checks apply"))
        assertTrue("Gradle ran", !File(project, "core-data/build").exists())
        probe("wrong-class", "broken", test = "MissingTest")
        val (missing, why) = jobRun(mode = "--check")
        assertEquals(why, 1, missing)
        assertTrue(why, why.contains("MissingTest"))
        File(folder, "wrong-class.patch").delete()
        // `Red` is looked up in the test names: a message text would read as “stayed green”.
        probe("message-not-name", "broken", red = "not a name")
        val (message, text2) = jobRun(mode = "--check")
        assertEquals(text2, 1, message)
        assertTrue(text2, text2.contains("is not part of a test name"))
        File(folder, "message-not-name.patch").delete()
        // At most 20 patches (with makes-broken 21 here): the security core only, pitest covers the rest.
        repeat(20) { probe("copy-$it", "broken", red = "is intact") }
        val (many, text3) = jobRun(mode = "--check")
        assertEquals(text3, 1, many)
        assertTrue(text3, text3.contains("21 patches, at most 20"))
        (0 until 20).forEach { File(folder, "copy-$it.patch").delete() }
        file.writeText("changed\n")
        val (stale, reason) = jobRun(mode = "--check")
        assertEquals(reason, 1, stale)
        assertTrue(reason, reason.contains("no longer applies") && reason.contains("0 of 1"))
    }
}
