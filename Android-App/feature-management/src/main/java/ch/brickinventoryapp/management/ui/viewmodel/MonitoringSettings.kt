package ch.brickinventoryapp.management.ui.viewmodel

import ch.brickinventoryapp.model.appearance.Design
import ch.brickinventoryapp.model.domain.Condition
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.resources.R
import ch.brickinventoryapp.uistate.Load
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/** Cache numbers, cache duration and API limits of the admin page. */
internal class MonitoringSettings(private val page: MonitoringPage) {
    private val admin = page.admin
    private val state = page.state

    fun saveCacheDuration(hours: Int) = page.saved { setCacheDuration(hours) }
    fun cacheClear(everything: Boolean) =
        page.saved(R.string.monitoring_cache_cleared, failure = R.string.monitoring_cache_clear_failed) { emptyCache(everything) }
    fun saveLimits(rebrickable: Int, bricklink: Int, brickset: Int) =
        page.saved(R.string.monitoring_limits_saved) { setLimits(rebrickable, bricklink, brickset) }

    /**
     * Cache numbers, API limits, cache duration and default state in one go — one after another,
     * because it would not be visibly faster in parallel, while the order of the state changes
     * would become unpredictable.
     */
    suspend fun load() {
        state.update { it.copy(settingsFetch = Load.Data(Unit)) }
        page.setting(admin.getCacheStats()) { s, d -> s.copy(cacheStats = d) }
        page.setting(admin.getApiLimits()) { s, d -> s.copy(apiLimits = d) }
        page.setting(admin.getCacheTtl()) { s, d -> s.copy(cacheTtl = d) }
        page.setting(page.account.getDefaultCondition()) { s, d -> s.copy(defaultState = d) }
    }

    suspend fun setCacheDuration(hours: Int): Outcome<Unit> {
        val r = admin.setCacheTtl(hours)
        if (r is Outcome.Success) state.update { it.copy(cacheTtl = hours.toString()) }
        return r
    }

    /** Clear and fetch the numbers again right away: otherwise the old ones would stay up and nothing would show it worked. */
    suspend fun emptyCache(everything: Boolean): Outcome<Unit> {
        val r = admin.clearCache(everything)
        if (r is Outcome.Success) load()
        return r
    }

    suspend fun setLimits(rebrickable: Int, bricklink: Int, brickset: Int): Outcome<Unit> {
        val r = admin.setApiLimits(rebrickable, bricklink, brickset)
        if (r is Outcome.Success) page.setting(admin.getApiLimits()) { s, d -> s.copy(apiLimits = d) }
        return r
    }
}

/** The defaults the admin sets for everyone: theme and condition; a change makes the app reload its settings. */
internal class MonitoringDefaults(private val page: MonitoringPage) {
    private val state = page.state
    private val _settingsNew = MutableStateFlow(false)

    /** Theme or default state changed: the app reloads its settings and acknowledges. */
    val settingsNew = _settingsNew.asStateFlow()

    fun settingsLoaded() {
        _settingsNew.value = false
    }

    fun defaultStateChoose(condition: Condition) = page.saved(onSuccess = { _settingsNew.value = true }) { setDefaultState(condition) }
    fun designChoose(theme: Design) = page.saved(onSuccess = { _settingsNew.value = true }) { setDesign(theme) }

    /** The default from /settings/theme. An older server does not know `default` yet; there, the effective theme was the default. */
    suspend fun loadDesignDefault() {
        page.setting(page.account.getAppTheme()) { s, d -> s.copy(defaultDesign = d.default ?: d.effective) }
    }

    /** The caller reloads its settings afterwards, so that the display switches at once and survives a cold start. */
    suspend fun setDesign(theme: Design): Outcome<Unit> {
        val r = page.admin.setAppTheme(theme)
        if (r is Outcome.Success) state.update { it.copy(defaultDesign = theme) }
        return r
    }

    /** Anticipated in the display and rolled back on a failure: the UI must not claim what was never saved. */
    suspend fun setDefaultState(condition: Condition): Outcome<Unit> {
        val before = state.value.defaultState
        state.update { it.copy(defaultState = condition) }
        val r = page.admin.setDefaultCondition(condition)
        if (r is Outcome.Failure) state.update { it.copy(defaultState = before) }
        return r
    }
}
