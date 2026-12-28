package ch.brickinventoryapp.network.util

/*
 * What the app does with a 401. The server answers a missing, invalid and
 * expired token the same way; whether to retry is decided by one distinction:
 * did a token go out with the request?
 */

/**
 * A reading request that went to our server without a token and got 401 goes out once more with one: sign-in fires
 * requests right after setting it. With a header the token is really invalid; a login or write would count twice.
 */
public fun mayRetryWithToken(
    status: Int,
    ourServer: Boolean,
    hadAuthHeader: Boolean,
    method: String,
): Boolean =
    status == 401 &&
        ourServer &&
        !hadAuthHeader &&
        (method == "GET" || method == "HEAD")
