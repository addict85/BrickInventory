package ch.brickinventoryapp.dataremote.testing

import ch.brickinventoryapp.dataremote.api.AccountApi
import ch.brickinventoryapp.dataremote.api.CatalogApi
import ch.brickinventoryapp.dataremote.api.FinancesApi
import ch.brickinventoryapp.dataremote.api.HouseholdApi
import ch.brickinventoryapp.dataremote.api.ManagementApi
import ch.brickinventoryapp.dataremote.api.MinifigsApi
import ch.brickinventoryapp.dataremote.api.OwnSharesApi
import ch.brickinventoryapp.dataremote.api.PartsApi
import ch.brickinventoryapp.dataremote.api.SetsApi
import ch.brickinventoryapp.dataremote.api.VouchersApi
import ch.brickinventoryapp.dataremote.client.CurrentSession
import ch.brickinventoryapp.dataremote.client.OutboxItemApi
import ch.brickinventoryapp.model.trust.SessionBound

/**
 * All scopes together, for tests only: a test server builds every
 * repository with it. The app injects an interface per scope (NetworkModule), so
 * no repository sees more than its own scope.
 */
interface BrickApiService :
    AccountApi,
    ManagementApi,
    CatalogApi,
    SetsApi,
    PartsApi,
    MinifigsApi,
    HouseholdApi,
    FinancesApi,
    VouchersApi,
    OwnSharesApi,
    OutboxItemApi

/** The one session of a test without sign-in; the guard that checks it runs in RequestSigningTest and SessionBoundTest. */
val testSession: CurrentSession = CurrentSession { SessionBound(0) }
