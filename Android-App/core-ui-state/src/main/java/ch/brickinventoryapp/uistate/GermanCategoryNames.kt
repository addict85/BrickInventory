package ch.brickinventoryapp.uistate

/**
 * Part categories from Rebrickable in German, word by word like [GermanColorNames]: next to
 * „Farbe Rot“ there would otherwise stand „Kategorie Bricks“. Unknown words stay
 * English; the data itself stays English (filters and server work with it). The vocabulary
 * (CategoryWords) is generated from shared/category-words.json for both apps.
 */
public object GermanCategoryNames {
    /** „Bricks Sloped“ → „Steine schräg“, „Minifig Upper Body“ → „Minifigur Oberkörper“. */
    public fun translate(en: String): String {
        val parts = Regex("""(\s+|,|-)""").split(en.trim()).filter { it.isNotBlank() }
        val separator = Regex("""\s*(,|-)\s*|\s+""").findAll(en.trim()).map { it.value.trim() }.toList()
        val sb = StringBuilder()
        parts.forEachIndexed { i, word ->
            val de = CategoryWords.words[word.lowercase()] ?: word
            if (i > 0) {
                val t = separator.getOrNull(i - 1).orEmpty()
                val before = CategoryWords.words[parts[i - 1].lowercase()]
                if (before !in CategoryWords.prefixes) sb.append(if (t.isEmpty()) " " else if (t == ",") ", " else " $t ")
            }
            sb.append(de)
        }
        return sb.toString()
    }
}
