package ch.brickinventoryapp.state.ui

import java.net.URI
import java.net.URISyntaxException

/** Set numbers like „75192-1“ or „col23-1“; anything else is not a target. */
private val SET_NUMBER = Regex("^[0-9A-Za-z-]{1,20}$")

/** The set number, if it fits the format, otherwise null. */
internal fun setNumberFromMessage(raw: String?): String? = raw?.takeIf { SET_NUMBER.matches(it) }

/** The scheme of app links; documented with every accepted form in docs/APP-LINKS.md. */
public const val APP_LINK_SCHEME: String = "brickinventory"

/**
 * Where a start from outside the app leads: a notification, a link from the web app, a launcher shortcut.
 * Only names a place, never an action: any app may send a link, so none may change data.
 */
public sealed interface AppLink {
    /** Held until a sign-in exists; a later target (read-only share) may open without one. */
    public val needsSignIn: Boolean get() = true

    public data class SetDetail(val setNumber: String) : AppLink

    public data object Scan : AppLink

    public data object AddSet : AppLink

    public data object Wanted : AppLink

    public data object Finance : AppLink

    /**
     * A read-only share: [host] (`name-or-ip[:port]`, always https), the share [token] and, for a server with
     * its own CA, the root's fingerprint [fp]. It opens without an account or server: the guest has neither.
     * [handoff]: [token] is the guest page's sealed stand-in, which the server exchanges once for the token.
     */
    public data class Share(val host: String, val token: String, val fp: String?, val handoff: Boolean = false) : AppLink {
        override val needsSignIn: Boolean get() = false

        /** The token opens the share together with the mailed code: it stays out of logs. */
        override fun toString(): String = "Share(host=$host, fp=$fp, handoff=$handoff)"
    }

    public companion object {
        /** A set detail only for a valid set number: it becomes part of a navigation route. */
        public fun setDetail(raw: String?): AppLink? = setNumberFromMessage(raw)?.let(::SetDetail)

        /**
         * `brickinventory://set/{number}`, `…://scan`, `…://add`, `…://wanted`, `…://finance`, `…://share/{host}?h=…[&fp=…]`
         * (ShareLink.kt); null for everything else.
         * Strict on purpose (no query, fragment, port, user or extra path): a new form is added here, not guessed.
         */
        public fun parse(raw: String?): AppLink? {
            if (raw != null && isShareLink(raw)) return parseShare(raw)
            val uri = try {
                URI(raw ?: return null)
            } catch (_: URISyntaxException) {
                return null
            }
            if (!APP_LINK_SCHEME.equals(uri.scheme, ignoreCase = true)) return null
            if (uri.rawQuery != null || uri.rawFragment != null || uri.rawUserInfo != null || uri.port != -1) return null
            val segments = uri.rawPath.orEmpty().split('/').filter { it.isNotEmpty() }
            return when (uri.host?.lowercase()) {
                "set" -> segments.singleOrNull()?.let(::setDetail)
                "scan" -> Scan.takeIf { segments.isEmpty() }
                "add" -> AddSet.takeIf { segments.isEmpty() }
                "wanted" -> Wanted.takeIf { segments.isEmpty() }
                "finance" -> Finance.takeIf { segments.isEmpty() }
                else -> null
            }
        }
    }
}
