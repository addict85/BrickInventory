package ch.brickinventoryapp.state.session

import ch.brickinventoryapp.dataapi.device.AppearanceStore
import ch.brickinventoryapp.dataapi.session.SessionStore
import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.model.coroutines.ApplicationScope
import ch.brickinventoryapp.model.domain.CurrencyCode
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Currency and theme of the account in ONE place, the store. The [Session] derives
 * them from it and never mirrors anything back: two paths in both directions would let
 * an old value overwrite the new one.
 */
public interface AccountValues {
    public val currency: StateFlow<CurrencyCode>
    public val design: StateFlow<Design>
    public fun setCurrency(w: CurrencyCode)
    public fun setDesign(d: Design)
}

/**
 * From the store (DataStore). The first theme value comes from the synchronous
 * mirror, because the first frame is rendered before the first DataStore value arrives.
 */
@Singleton
public class StoreAccountValues @Inject constructor(
    private val store: SessionStore,
    appearance: AppearanceStore,
    @param:ApplicationScope private val scope: CoroutineScope,
) : AccountValues {
    override val currency: StateFlow<CurrencyCode> = store.currency.stateIn(scope, SharingStarted.Eagerly, CurrencyCode.DEFAULT)
    override val design: StateFlow<Design> =
        store.appTheme.stateIn(scope, SharingStarted.Eagerly, appearance.rememberedDesign())

    override fun setCurrency(w: CurrencyCode) { scope.launch { store.saveCurrency(w) } }
    override fun setDesign(d: Design) { scope.launch { store.saveAppTheme(d) } }
}
