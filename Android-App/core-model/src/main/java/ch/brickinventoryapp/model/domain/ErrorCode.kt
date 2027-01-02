package ch.brickinventoryapp.model.domain

/**
 * The server's error codes the app branches on. An enumeration instead of
 * scattered strings, so that a typo does not compile and
 * tools/contract/contract-kotlin.test.js can check every identifier against components.schemas.ErrorCode.
 */

public enum class ErrorCode(public val identifier: String) {
    CURRENT_PASSWORD_REQUIRED("current_password_required"),
    CURRENT_PASSWORD_WRONG("current_password_wrong"),
    DEVICE_KEY_MISSING("device_key_missing"),
    DEVICE_KEY_EXISTS("device_key_exists"),
    DEVICE_KEY_DEADLINE("device_key_deadline"),
    DEVICE_KEY_ATTESTATION("device_key_attestation"),
    STEP_SIGNATURE_INVALID("step_signature_invalid"),
    BARCODE_NO_SET("barcode_not_a_set"),
    BALANCE_SPACING("balance_interval"),
    BALANCE_BOT_GUARD("balance_bot_protection"),
    ONLY_ADMINS("admins_only"),
    PASSKEY_INVALID("passkey_invalid"),
    PASSWORD_SWITCH_NEEDED("password_change_required"),
    PDF_TOO_MANY_PAGES("pdf_too_many_pages"),
    TOKEN_ROTATION_NEEDED("token_rotation_required"),
    TOKEN_INVALID("token_invalid"),
    REQUEST_PROOF_REQUIRED("request_proof_required"),
    REQUEST_PROOF_INVALID("request_proof_invalid"),
    UPLOAD_RUNNING("upload_running"),
    TOO_MANY_REQUESTS("too_many_requests"),
    TOO_MANY_FAILED_ATTEMPTS("too_many_failed_attempts"),
    TOO_MANY_CONNECTIONS("too_many_connections"),
    SECOND_FACTOR_WRONG("second_factor_wrong"),
    SECOND_FACTOR_NEEDED("second_factor_required"),
    SECOND_FACTOR_REQUIRED("second_factor_mandatory"),
    EDIT_CONFLICT("edit_conflict"),
    IDEMPOTENCY_RUNNING("idempotency_running"),
    IDEMPOTENCY_NOT_REPEATABLE("idempotency_not_repeatable"),
    CATALOG_NOT_LOADED("catalog_not_loaded"),
    REBRICKABLE_KEY_MISSING("rebrickable_key_missing"),
    REBRICKABLE_THROTTLED("rebrickable_throttled"),
    REBRICKABLE_UNREACHABLE("rebrickable_unreachable"),
    SHARE_REVOKED("share_revoked"),
    SHARE_EXPIRED("share_expired"),
    SHARE_SESSION_INVALID("share_session_invalid"),
    SHARE_VIEW_NOT_ALLOWED("share_view_not_allowed"),
    SHARE_CODE_INVALID("share_code_invalid"),
    SHARE_LINK_INVALID("share_link_invalid"),
    SHARE_MAIL_NOT_READY("share_mail_not_ready"),
    SHARE_EMAIL_INVALID("share_email_invalid"),
    SHARE_NAME_REQUIRED("share_name_required"),
    SHARE_NAME_INVALID("share_name_invalid"),
    SHARE_VIEWS_REQUIRED("share_views_required");

    public companion object {
        private val afterId = entries.associateBy { it.identifier }

        /** A code the app does not know is null: it then does not branch on it. */
        public fun from(identifier: String?): ErrorCode? = identifier?.let { afterId[it] }
    }
}
