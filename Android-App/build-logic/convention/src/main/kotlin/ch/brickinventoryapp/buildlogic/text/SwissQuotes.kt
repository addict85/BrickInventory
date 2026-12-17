package ch.brickinventoryapp.buildlogic.text

import org.gradle.api.DefaultTask
import org.gradle.api.GradleException
import org.gradle.api.file.ConfigurableFileCollection
import org.gradle.api.tasks.InputFiles
import org.gradle.api.tasks.PathSensitive
import org.gradle.api.tasks.PathSensitivity
import org.gradle.api.tasks.TaskAction

/**
 * German texts use Swiss quotes «» and ‹›, as the web app does; „ “ ‚ ‘ are the German-German style.
 * Lint has no rule for it, so this check guards values-de.
 */
object SwissQuotes {
    private val foreign = Regex("[„“‚‘]")

    /** "line: text" for every line of [text] that holds a German-German quote. */
    fun findings(text: String): List<String> = text.lineSequence()
        .mapIndexedNotNull { i, line -> if (foreign.containsMatchIn(line)) "${i + 1}: ${line.trim()}" else null }
        .toList()
}

/** Fails when a German resource file holds „ “ ‚ ‘ instead of « » ‹ › ([SwissQuotes]). */
abstract class SwissQuotesCheck : DefaultTask() {
    @get:InputFiles @get:PathSensitive(PathSensitivity.RELATIVE) abstract val resources: ConfigurableFileCollection

    @TaskAction
    fun check() {
        val wrong = resources.files.sortedBy { it.path }.flatMap { file ->
            SwissQuotes.findings(file.readText()).map { "${file.parentFile.name}/${file.name}:$it" }
        }
        if (wrong.isNotEmpty()) throw GradleException("German texts use «» and ‹›, not „“ or ‚‘:\n  " + wrong.joinToString("\n  "))
    }
}
