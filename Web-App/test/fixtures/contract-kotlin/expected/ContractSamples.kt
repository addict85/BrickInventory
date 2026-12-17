// Generated from Web-App/docs/openapi-v2.json by Web-App/scripts/generate/contract-kotlin-dtos.js.
// Do not edit by hand: npm run contract (in the Web-App folder).
@file:Suppress("FunctionNaming", "LongParameterList")

package ch.brickinventoryapp.contract.testing

import ch.brickinventoryapp.contract.ProbeResponse
import ch.brickinventoryapp.contract.ProbeStatus

fun testProbeResponse(
    id: Int = 0,
    name: String = "",
    price: Double? = null,
    tags: List<String> = emptyList(),
    status: ProbeStatus? = null,
    oldTotal: String? = null,
): ProbeResponse = ProbeResponse(
    id = id,
    name = name,
    price = price,
    tags = tags,
    status = status,
    oldTotal = oldTotal,
)
