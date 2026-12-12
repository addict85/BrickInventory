package ch.brickinventoryapp.app.link

import androidx.navigation.NavController
import ch.brickinventoryapp.app.toTab
import ch.brickinventoryapp.collection.ui.CollectionTarget
import ch.brickinventoryapp.collection.ui.openAddSet
import ch.brickinventoryapp.state.ui.AppLink
import ch.brickinventoryapp.uistate.ScannerOrigin

/**
 * The one place where a target from outside becomes navigation. Each target sits on the gallery, so back
 * leads into the app rather than out of it; a new [AppLink] fails to compile here until it has a destination.
 */
internal fun NavController.navigateTo(link: AppLink) {
    when (link) {
        is AppLink.SetDetail -> onGallery(CollectionTarget.SetDetail(link.setNumber))
        // The gallery's own scan button: an owned set opens, any other is offered for adding.
        AppLink.Scan -> onGallery(CollectionTarget.BarcodeScanner(ScannerOrigin.GALLERY_SEARCH))
        AppLink.AddSet -> openAddSet()
        AppLink.Wanted -> toTab(CollectionTarget.Wanted)
    }
}

private fun NavController.onGallery(target: Any) = navigate(target) {
    popUpTo<CollectionTarget.Gallery>()
    launchSingleTop = true
}
