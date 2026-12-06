package ch.brickinventoryapp.network.data.api

import ch.brickinventoryapp.model.domain.ErrorCode
import org.json.JSONException
import org.json.JSONObject
/**
 * The server's error body `{success:false, error, code}`: `error` is a sentence to show, `code` the case
 * (`src/infra/errorTexts.ts`) to branch on, since wording and language change and the code does not.
 */
public data class ErrorBody(val text: String?, val code: String?) {
    /** The code as an enum value; one the app doesn't know is null. */
    public val errorCode: ErrorCode? get() = ErrorCode.from(code)

    public companion object {
        /** No JSON, an empty body or missing fields each give null. */
        public fun read(raw: String?): ErrorBody {
            if (raw.isNullOrBlank()) return ErrorBody(null, null)
            val obj = try { JSONObject(raw) } catch (_: JSONException) { return ErrorBody(null, null) }
            fun field(name: String) = obj.optString(name).takeIf { obj.has(name) && !obj.isNull(name) && it.isNotBlank() }
            return ErrorBody(field("error"), field("code"))
        }
    }
}
