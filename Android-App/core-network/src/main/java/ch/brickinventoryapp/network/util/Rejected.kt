package ch.brickinventoryapp.network.util

/*
 * What the app does with a 401. The server answers a missing, invalid and
 * expired token the same way; whether to retry is decided by one distinction:
 * did a token go out with the request?
 */

/**
 * A request answered with 401 goes out a second time, now with a token, if it went to our server without one
 * and only reads. Signing in sets the token and immediately fires requests; one can go out without a header.
 * Rejected with a header, the token is really invalid (which also rules out a loop); retrying a login or a
 * write request would count it twice.
 */
public fun followUpMay(
    status: Int,
    ourServer: Boolean,
    hadAuthHeader: Boolean,
    method: String,
): Boolean =
    status == 401 &&
        ourServer &&
        !hadAuthHeader &&
        (method == "GET" || method == "HEAD")
