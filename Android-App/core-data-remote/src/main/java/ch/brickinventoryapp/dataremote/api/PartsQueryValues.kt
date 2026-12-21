package ch.brickinventoryapp.dataremote.api

import ch.brickinventoryapp.model.data.SparePartChoice

// The query values of the parts list, as the web app's select fields send them; beside the
// generated PartsApi.kt, which holds only what the contract and app-api.json give.

/** The value of `spare`; null means all. */
public fun SparePartChoice.asQuery(): String? = when (this) {
    SparePartChoice.ALL -> null
    SparePartChoice.WITHOUT -> "0"
    SparePartChoice.ONLY -> "1"
}

/** `with_sets=1` or no parameter. */
public fun withSetsAsQuery(withSets: Boolean): String? = if (withSets) "1" else null
