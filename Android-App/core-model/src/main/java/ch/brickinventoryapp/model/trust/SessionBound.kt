package ch.brickinventoryapp.model.trust

/**
 * Tags a request that belongs to one session (an outbox edit): the network guard refuses to send it once sign-in,
 * sign-out or a server switch has moved on from [generation]. Untagged requests go out under whichever session applies.
 */
public class SessionBound(public val generation: Long)
