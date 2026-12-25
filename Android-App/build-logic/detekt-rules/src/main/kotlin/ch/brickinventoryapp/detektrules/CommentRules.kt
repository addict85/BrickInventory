package ch.brickinventoryapp.detektrules

import io.gitlab.arturbosch.detekt.api.CodeSmell
import io.gitlab.arturbosch.detekt.api.Config
import io.gitlab.arturbosch.detekt.api.Debt
import io.gitlab.arturbosch.detekt.api.Entity
import io.gitlab.arturbosch.detekt.api.Issue
import io.gitlab.arturbosch.detekt.api.Rule
import io.gitlab.arturbosch.detekt.api.Severity
import io.gitlab.arturbosch.detekt.api.config
import org.jetbrains.kotlin.com.intellij.psi.PsiComment
import org.jetbrains.kotlin.com.intellij.psi.PsiElement
import org.jetbrains.kotlin.com.intellij.psi.PsiWhiteSpace
import org.jetbrains.kotlin.lexer.KtTokens
import org.jetbrains.kotlin.psi.KtFile
import org.jetbrains.kotlin.psi.psiUtil.collectDescendantsOfType

internal fun commentRules(config: Config): List<Rule> = listOf(LongComment(config))

/**
 * A comment says why the code is so, in two to five lines (CLAUDE.md); the history of a place belongs in the
 * commit message, where `git log -p` finds it. Lines holding only an opening or closing delimiter do not count
 * (Kotlin nests block comments, so they cannot be quoted here), and a run of `//` lines is one comment.
 */
public class LongComment(config: Config = Config.empty) : Rule(config) {
    override val issue: Issue = Issue(javaClass.simpleName, Severity.Maintainability,
        "A comment of more than a few lines: keep the why, move the story to the commit message.", Debt.FIVE_MINS)

    private val maxLines: Int by config(5)

    override fun visitKtFile(file: KtFile) {
        super.visitKtFile(file)
        for (comment in file.collectDescendantsOfType<PsiComment>()) {
            if (comment.tokenType == KtTokens.EOL_COMMENT && previousLineComment(comment) != null) continue
            val lines = if (comment.tokenType == KtTokens.EOL_COMMENT) lineRun(comment).size else textLines(comment.text)
            if (lines > maxLines) {
                report(CodeSmell(issue, Entity.from(comment),
                    "a comment of $lines lines (allowed: $maxLines): keep the why, the history goes into the commit message."))
            }
        }
    }

    private fun textLines(text: String): Int = text.lines().count { it.trim() !in DELIMITERS }

    /** The `//` comment on the line right above, if nothing but one line break lies between. */
    private fun previousLineComment(comment: PsiElement): PsiComment? {
        val space = comment.prevSibling as? PsiWhiteSpace ?: return null
        if (space.text.count { it == '\n' } != 1) return null
        return (space.prevSibling as? PsiComment)?.takeIf { it.tokenType == KtTokens.EOL_COMMENT }
    }

    private fun lineRun(first: PsiComment): List<PsiComment> {
        val run = mutableListOf(first)
        while (true) {
            val space = run.last().nextSibling as? PsiWhiteSpace ?: break
            if (space.text.count { it == '\n' } != 1) break
            val next = (space.nextSibling as? PsiComment)?.takeIf { it.tokenType == KtTokens.EOL_COMMENT } ?: break
            run += next
        }
        return run
    }

    private companion object {
        val DELIMITERS = setOf("/**", "/*", "*/")
    }
}
