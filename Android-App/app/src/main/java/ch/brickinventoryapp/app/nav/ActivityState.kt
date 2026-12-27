package ch.brickinventoryapp.app.nav

import ch.brickinventoryapp.account.csv.CsvImportViewModel
import ch.brickinventoryapp.auth.StepGuard
import ch.brickinventoryapp.model.address.AddressRules
import ch.brickinventoryapp.resources.LocalizedLanguage
import ch.brickinventoryapp.share.ui.ShareLinks
import ch.brickinventoryapp.state.ui.viewmodel.AppViewModel
import ch.brickinventoryapp.state.ui.viewmodel.AppearanceViewModel
import ch.brickinventoryapp.state.ui.viewmodel.TrustViewModel
import ch.brickinventoryapp.uishell.auth.AppLocks

/**
 * The ViewModels that live as long as the activity — only what lies above every
 * destination: the session (MainActivity reads from it itself), the CSV import,
 * the design and the certificate question, and the activity's services the destinations get as parameters.
 * Everything else hangs on its destination.
 */
@Suppress("LongParameterList") // One holder instead of a CompositionLocal per service; each field is read by the destinations.
class ActivityState(
    val app: AppViewModel,
    val csvImport: CsvImportViewModel,
    val appearance: AppearanceViewModel,
    val trust: TrustViewModel,
    /** Snackbar sentences outside the composition, in the app language. */
    val appLanguage: LocalizedLanguage,
    /**
     * The device lock before sensitive steps. It needs the activity (BiometricPrompt), so no ViewModel can
     * hold it; the destinations get it from here as a parameter.
     */
    val stepGuard: StepGuard,
    /** The app locks, switched in setup and settings. */
    val locks: AppLocks,
    /** Address rules (core-network's), for the screens that check an address or open a link. */
    val addressRules: AddressRules,
    /** Share links on their way to the code step, kept out of the saved back stack. */
    val shareLinks: ShareLinks,
)
