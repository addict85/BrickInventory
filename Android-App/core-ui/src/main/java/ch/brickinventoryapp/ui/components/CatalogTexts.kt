package ch.brickinventoryapp.ui.components

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.intl.LocaleList
import ch.brickinventoryapp.model.words.GermanPartNames
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.uistate.GermanCategoryNames
import ch.brickinventoryapp.uistate.GermanColorNames

/** Is the UI in German? Only German has its own colour and category words. */
@Composable
private fun german(): Boolean = LocalConfiguration.current.locales[0].language == "de"

/** Is the UI in another language than English? Rebrickable's catalog names never are. */
@Composable
private fun foreignToCatalog(): Boolean = LocalConfiguration.current.locales[0].language != "en"

/**
 * Color names in the app's language, as in the web app (colorName): „Trans-Klar“
 * instead of „Trans-Clear“. As a function, so lists outside the composition too
 * (filter entries in remember) get translated.
 */
@Composable
public fun colorTranslator(): (String) -> String =
    if (german()) GermanColorNames::translate else { name -> name }

/** Part categories in the app's language, like the colors next to them („Steine“ instead of „Bricks“). */
@Composable
public fun categoryTranslator(): (String) -> String =
    if (german()) GermanCategoryNames::translate else { name -> name }

/**
 * Figure names, and part names outside German, stay in English: the server supplies none in another
 * language. They're tagged as English, so TalkBack pronounces them in English instead of spelling them out.
 */
@Composable
public fun catalogName(name: String): AnnotatedString =
    if (foreignToCatalog()) AnnotatedString(name, SpanStyle(localeList = LocaleList("en"))) else AnnotatedString(name)

/**
 * A part name in German word by word ([GermanPartNames], „Stein 2 x 4 mit Loch“), elsewhere like [catalogName].
 * The card shows the part number beside it, which is what BrickLink is searched by; the detail adds the
 * English name ([CatalogNameHint]).
 */
@Composable
public fun partName(name: String): AnnotatedString =
    if (german()) AnnotatedString(GermanPartNames.translate(name)) else catalogName(name)

/** [partName] as a plain function, for tiles that take a String (manual parts). */
@Composable
public fun partNameTranslator(): (String) -> String =
    if (german()) GermanPartNames::translate else { name -> name }

/**
 * „Name auf Englisch“ under a catalog name in every UI but English: otherwise an English name among
 * German, French or Italian labels (and German colour words) reads like a missing translation.
 * TalkBack hears it via [catalogName]. Above a [part] whose name reads translated, the English one itself stands here.
 */
@Composable
public fun CatalogNameHint(modifier: Modifier = Modifier, part: String? = null) {
    if (!foreignToCatalog()) return
    val original = part?.takeIf { partNameTranslator()(it) != it }
    Text(
        original?.let { stringResource(R.string.catalog_name_original, it) } ?: stringResource(R.string.catalog_name_english),
        modifier,
        style = MaterialTheme.typography.labelSmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant
    )
}
