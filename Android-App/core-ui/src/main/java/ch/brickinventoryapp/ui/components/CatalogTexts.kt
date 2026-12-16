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
 * Part and figure names stay in English: the server supplies none in another language, and a word-for-word
 * translation („Fliese 1 x 2 mit Nut“) would miss the names under which a part is searched for on BrickLink.
 * They're tagged as English, so TalkBack pronounces them in English instead of spelling them out.
 */
@Composable
public fun catalogName(name: String): AnnotatedString =
    if (foreignToCatalog()) AnnotatedString(name, SpanStyle(localeList = LocaleList("en"))) else AnnotatedString(name)

/**
 * „Name auf Englisch“ under a catalog name in every UI but English: otherwise an English name among
 * German, French or Italian labels (and German colour words) reads like a missing translation.
 * TalkBack hears it via [catalogName].
 */
@Composable
public fun CatalogNameHint(modifier: Modifier = Modifier) {
    if (!foreignToCatalog()) return
    Text(
        stringResource(R.string.catalog_name_english),
        modifier,
        style = MaterialTheme.typography.labelSmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant
    )
}
