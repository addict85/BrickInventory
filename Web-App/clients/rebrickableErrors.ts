/** Why a Rebrickable lookup failed, as types: the callers word each reason differently. */

/** No further request can succeed; loops over many numbers abort. */
export class RebrickableLocked extends Error {
  constructor(
    readonly reason: 'quota' | 'no_key',
    text: string,
  ) {
    super(text);
  }
}

/** Still 429 after the retries: the caller can tell the user to wait instead of blaming the network. */
export class RebrickableThrottled extends Error {}
