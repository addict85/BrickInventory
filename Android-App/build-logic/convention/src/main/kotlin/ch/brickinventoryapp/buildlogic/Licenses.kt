package ch.brickinventoryapp.buildlogic

import org.gradle.api.DefaultTask
import org.gradle.api.GradleException
import org.gradle.api.Project
import org.gradle.api.artifacts.component.ModuleComponentIdentifier
import org.gradle.api.artifacts.result.ResolvedArtifactResult
import org.gradle.api.file.RegularFileProperty
import org.gradle.api.provider.Property
import org.gradle.api.tasks.Input
import org.gradle.api.tasks.Internal
import org.gradle.api.tasks.OutputFile
import org.gradle.api.tasks.TaskAction
import org.gradle.maven.MavenModule
import org.gradle.maven.MavenPomArtifact
import org.gradle.work.DisableCachingByDefault
import org.w3c.dom.Element
import java.io.File
import javax.xml.XMLConstants
import javax.xml.parsers.DocumentBuilderFactory

/** The asset the app's license screen reads, one per distribution (src/<distribution>/assets). */
internal const val LICENSE_ASSET = "third_party_licenses.json"

/**
 * `licenseReport` writes the licenses of every library on the release runtime classpath into the
 * distribution's assets; `licenseCheck` (CI) writes them to build/ and fails if the asset differs or a license
 * may not ship (LicensePolicy.kt). Run by hand after a dependency change, for both distributions.
 */
internal fun Project.licenseTasks(d: Distribution) {
    val asset = layout.projectDirectory.file("src/${d.id}/assets/$LICENSE_ASSET")
    tasks.register("licenseReport", LicenseReport::class.java) { t ->
        t.group = "verification"
        t.description = "Writes src/${d.id}/assets/$LICENSE_ASSET from the POMs of the release runtime classpath."
        t.distribution.set(d.id)
        t.output.set(asset)
    }
    tasks.register("licenseCheck", LicenseReport::class.java) { t ->
        t.group = "verification"
        t.description = "Fails on a license that may not ship in ${d.id}, or when $LICENSE_ASSET is out of date."
        t.distribution.set(d.id)
        t.output.set(layout.buildDirectory.file("licenses/$LICENSE_ASSET"))
        t.expected.set(asset)
    }
}

@DisableCachingByDefault(because = "reads POM files from the repositories")
internal abstract class LicenseReport : DefaultTask() {
    @get:Input abstract val distribution: Property<String>

    @get:OutputFile abstract val output: RegularFileProperty

    /** The checked-in report to compare with; unset for `licenseReport`, which writes it. */
    @get:Internal abstract val expected: RegularFileProperty

    init {
        notCompatibleWithConfigurationCache("resolves the POM files of the runtime classpath while it runs")
    }

    @TaskAction
    fun run() {
        val d = Distribution.entries.first { it.id == distribution.get() }
        val ids = project.configurations.getByName("releaseRuntimeClasspath").incoming.resolutionResult.allComponents
            .mapNotNull { it.id as? ModuleComponentIdentifier }
        val poms = Poms(project)
        val modules = ids.map { poms.module(it.group, it.module, it.version) }.sortedBy { "${it.group}:${it.artifact}" }
        // A POM that did not resolve (offline, a blocked repository) would silently drop names, addresses and
        // licenses, and the report would depend on the machine that wrote it.
        if (poms.unresolved.isNotEmpty()) {
            throw GradleException("Licenses (${d.id}): POM not resolved, run online:\n" + poms.unresolved.sorted().joinToString("\n"))
        }
        val json = licenseJson(modules)
        output.get().asFile.apply { parentFile.mkdirs() }.writeText(json)
        val problems = modules.flatMap { licenseProblems(it, d) }.toMutableList()
        val expectedFile = expected.orNull?.asFile
        if (expectedFile != null && expectedFile.takeIf(File::isFile)?.readText() != json) {
            problems += "${expectedFile.name} is out of date: ./gradlew :app:licenseReport -Pdistribution=${d.id}"
        }
        if (problems.isNotEmpty()) throw GradleException("Licenses (${d.id}):\n" + problems.joinToString("\n"))
        logger.lifecycle("[licenses] ${modules.size} libraries in ${d.id}, all on the list.")
    }
}

/** POM files by coordinates, with their parents: many libraries name their license only in a parent POM. */
private class Poms(private val project: Project) {
    private class Pom(val name: String?, val url: String?, val licenses: List<PomLicense>, val parent: Triple<String, String, String>?)

    private val cache = mutableMapOf<String, Pom?>()

    /** Coordinates whose POM, or a parent POM, could not be fetched. */
    val unresolved = mutableSetOf<String>()

    fun module(group: String, artifact: String, version: String): ShippedModule {
        val chain = generateSequence(pom(group, artifact, version)) { p -> p.parent?.let { (g, a, v) -> pom(g, a, v) } }
            .take(MAX_PARENTS)
            .toList()
        return ShippedModule(
            group = group,
            artifact = artifact,
            version = version,
            // Some POMs name themselves with an unresolved property, such as `${project.artifactId}`.
            name = chain.firstOrNull()?.name?.takeIf { it.isNotBlank() && "${'$'}{" !in it } ?: artifact,
            url = chain.firstNotNullOfOrNull { it.url?.takeIf { u -> u.startsWith("https://") } },
            licenses = chain.firstOrNull { it.licenses.isNotEmpty() }?.licenses.orEmpty(),
        )
    }

    private fun pom(group: String, artifact: String, version: String): Pom? = cache.getOrPut("$group:$artifact:$version") {
        val result = project.dependencies.createArtifactResolutionQuery()
            .forModule(group, artifact, version)
            .withArtifacts(MavenModule::class.java, MavenPomArtifact::class.java)
            .execute()
        val file = result.resolvedComponents.flatMap { it.getArtifacts(MavenPomArtifact::class.java) }
            .filterIsInstance<ResolvedArtifactResult>().firstOrNull()?.file
        if (file == null) unresolved += "$group:$artifact:$version"
        file?.let(::parse)
    }

    /** No DOCTYPE and no external entities: a POM is data, never a reason to fetch something. */
    private fun parse(file: File): Pom {
        val factory = DocumentBuilderFactory.newInstance().apply {
            setFeature("http://apache.org/xml/features/disallow-doctype-decl", true)
            setFeature(XMLConstants.FEATURE_SECURE_PROCESSING, true)
            isExpandEntityReferences = false
        }
        val root = factory.newDocumentBuilder().parse(file).documentElement
        fun Element.child(tag: String): Element? =
            (0 until childNodes.length).map { childNodes.item(it) }.filterIsInstance<Element>().firstOrNull { it.tagName == tag }
        fun Element.text(tag: String): String? = child(tag)?.textContent?.trim()?.takeIf { it.isNotEmpty() }
        val licenses = root.child("licenses")?.let { list ->
            (0 until list.childNodes.length).map { list.childNodes.item(it) }.filterIsInstance<Element>()
                .filter { it.tagName == "license" }
                .map { PomLicense(it.text("name") ?: it.text("url").orEmpty(), it.text("url")) }
        }.orEmpty()
        val parent = root.child("parent")?.let { p ->
            val g = p.text("groupId")
            val a = p.text("artifactId")
            val v = p.text("version")
            if (g != null && a != null && v != null) Triple(g, a, v) else null
        }
        return Pom(root.text("name"), root.text("url"), licenses, parent)
    }

    private companion object {
        const val MAX_PARENTS = 6
    }
}
