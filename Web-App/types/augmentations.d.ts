/**
 * Type augmentations for express-session and Express.Request.
 * Replaces the deleted node-shim.d.ts — real types now come from
 * @types/node, @types/express etc.; only the app's own fields stand here.
 */
import 'express-session';

declare module 'express-session' {
  interface SessionData {
    /** Logged-in user (users.id) */
    userId?: number;
    username?: string;
    isAdmin?: boolean;
    /** Time of login (ms), basis of the maximum duration */
    signedInAt?: number;
    /** "Firefox · Windows" at login, for the device list (src/account/deviceAuth/deviceSummary.ts). */
    device?: string;
    /** Last request of an admin session, to the minute (src/account/session/sessionDeadline.ts). */
    lastlyAt?: number;
    /** Start password not yet replaced; undefined for sessions from before the field. */
    mustChangePassword?: boolean;
    /** users.session_version at login; if it differs, the session has ended. */
    sessionVersion?: number;
    /** One forced first-run step that needs no further proof (src/account/http/onboardingProof.ts). */
    onboardingProof?: { step: 'password_change' | 'second_factor_setup'; until: number };
    /** Revealing vouchers stays open until `until` (sliding), never past `max` (src/account/http/revealApproval.ts). */
    voucherRelease?: { until: number; max: number };
    /** Administrator steps stay open until `until` (sliding), never past `max` (src/account/http/adminRelease.ts). */
    adminRelease?: { until: number; max: number };
  }
}

declare global {
  namespace Express {
    interface Request {
      /**
       * Set by the API v1 key middleware: either the session user
       * or the user resolved via X-Api-Key (is_admin: admin right of this access).
       */
      apiUser?: {
        user_id: number;
        is_admin: boolean;
        username?: string;
        created_at?: string | Date;
        must_change_password?: boolean;
      };
      /** Set by the entrance (loginAtInbox) and requireSessionOrTokenForFiles for a bearer token. */
      tokenUserId?: number;
      /** Why a presented token did not apply, if there is more to say than "invalid". */
      tokenRejection?:
        | 'token_rotation_required'
        | 'too_many_requests'
        | 'request_proof_required'
        | 'request_proof_invalid';
      /** The body digest a valid request proof named (src/http/bodyDigest.ts). */
      expectedBodyDigest?: Buffer;
      /** Body and query after the check against the contract (src/http/contractRouter.ts);
       * their type is set by Anfrage<K> from the contract. */
      eingabe: unknown;
      abfrage: unknown;
    }
  }
}

/**
 * Request behind the guard of a `login` or `admin` route: `apiUser` is set there. The contract
 * router gives this type only to handlers whose contract entry names such an access
 * (src/http/contractRouter.ts); on a `public` route AuthedRequest is a compile error.
 */
declare global {
  type AuthedRequest = import('express').Request & {
    apiUser: {
      user_id: number;
      is_admin: boolean;
      username?: string;
      created_at?: string | Date;
      must_change_password?: boolean;
    };
  };
}
