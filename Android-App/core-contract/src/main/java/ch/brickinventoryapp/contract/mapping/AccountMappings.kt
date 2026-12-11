package ch.brickinventoryapp.contract.mapping

import ch.brickinventoryapp.contract.CsvImportResult
import ch.brickinventoryapp.contract.CsvImportStatus
import ch.brickinventoryapp.contract.HouseholdStatusResponse
import ch.brickinventoryapp.contract.LogRow
import ch.brickinventoryapp.contract.LoginResponse
import ch.brickinventoryapp.contract.Profile
import ch.brickinventoryapp.contract.SeparatedAccount
import ch.brickinventoryapp.contract.newCreated
import ch.brickinventoryapp.contract.parentAccounts
import ch.brickinventoryapp.model.domain.CsvFailedRowView
import ch.brickinventoryapp.model.domain.CsvImportStatusView
import ch.brickinventoryapp.model.domain.CsvResultView
import ch.brickinventoryapp.model.domain.HouseholdStatusView
import ch.brickinventoryapp.model.domain.LogRowView
import ch.brickinventoryapp.model.domain.ProfileView
import ch.brickinventoryapp.model.domain.SeparateAccountView
import ch.brickinventoryapp.model.domain.TOKEN_SCOPE_FULL
import ch.brickinventoryapp.model.util.parseInstant

/** Admin rights only take effect with a full token: with "app" the server answers admin addresses with 403. */
public val LoginResponse.admin: Boolean get() = user?.isAdmin == true && tokenInfo?.scope == TOKEN_SCOPE_FULL

public fun Profile.asView(): ProfileView =
    ProfileView(id, username, email, firstName, lastName, emailConfirmed = emailVerified, emailNew = newEmail?.ifBlank { null })

public fun SeparatedAccount.asView(): SeparateAccountView = SeparateAccountView(id, username, via)

public fun HouseholdStatusResponse.asView(): HouseholdStatusView = HouseholdStatusView(
    isMain = isMain,
    isSub = isSub,
    currency = currency,
    parentAccounts = parentAccounts.map { it.asView() },
    subAccounts = subAccounts.map { it.asView() },
    openInvites = openInvites,
    formerLinks = formerLinks.map { it.asView() },
)

public fun LogRow.asView(): LogRowView = LogRowView(id, level, message, parseInstant(loggedAt))

public fun CsvImportResult.asView(): CsvResultView = CsvResultView(
    total,
    newCreated,
    updated,
    errors,
    failed = results.filter { !it.success }
        .map { CsvFailedRowView(it.row, it.setNumber, it.error ?: it.code) }
)

public fun CsvImportStatus.asView(): CsvImportStatusView = CsvImportStatusView(
    status = status,
    total = total,
    done = done,
    current = current,
    ok = ok,
    warn = warn,
    err = err,
)
