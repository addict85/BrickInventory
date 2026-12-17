package ch.brickinventoryapp.state.ui.viewmodel

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import ch.brickinventoryapp.dataapi.device.AppearanceStore
import ch.brickinventoryapp.dataapi.language.AppLanguage
import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.model.util.catchUnlessCancelled
import ch.brickinventoryapp.state.session.Session
import ch.brickinventoryapp.state.ui.WidgetKick
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import javax.inject.Inject

/**
 * How the app looks on this device: theme, brightness, system colors,
 * privacy screen, widget values and language. On the activity, because MainActivity builds
 * the theme from it and settings change the same instance.
 */
@HiltViewModel
public class AppearanceViewModel @Inject constructor(
    private val prefs: AppearanceStore,
    session: Session,
    private val appLanguage: AppLanguage,
    private val widget: WidgetKick,
) : ViewModel(), AppearanceActions {

    /**
     * Only the theme, so MainActivity doesn't recompose on every state change.
     * The first value comes from the store's synchronous mirror (AccountValues), before the first frame.
     */
    public val appTheme: StateFlow<Design> =
        session.state.map { it.appTheme }.stateIn(viewModelScope, SharingStarted.Eagerly, session.state.value.appTheme)

    private val _brightness = MutableStateFlow(prefs.brightness())
    public val brightness: StateFlow<String> = _brightness.asStateFlow()
    override fun setBrightness(choice: String) {
        prefs.applyBrightness(choice)
        _brightness.value = choice
    }

    private val _systemColors = MutableStateFlow(prefs.systemColors())
    public val systemColors: StateFlow<Boolean> = _systemColors.asStateFlow()
    override fun setSystemColors(on: Boolean) {
        prefs.applySystemColors(on)
        _systemColors.value = on
    }

    /** FLAG_SECURE for the whole app, via the privacy-screen counter. */
    private val _hidePreview = MutableStateFlow(prefs.hidePreview())
    public val hidePreview: StateFlow<Boolean> = _hidePreview.asStateFlow()
    override fun setPreviewHidden(on: Boolean) {
        prefs.applyPreviewHidden(on)
        _hidePreview.value = on
    }

    /** Monetary values in the home-screen widget; it sits exposed without unlocking. */
    private val _widgetValues = MutableStateFlow(prefs.showWidgetValues())
    public val widgetValues: StateFlow<Boolean> = _widgetValues.asStateFlow()
    override fun setWidgetValues(on: Boolean) {
        prefs.showSetWidgetValues(on)
        _widgetValues.value = on
        viewModelScope.launch { catchUnlessCancelled { widget.refresh() } }
    }

    override fun setLanguage(languageCode: String) {
        viewModelScope.launch {
            prefs.saveLanguage(languageCode)
            appLanguage.applyLanguage(languageCode)
        }
    }
}
