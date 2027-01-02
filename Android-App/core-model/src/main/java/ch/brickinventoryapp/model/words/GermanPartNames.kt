package ch.brickinventoryapp.model.words

/**
 * Part names from Rebrickable in German, word by word like the web app's partName(): measures („2 x 4“),
 * signs and unknown words stay. The data keeps the English name, so a search also asks for the words translated
 * back ([searchedInEnglish]). The vocabulary (PartWords) comes from shared/part-words.json for both apps.
 */
public object GermanPartNames {
    private val word = Regex("""\p{L}+""")

    /** Every word, and before it the pairs of the list („open stud“): one German word stands for both. */
    private val wordOrPair = Regex(
        (PartWords.words.keys.filter { ' ' in it }.map { "$it(?!\\p{L})" } + word.pattern).joinToString("|"),
        RegexOption.IGNORE_CASE
    )

    /** Where two English words share a German one (tyre, tire), the first of the list, as on the web. */
    private val back: Map<String, String> = buildMap {
        PartWords.words.forEach { (en, de) -> putIfAbsent(de.lowercase(), en) }
    }

    /** „Brick 2 x 4 with Hole“ → „Stein 2 x 4 mit Loch“. */
    public fun translate(en: String): String = wordOrPair.replace(en) { PartWords.words[it.value.lowercase()] ?: it.value }

    /** „Stein 2 x 4“ → „brick 2 x 4“; null if no word of [search] is a translated one. */
    public fun searchedInEnglish(search: String): String? =
        word.replace(search) { back[it.value.lowercase()] ?: it.value }.takeIf { it != search }
}
