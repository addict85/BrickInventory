package ch.brickinventoryapp.datasync.services

/**
 * Unique WorkManager names this module enqueued before the code turned English. WorkManager keeps them in its
 * database: a renamed job would run beside the old one instead of replacing it, so they stay German here.
 */
internal object LegacyNames {
    const val PRICE_ALERT_WORK = "preisalarm-abruf"
    const val PART_LIST_CLEANUP_WORK = "teileliste-aufraeumen"
}
