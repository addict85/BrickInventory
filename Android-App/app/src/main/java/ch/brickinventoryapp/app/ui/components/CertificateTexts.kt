package ch.brickinventoryapp.app.ui.components

import androidx.compose.runtime.Composable
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.window.DialogProperties
import ch.brickinventoryapp.model.trust.CertificateUnresolved
import ch.brickinventoryapp.model.trust.CodeCheck
import ch.brickinventoryapp.model.trust.Transcript
import ch.brickinventoryapp.model.trust.fingerprintReadable
import ch.brickinventoryapp.resources.R

/** A match closes the dialog and needs no text; every other result trusts nothing and says why. */
internal fun scanError(finding: CodeCheck?): Int? = when (finding) {
    null, CodeCheck.MATCHES -> null
    CodeCheck.DOES_NOT_MATCH -> R.string.cert_scan_mismatch
    CodeCheck.UNKNOWN_VERSION -> R.string.cert_scan_unknown_version
    CodeCheck.NOT_A_CODE -> R.string.cert_scan_not_code
    CodeCheck.WITHOUT_LEAF -> R.string.cert_scan_without_leaf
}

/** If the app rejects although the transcript matches, “does not match” is still shown — otherwise the dialog would stay mute. */
internal fun findingAfter(accepted: Boolean, input: String, fingerprint: String): Transcript? =
    if (accepted) {
        null
    } else {
        Transcript.of(input, fingerprint).takeIf { it != Transcript.MATCHES } ?: Transcript.DOES_NOT_MATCH
    }

/**
 * A tap next to the dialog discarded the half-typed input. Back closes only as long as
 * nothing is typed; tapping outside never — Cancel stays the explicit way.
 */
internal fun closable(input: String) =
    DialogProperties(dismissOnBackPress = input.isEmpty(), dismissOnClickOutside = false)

/** “Too short” says how much is missing; “does not match” means the characters are wrong. */
@Composable
internal fun transcriptError(finding: Transcript?, counted: Int): String? = when (finding) {
    null, Transcript.MATCHES -> null
    Transcript.EMPTY, Transcript.TOO_SHORT -> stringResource(R.string.cert_input_too_short, counted, Transcript.NEEDED)
    Transcript.DOES_NOT_MATCH -> stringResource(R.string.cert_input_wrong)
}

/**
 * Where the transcript comes from: the web app does not know keys of a public CA, only the browser does. That also
 * holds for a changed certificate, when the server moved from its own CA to a public one.
 */
internal fun inputHelp(question: CertificateUnresolved): Int = when (question.kind) {
    CertificateUnresolved.Kind.KEY_NEW -> R.string.cert_key_new_input
    CertificateUnresolved.Kind.FIRST_CONTACT -> R.string.cert_first_contact_input
    CertificateUnresolved.Kind.CHANGED ->
        if (question.publicChain) R.string.cert_first_contact_input else R.string.cert_changed_input
    else -> R.string.cert_unknown_input
}

/** Heading and explanation per kind of question. */
internal fun titleAndText(question: CertificateUnresolved): Pair<Int, Int> = when (question.kind) {
    CertificateUnresolved.Kind.FIRST_CONTACT -> R.string.cert_title_first_contact to R.string.cert_text_first_contact_type
    CertificateUnresolved.Kind.UNKNOWN_CA -> R.string.cert_title_unknown to R.string.cert_text_unknown
    CertificateUnresolved.Kind.USER_CA -> R.string.cert_title_user_ca to R.string.cert_text_user_ca
    CertificateUnresolved.Kind.CHANGED -> R.string.cert_title_changed to R.string.cert_text_changed
    CertificateUnresolved.Kind.CODE_MISMATCH -> R.string.cert_title_code_mismatch to R.string.cert_text_code_mismatch
    CertificateUnresolved.Kind.PROOF_MISMATCH -> R.string.cert_title_proof_mismatch to R.string.cert_text_proof_mismatch
    CertificateUnresolved.Kind.KEY_NEW -> R.string.cert_title_key_new to R.string.cert_text_key_new
}

/** The whole fingerprint as hex in blocks of four: compared block by block, one loses one's place less than in 32 pairs. */
internal fun fingerprintBlocks(fp: String): String = fingerprintReadable(fp).replace(":", "").chunked(BLOCK).joinToString(" ")

/** The web app's „Prüfcode für die App“: the last [Transcript.NEEDED] hex characters in blocks of four. */
internal fun checkCode(fp: String): String =
    fingerprintReadable(fp).replace(":", "").takeLast(Transcript.NEEDED).chunked(BLOCK).joinToString(" ")

private const val BLOCK = 4
