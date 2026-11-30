package ch.brickinventoryapp.dataapi.session

import kotlinx.coroutines.flow.StateFlow

/**
 * Address and token as they apply now, for fetches bypassing the Retrofit client
 * (SSE, status query). Right after signing in the token is not yet on
 * disk; hence not the flow but the in-memory value.
 */
interface Credentials {
    suspend fun serverUrlNow(): String
    suspend fun tokenNow(): String
}

/** Whether a token applies now, as an in-memory value: for texts and for states that expire on sign-out. */
interface LoginState {
    val authTokenState: StateFlow<String?>
}
