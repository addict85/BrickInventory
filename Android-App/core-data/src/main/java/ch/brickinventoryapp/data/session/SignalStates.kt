package ch.brickinventoryapp.data.session

import ch.brickinventoryapp.dataapi.session.ExpiryReason
import ch.brickinventoryapp.dataapi.session.PasswordRequired
import ch.brickinventoryapp.dataapi.session.RightsSignal
import ch.brickinventoryapp.dataapi.session.SecondFactorRequired
import ch.brickinventoryapp.dataapi.session.SessionExpiredSignal
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

// The signals the ServerGuard raises and the session acknowledges, as states: Hilt binds one of each (LocalModule).

public class PasswordRequiredState : PasswordRequired {
    private val _needed = MutableStateFlow(false)
    override val needed: StateFlow<Boolean> = _needed.asStateFlow()

    override fun report() { _needed.value = true }
    override fun done() { _needed.value = false }
}

public class RightsState : RightsSignal {
    private val _revoked = MutableStateFlow(false)
    override val revoked: StateFlow<Boolean> = _revoked.asStateFlow()

    override fun report() { _revoked.value = true }
    override fun acknowledge() { _revoked.value = false }
}

public class SecondFactorState : SecondFactorRequired {
    private val _needed = MutableStateFlow(false)
    override val needed: StateFlow<Boolean> = _needed.asStateFlow()

    override fun report() { _needed.value = true }
    override fun done() { _needed.value = false }
}

public class ExpiredState : SessionExpiredSignal {
    private val _expired = MutableStateFlow(false)
    override val expired: StateFlow<Boolean> = _expired.asStateFlow()

    @Volatile override var reason: ExpiryReason = ExpiryReason.TOKEN
        private set

    override fun notifyExpired(reason: ExpiryReason) {
        this.reason = reason
        _expired.value = true
    }

    override fun acknowledge() { _expired.value = false }
}
