package ch.brickinventoryapp.security

import ch.brickinventoryapp.model.trust.Transcript

/**
 * May a fingerprint from a source anyone can make (a QR code, a share link) become the pin for its host? A system
 * root may, since its chain must be publicly valid anyway, and so may the pin already confirmed for the host. Any
 * other one only once [typed] from a second source matches it: otherwise a planted code or link names its own CA.
 */
public fun foreignPinCounts(fingerprint: String, confirmed: String?, systemRoots: SystemRoots, typed: String? = null): Boolean =
    Transcript.confirmed(typed, fingerprint) ||
        if (confirmed != null) confirmed == fingerprint else systemRoots.contains(fingerprint)
