package ch.brickinventoryapp.uistate

/**
 * Colour names from Rebrickable in German, by the same rule as colorName() of the web app
 * (`public/i18n.js`): only the display is translated, word by word, so new colours stay readable.
 * The vocabulary (ColorWords) is generated from shared/color-words.json for both apps.
 */
public object GermanColorNames {
    /** „Dark Bluish Gray“ → „Dunkelbläulichgrau“, „Trans-Clear“ → „Trans-Klar“. */
    public fun translate(en: String): String {
        val out = wordsAndSeparator(en).map { t ->
            when {
                t.isNotEmpty() && t.isBlank() -> " "
                t == "-" -> "-"
                else -> ColorWords.words[t.lowercase()] ?: t
            }
        }
        val sb = StringBuilder()
        var append = false
        for (t in out) {
            if (t == " ") {
                if (!append) sb.append(' ')
                continue
            }
            if (t == "-") {
                sb.append('-')
                append = false
                continue
            }
            sb.append(if (append) t.replaceFirstChar { it.lowercaseChar() } else t)
            append = t in ColorWords.prefixes
        }
        return sb.toString().replace(Regex("""\s{2,}"""), " ").trim()
    }

    /** Like `split(/(\s+|-)/)` in JavaScript: words AND separators, in their order. */
    private fun wordsAndSeparator(s: String): List<String> {
        val from = mutableListOf<String>()
        var rest = 0
        for (m in Regex("""\s+|-""").findAll(s)) {
            from += s.substring(rest, m.range.first)
            from += m.value
            rest = m.range.last + 1
        }
        from += s.substring(rest)
        return from
    }
}
