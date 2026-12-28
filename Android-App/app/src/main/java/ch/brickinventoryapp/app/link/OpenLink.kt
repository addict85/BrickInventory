package ch.brickinventoryapp.app.link

import androidx.navigation.NavController
import ch.brickinventoryapp.app.toTab
import ch.brickinventoryapp.collection.ui.CollectionTarget
import ch.brickinventoryapp.collection.ui.openAddSet
import ch.brickinventoryapp.finances.ui.FinanceTarget
import ch.brickinventoryapp.share.ui.PendingShareLink
import ch.brickinventoryapp.share.ui.ShareLinks
import ch.brickinventoryapp.share.ui.ShareTarget
import ch.brickinventoryapp.state.ui.AppLink
import ch.brickinventoryapp.uistate.ScannerOrigin

/**
 * The one place where a target from outside becomes navigation. Each target sits on the gallery, so back
 * leads into the app rather than out of it; a new [AppLink] fails to compile here until it has a destination.
 */
internal fun NavController.navigateTo(link: AppLink, shareLinks: ShareLinks) {
    when (link) {
        is AppLink.SetDetail -> onGallery(CollectionTarget.SetDetail(link.setNumber))
        // The gallery's own scan button: an owned set opens, any other is offered for adding.
        AppLink.Scan -> onGallery(CollectionTarget.BarcodeScanner(ScannerOrigin.GALLERY_SEARCH))
        AppLink.AddSet -> openAddSet()
        AppLink.Wanted -> toTab(CollectionTarget.Wanted)
        AppLink.Finance -> toTab(FinanceTarget.Finance)
        // A guest share needs no sign-in: it opens on top of whatever the app shows, setup included.
        is AppLink.Share -> {
            val id = shareLinks.put(PendingShareLink(link.host, link.token, link.fp, link.handoff))
            navigate(ShareTarget.Redeem(id)) { launchSingleTop = true }
        }
    }
}

private fun NavController.onGallery(target: Any) = navigate(target) {
    popUpTo<CollectionTarget.Gallery>()
    launchSingleTop = true
}
