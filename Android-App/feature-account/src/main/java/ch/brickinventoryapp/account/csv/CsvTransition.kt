package ch.brickinventoryapp.account.csv

import ch.brickinventoryapp.model.domain.RunStatus
/**
 * What follows from a CSV status message? Separate from CsvImportCoordinator, which
 * acts: the decision needs neither service nor time and can thus be checked as a
 * table (CsvStatusReloadTest).
 */
internal enum class CsvFollowUp {
    /** An import has just begun — the background follow-up must start. */
    SERVICE_START,

    /** A running import has finished — reload data once. */
    RELOAD,

    /** The import has failed — show the banner briefly, then clean up. */
    ERROR_CLEAN_UP,

    /** Nothing to do: no transition, only a repetition of the state. */
    NOTHING
}

/**
 * Is an import running? `pending` counts: banner and service must show from acceptance on,
 * or the app seems frozen until the first line.
 */
internal fun importRunning(status: RunStatus?): Boolean = status?.running == true

/**
 * The actual rule: reloading happens on the transition from “running” to “finished”, not in
 * every “finished” state.
 */
internal fun csvFollowUp(wasBeforeActive: Boolean, status: RunStatus?): CsvFollowUp = when {
    // Running: start the service only on startup, not on every progress line.
    importRunning(status) -> if (wasBeforeActive) CsvFollowUp.NOTHING else CsvFollowUp.SERVICE_START

    // An error is reported as long as it is pending — here the cleanup is
    // intentionally idempotent and not bound to the transition.
    status == RunStatus.ERROR -> CsvFollowUp.ERROR_CLEAN_UP

    status == null -> CsvFollowUp.NOTHING

    // Finished — but only reload if something really ran before.
    wasBeforeActive -> CsvFollowUp.RELOAD

    else -> CsvFollowUp.NOTHING
}
