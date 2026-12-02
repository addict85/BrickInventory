package ch.brickinventoryapp.account.ui.viewmodel

import ch.brickinventoryapp.account.ui.StepUpKind
import ch.brickinventoryapp.account.ui.StepUpPrompt
import ch.brickinventoryapp.dataapi.account.AccountRepository
import ch.brickinventoryapp.dataapi.device.PasskeyOrigin
import ch.brickinventoryapp.model.domain.ErrorCode
import ch.brickinventoryapp.model.domain.StepUpProof
import ch.brickinventoryapp.model.outcome.Outcome
import ch.brickinventoryapp.session.Session
import ch.brickinventoryapp.state.ui.PasskeyAsk
import ch.brickinventoryapp.state.ui.PasskeyProof
import ch.brickinventoryapp.state.ui.errorMessage
import ch.brickinventoryapp.state.ui.passkeyStepUp
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/** A step that takes its proof and returns the server's refusal, null on success. */
internal typealias ProvenStep = suspend (StepUpProof) -> Outcome.Failure?

/**
 * The takeover steps and every new lasting access need a fresh proof each time (server:
 * requireStepUp). The gate holds the waiting step and the dialog; the proof itself never
 * leaves this call.
 */
internal class StepUpGate(private val scope: CoroutineScope, private val proofKind: suspend () -> StepUpKind) {
    private val _prompt = MutableStateFlow<StepUpPrompt?>(null)
    val prompt: StateFlow<StepUpPrompt?> = _prompt.asStateFlow()
    private var pending: ProvenStep? = null

    val open: Boolean get() = pending != null

    /** [asked]: the dialog comes first; otherwise only when the server asks for a proof after all. */
    fun run(asked: Boolean, step: ProvenStep) {
        scope.launch {
            val refusal = if (asked) null else step(StepUpProof())
            if (asked || (refusal != null && stepUpRefusal(refusal))) {
                pending = step
                _prompt.value = StepUpPrompt(refusal?.let(::stepUpKind) ?: proofKind())
            }
        }
    }

    /** The dialog's answer; a wrong proof keeps it open with the server's sentence. */
    fun confirm(value: String) {
        val kind = _prompt.value?.kind ?: return
        prove(if (kind == StepUpKind.PASSWORD) StepUpProof(password = value) else StepUpProof(code = value.trim()))
    }

    /**
     * The second factor proven with a passkey: [fetch] asks the system's picker. Without an
     * assertion the dialog stays open, with the reason, and the code still works.
     */
    fun confirmWithPasskey(fetch: suspend () -> PasskeyProof) {
        val prompt = _prompt.value ?: return
        if (prompt.running || pending == null) return
        _prompt.value = prompt.copy(running = true, error = null)
        scope.launch {
            when (val p = fetch()) {
                is PasskeyProof.Ready -> {
                    _prompt.value = _prompt.value?.copy(running = false)
                    prove(StepUpProof(passkey = p.assertion))
                }
                is PasskeyProof.Missing -> _prompt.value = _prompt.value?.copy(running = false, error = p.reason)
            }
        }
    }

    private fun prove(proof: StepUpProof) {
        val step = pending ?: return
        val prompt = _prompt.value ?: return
        if (prompt.running) return
        _prompt.value = prompt.copy(running = true, error = null)
        scope.launch {
            val refusal = step(proof)
            if (refusal != null && stepUpRefusal(refusal)) {
                _prompt.value = StepUpPrompt(stepUpKind(refusal) ?: prompt.kind, errorMessage(refusal))
            } else {
                cancel()
            }
        }
    }

    fun cancel() {
        pending = null
        _prompt.value = null
    }
}

/**
 * The passkey answer to the dialog: the options come for the configured server and are checked
 * against it (passkeyStepUp), so a foreign server cannot pass the real one's options through.
 */
internal fun StepUpGate.confirmWithPasskey(account: AccountRepository, session: Session, ask: PasskeyAsk, origin: PasskeyOrigin): Unit =
    confirmWithPasskey { passkeyStepUp(account::passkeyOptions, session.state.value.serverUrl, ask, origin) }

/**
 * Which proof to ask for when the ViewModel has not loaded the factor itself: the server's status;
 * unknown means the password, and the dialog switches if the server wants the code instead.
 */
internal suspend fun AccountRepository.stepUpKind(): StepUpKind = when (val r = secondFactorStatus()) {
    is Outcome.Success -> if (r.data.active) StepUpKind.CODE else StepUpKind.PASSWORD
    is Outcome.Failure -> StepUpKind.PASSWORD
}

/** The server's refusals of a step-up proof: missing or wrong. */
internal fun stepUpRefusal(r: Outcome.Failure) = stepUpKind(r) != null

private fun stepUpKind(r: Outcome.Failure): StepUpKind? = when (r.code) {
    ErrorCode.CURRENT_PASSWORD_REQUIRED, ErrorCode.CURRENT_PASSWORD_WRONG -> StepUpKind.PASSWORD
    ErrorCode.SECOND_FACTOR_NEEDED, ErrorCode.SECOND_FACTOR_WRONG, ErrorCode.PASSKEY_INVALID -> StepUpKind.CODE
    else -> null
}
