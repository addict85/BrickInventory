package ch.brickinventoryapp.state.ui

import ch.brickinventoryapp.model.data.ScopeFilter
import ch.brickinventoryapp.model.data.SparePartChoice
import ch.brickinventoryapp.model.domain.CategoryChoice
import ch.brickinventoryapp.model.domain.ColorPicker
import ch.brickinventoryapp.model.domain.MemberView
import ch.brickinventoryapp.model.domain.accountOptions

/**
 * How many filters currently apply — the number on the „Filter“ button. Only what really narrows the list is counted;
 * sorting has its own menu with its own item (SortMenu). A remembered account that no longer belongs to the household
 * falls back to all accounts (Scope.loadMembers); while no accounts are known yet (offline), a chosen one filters
 * all the same and counts. A location that no longer holds anything still narrows the list, down
 * to nothing, so it counts: otherwise the list is empty with no filter in sight and no way to remove it.
 */
public object FilterCount {

    public fun account(members: List<MemberView>, value: String): Int {
        val possible = accountOptions(members, labelAll = "", labelOwn = "").map { it.first }
        return if (value != ScopeFilter.ALL && (members.isEmpty() || value in possible)) 1 else 0
    }

    public fun storage(value: String): Int = if (value.isNotBlank()) 1 else 0

    public fun gallery(
        members: List<MemberView>,
        account: String,
        storage: String,
        theme: String
    ): Int =
        account(members, account) + storage(storage) + (if (theme.isNotBlank()) 1 else 0)

    public fun parts(
        members: List<MemberView>,
        account: String,
        storage: String,
        spare: SparePartChoice,
        color: ColorPicker,
        category: CategoryChoice
    ): Int =
        account(members, account) + storage(storage) + (if (spare != SparePartChoice.ALL) 1 else 0) +
            listOf(color.value, category.value).count { it != null }
}
