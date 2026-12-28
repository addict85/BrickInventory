package ch.brickinventoryapp.collection.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.*
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.res.stringResource
import ch.brickinventoryapp.model.data.ScopeFilter
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.state.ui.FilterCount
import ch.brickinventoryapp.uiinventory.ui.AccountFilterSection
import ch.brickinventoryapp.uiinventory.ui.FilterChoice
import ch.brickinventoryapp.uiinventory.ui.FilterSection
import ch.brickinventoryapp.uiinventory.ui.FilterSheetFrame
import ch.brickinventoryapp.uiinventory.ui.LocationFilterSection

/**
 * Account, storage location and theme of the gallery. Every choice applies right away on the
 * server; the sheet stays open, so several can be set. Sorting
 * has its own menu next to the filter button.
 */
@Composable
internal fun GalleryFilter(uiState: GalleryState, events: GalleryEvents, onClose: () -> Unit) {
    val members = uiState.glance.householdMembers
    val account = uiState.accountChoice()
    val onAccount = events.account
    val locations = uiState.storage.locations
    val storage = uiState.storageChoice()
    val onStorage = events.storageLocation
    val themes = uiState.gallery.galleryThemes
    val theme = uiState.gallery.galleryTheme
    val onTheme = events.theme
    FilterSheetFrame(onClose = onClose, onReset = { uiState.resetFilters(events) }.takeIf { uiState.activeFilters() > 0 }) {
        AccountFilterSection(members, account, onAccount)
        LocationFilterSection(locations, storage, onStorage)
        if (themes.isNotEmpty()) {
            FilterSection(stringResource(R.string.catalog_filter_theme)) {
                FilterChoice(stringResource(R.string.catalog_all_themes), theme.isEmpty()) { if (theme.isNotEmpty()) onTheme("") }
                themes.forEach { t -> FilterChoice(t, theme == t) { onTheme(if (theme == t) "" else t) } }
            }
        }
    }
}

/** How many filters besides the search narrow the list. */
internal fun GalleryState.activeFilters(): Int =
    FilterCount.gallery(glance.householdMembers, accountChoice(), storageChoice(), gallery.galleryTheme)

/** Takes back account, storage location and theme; only what differs, since every change reloads the list. */
internal fun GalleryState.resetFilters(events: GalleryEvents) {
    if (accountChoice() != ScopeFilter.ALL) events.account(ScopeFilter.ALL)
    if (storageChoice().isNotBlank()) events.storageLocation("")
    if (gallery.galleryTheme.isNotBlank()) events.theme("")
}

/** The gallery's account scope and chosen storage location. */
internal fun GalleryState.accountChoice(): String =
    glance.scopeModes[ScopeFilter.View.GALLERY] ?: ScopeFilter.ALL

internal fun GalleryState.storageChoice(): String =
    storage.modes[ScopeFilter.View.GALLERY] ?: ""
