package ch.brickinventoryapp.uistate

/**
 * Part names from Rebrickable in German, word by word like the web app's partName(): measures („2 x 4“),
 * signs and unknown words stay. Only the display changes; search, filters and BrickLink keep the English
 * name, and every card shows the part number beside it. The vocabulary (PartWords) comes from
 * shared/part-words.json for both apps.
 */
public object GermanPartNames {
    private val word = Regex("""\p{L}+""")

    /** „Brick 2 x 4 with Hole“ → „Stein 2 x 4 mit Loch“. */
    public fun translate(en: String): String = word.replace(en) { PartWords.words[it.value.lowercase()] ?: it.value }
}
