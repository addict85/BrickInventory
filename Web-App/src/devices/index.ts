/** The public face of the area: others import only from here, the cut below stays free. */
export { createDevices } from './area';
export type { DevicesServices } from './area';
export { familyFrom, APPROVAL_IDLE_S, APPROVAL_AT_MOST_S } from './deviceChallenge';
export type { Check, StepAction } from './deviceChallenge';
export { REVOCATION_STATE, readRevocationList } from './attestation/revocationList';
export { proofOrigin, proofSignatureHolds } from './requestProof';
export { readKey as readRequestKey } from './deviceChallenge';
export type { Proof } from './requestProof';
