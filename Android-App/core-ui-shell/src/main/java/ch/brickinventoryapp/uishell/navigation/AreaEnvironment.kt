package ch.brickinventoryapp.uishell.navigation

import androidx.compose.material3.SnackbarHostState
import androidx.compose.runtime.Composable
import androidx.navigation.NavHostController
import ch.brickinventoryapp.model.address.AddressRules
import ch.brickinventoryapp.state.session.AppUiState
import ch.brickinventoryapp.state.ui.ScopeUiState
import ch.brickinventoryapp.state.ui.StorageUiState
import ch.brickinventoryapp.uistate.OutboxNotice
import ch.brickinventoryapp.uistate.ScrollMemory
import coil3.ImageLoader
import kotlinx.coroutines.flow.StateFlow

/**
 * What every area needs from the app to show its destinations. An area delivers
 * `NavGraphBuilder.xyzGraph(navigation)`; its navigation interface extends this one
 * and names in addition what it needs from other areas. The app only assembles.
 */
public interface AreaEnvironment {
    public val navController: NavHostController
    public val images: ImageLoader
    public val snackbar: SnackbarHostState

    // Only what the destinations read, instead of the AppViewModel: an area shall not get at
    // everything the activity holds via the environment. Reading happens only when showing.
    public val session: StateFlow<AppUiState>
    public val viewport: StateFlow<ScopeUiState>
    public val storage: StateFlow<StorageUiState>
    public val scrollMemory: ScrollMemory

    /** Which server addresses setup accepts and which links leave the app; screens get it as a parameter. */
    public val addressRules: AddressRules
    public fun loadSettings()
    public fun logout()

    /**
     * A destination of the bottom bar: title on top, bar at the bottom, snackbar in between. [content] gets the
     * outbox for its lists' offline hints.
     */
    @Composable
    public fun Tab(title: String, content: @Composable (OutboxNotice) -> Unit)
}
