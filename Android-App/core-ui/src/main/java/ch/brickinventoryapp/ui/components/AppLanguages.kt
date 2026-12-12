package ch.brickinventoryapp.ui.components

import androidx.compose.runtime.Composable
import androidx.compose.ui.res.stringResource
import ch.brickinventoryapp.resources.R

/**
 * The app languages as (code, name) for setup and settings, in one place so both offer the same
 * list as res/xml/locales_config. Each language carries its own name, so whoever picked the wrong
 * one still recognises theirs.
 */
@Composable
public fun appLanguageOptions(): List<Pair<String, String>> = listOf(
    "system" to stringResource(R.string.settings_language_system),
    "en" to stringResource(R.string.settings_language_en),
    "de" to stringResource(R.string.settings_language_de),
    "fr" to stringResource(R.string.settings_language_fr),
    "it" to stringResource(R.string.settings_language_it),
)
