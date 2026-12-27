/** What the services get; separate from area.ts so no import cycle arises. */
import type { AccountConfig, AddressConfig, SessionConfig, TlsConfig } from '../infra/config';
import type { Database, DbInterface } from '../../db/database';
import type { Compartments } from '../infra/cache';
import { asSystem, bound, buildArea, type Context, type Inspect } from '../infra/area';
import * as setup from './repository/setup';
import * as accounts from './repository/accounts';
import * as log from './repository/log';
import * as qrPairing from './repository/qrPairing';
import * as startAdmin from './repository/startAdmin';
import * as takeovers from './repository/takeovers';
import * as accesses from './repository/accesses';
import * as signIns from './repository/signInNotices';
import * as sealing from './repository/sealing';
import type { SettingsServices } from '../settings';
import type { HouseholdServices } from '../household';
import type { JobsServices } from '../jobQueue';
import type { MailServices } from '../mail';
import type { ThrottleServices } from '../throttle';
import type { DevicesServices } from '../devices';
import type { FactorsServices } from '../factors';
import type { Clock } from '../infra/clock';

export interface AccountDependencies {
  clock: Clock;
  config: Readonly<AccountConfig & SessionConfig & AddressConfig & TlsConfig>;
  db: Database;
  /** State per access (token cache, session versions); createAccount creates them. */
  compartments: Compartments;
  settings: SettingsServices;
  jobQueue: JobsServices;
  household: HouseholdServices;
  mail: MailServices;
  throttle: ThrottleServices;
  devices: DevicesServices;
  factors: FactorsServices;
  /** Shares sit above this area but are lasting access too: they end with the account's other accesses.
   * startup/wiring.ts hands in the owner's function; returns how many active shares ended. */
  endShares: (db: DbInterface, uid: number) => Promise<number>;
}

/** Credentials are under row-level security (0112): only whoever works without an account
 * or across all accounts gets the system frame; what an account reads about itself runs without it.
 * In the system frame the repositories call the owner's functions (0221, 0222), never the tables. */
const WITHOUT_ACCOUNT = 'Sign-in or token check: there is no account yet for row security to apply to';
const ALL_ACCOUNTS = 'Cleanup across all accounts';
const FOREIGN_ACCOUNT = 'Administration or forgotten password: changes an account the request does not carry';
const SYSTEM_ROLE_ONLY = 'Password hash or session store: only the system role may read them';
const TAKEOVER = 'Admin takeover: admin and target are different accounts';
const ACCESS = 'Only the system role writes password, rights, address and session version (0117)';
const ADDRESS = 'Only the system role reads addresses and links (0121)';
const ALL_NAMES = 'Other accounts: the runtime role sees only its own and the household (0121)';
const SIGN_IN_NOTICES = 'New-device notices: only the owner writes them, the system roles call its function (0151)';

/** The setup state of the start page: accounts at all, and whether the start password still applies. */
const setupAccess = (db: Database) => ({
  setup: { accountsStatus: asSystem(db, ALL_NAMES, setup.accountsStatus) },
});

/** Accounts and log. */
const accountAccess = (db: Database) => ({
  accounts: {
    accountShort: asSystem(db, ALL_NAMES, accounts.accountShort),
    accountByLoginName: asSystem(db, WITHOUT_ACCOUNT, accounts.accountByLoginName),
    accountFull: asSystem(db, ADDRESS, accounts.accountFull),
    profileRow: asSystem(db, ADDRESS, accounts.profileRow),
    nameTaken: asSystem(db, ADDRESS, accounts.nameTaken),
    changeNames: bound(db)(accounts.changeNames),
    changeUsernames: asSystem(db, ACCESS, accounts.changeUsernames),
    discardPendingAddress: asSystem(db, ACCESS, accounts.discardPendingAddress),
    rememberEmailNew: asSystem(db, ACCESS, accounts.rememberEmailNew),
    accountByEmailToken: asSystem(db, ADDRESS, accounts.accountByEmailToken),
    adoptEmailNew: asSystem(db, ACCESS, accounts.adoptEmailNew),
    discardEmailNew: asSystem(db, ACCESS, accounts.discardEmailNew),
    takeBackEmail: asSystem(db, FOREIGN_ACCOUNT, accounts.takeBackEmailRow),
    nameForEmailToken: asSystem(db, ADDRESS, accounts.nameForEmailToken),
    openRegistrations: asSystem(db, ADDRESS, accounts.openRegistrations),
    activateRegistration: asSystem(db, ACCESS, accounts.activateRegistration),
    pendingWithoutLink: asSystem(db, ADDRESS, accounts.pendingWithoutLink),
    allAccounts: asSystem(db, 'Administration: reads all accounts', accounts.allAccounts),
    invalidAddresses: asSystem(db, ADDRESS, accounts.invalidAddresses),
    activeAdmin: asSystem(db, ADDRESS, accounts.activeAdmin),
    insertAccount: asSystem(db, ACCESS, accounts.insertAccount),
    setAdmin: asSystem(db, ACCESS, accounts.setAdmin),
    writeActive: asSystem(db, ACCESS, accounts.writeActive),
    setPasswordHash: asSystem(db, ACCESS, accounts.setPasswordHash),
    setOwnPassword: asSystem(db, ACCESS, accounts.setOwnPassword),
    accountExists: asSystem(db, ALL_NAMES, accounts.accountExists),
    deleteAccount: asSystem(db, ACCESS, accounts.deleteAccount),
    deleteOwnAccount: asSystem(db, ACCESS, accounts.deleteOwnAccount),
    deleteOpenRegistrations: asSystem(db, ACCESS, accounts.deleteOpenRegistrations),
    accountWithEmail: asSystem(db, ADDRESS, accounts.accountWithEmail),
    registerAccount: asSystem(db, ACCESS, accounts.registerAccount),
    activeAccountByEmail: asSystem(db, ADDRESS, accounts.activeAccountByEmail),
    setResetTokenIfAllowed: asSystem(db, ACCESS, accounts.setResetTokenIfAllowed),
    renewEmailTokenIfAllowed: asSystem(db, ACCESS, accounts.renewEmailTokenIfAllowed),
    accountByResetToken: asSystem(db, ADDRESS, accounts.accountByResetToken),
    setPasswordByResetToken: asSystem(db, ACCESS, accounts.setPasswordByResetToken),
    accessesOfAccount: bound(db)(accounts.accessesOfAccount),
    tokenState: asSystem(db, 'Token check: looks up by hash, without an account', accounts.tokenState),
    deleteAccess: bound(db)(accounts.deleteAccess),
    deleteOtherAccesses: asSystem(db, FOREIGN_ACCOUNT, accounts.deleteOtherAccesses),
    deleteOtherSessions: asSystem(db, SYSTEM_ROLE_ONLY, accounts.deleteOtherSessions),
    mustChangePassword: bound(db)(accounts.mustChangePassword),
  },
  log: {
    logEntry: asSystem(db, ALL_NAMES, log.logEntry),
    lastEntries: asSystem(db, ALL_NAMES, log.lastEntries),
    cleanUpLog: asSystem(db, ALL_ACCOUNTS, log.cleanUpLog),
  },
});

/** Pairing, start administrator and tokens. */
const sessionAccess = (db: Database) => ({
  qrPairing: {
    cleanUpQrPairings: asSystem(db, ALL_ACCOUNTS, qrPairing.cleanUpQrPairings),
    createQrPairing: asSystem(db, 'The device without an account creates the pairing', qrPairing.createQrPairing),
    report: asSystem(db, WITHOUT_ACCOUNT, qrPairing.report),
    byPickup: asSystem(db, WITHOUT_ACCOUNT, qrPairing.byPickup),
    qrPairingOfAccount: bound(db)(qrPairing.qrPairingOfAccount),
    markPickedUp: asSystem(db, WITHOUT_ACCOUNT, qrPairing.markPickedUp),
    markConfirmed: asSystem(db, 'The row carries the account only once confirmed', qrPairing.markConfirmed),
    countQrAttempt: asSystem(db, 'as markConfirmed', qrPairing.countQrAttempt),
    markRejected: asSystem(db, 'The device without an account may reject too', qrPairing.markRejected),
  },
  takeovers: {
    scheduleTermination: asSystem(db, TAKEOVER, takeovers.scheduleTermination),
    adminOrJustBeen: asSystem(db, TAKEOVER, takeovers.adminOrJustBeen),
    takeDue: asSystem(db, TAKEOVER, takeovers.takeDue),
    abortTakeovers: asSystem(db, TAKEOVER, takeovers.abortTakeovers),
    withdrawTakeovers: asSystem(db, TAKEOVER, takeovers.withdrawTakeovers),
    targetToAbort: asSystem(db, 'Abort link: the request carries no account', takeovers.targetToAbort),
    announced: asSystem(db, TAKEOVER, takeovers.announced),
  },
  startAdmin: {
    accountsPresent: asSystem(db, ALL_NAMES, startAdmin.accountsPresent),
    openStartPassword: asSystem(db, ALL_NAMES, startAdmin.openStartPassword),
    createAdmin: asSystem(db, ACCESS, startAdmin.createAdmin),
  },
  accesses: {
    validToken: asSystem(db, WITHOUT_ACCOUNT, accesses.validToken),
    serverProof: asSystem(db, WITHOUT_ACCOUNT, accesses.serverProof),
    endOverlap: asSystem(db, WITHOUT_ACCOUNT, accesses.endOverlap),
    touchToken: asSystem(db, WITHOUT_ACCOUNT, accesses.touchToken),
    createToken: asSystem(db, 'Sign-in: the new token’s session carries no account yet', accesses.insertToken),
    lockFamily: asSystem(db, WITHOUT_ACCOUNT, accesses.lockFamily),
    deleteOrphanedConsumed: asSystem(db, ALL_ACCOUNTS, accesses.deleteOrphanedConsumed),
    deleteToken: asSystem(
      db,
      'Sign-out with a token whose account the request no longer carries',
      accesses.deleteTokenRow,
    ),
    deleteTokensOfAccount: asSystem(db, FOREIGN_ACCOUNT, accesses.deleteTokensOfAccount),
    capSessions: asSystem(db, SYSTEM_ROLE_ONLY, accesses.capSessions),
    capTokens: asSystem(db, 'Sign-in: the new token’s session carries no account yet', accesses.capTokens),
    deleteSessionsOfAccount: asSystem(db, SYSTEM_ROLE_ONLY, accesses.deleteSessionsOfAccount),
    sessionsOfAccount: asSystem(db, SYSTEM_ROLE_ONLY, accesses.sessionsOfAccount),
    endSessionRow: asSystem(db, SYSTEM_ROLE_ONLY, accesses.endSessionRow),
    sessionVersion: asSystem(db, WITHOUT_ACCOUNT, accesses.sessionVersion),
    raiseSessionVersion: asSystem(db, ACCESS, accesses.raiseSessionVersion),
    boundUnlimited: asSystem(db, ALL_ACCOUNTS, accesses.boundUnlimited),
    migrateOldRows: asSystem(db, ALL_ACCOUNTS, accesses.migrateOldRows),
    deleteExpired: asSystem(db, ALL_ACCOUNTS, accesses.deleteExpiredAccesses),
    deleteUnused: asSystem(db, ALL_ACCOUNTS, accesses.deleteUnused),
    accountForLogin: asSystem(db, SYSTEM_ROLE_ONLY, accesses.accountForLogin),
    passwordHash: asSystem(db, SYSTEM_ROLE_ONLY, accesses.passwordHash),
    legacyHashCost: asSystem(db, SYSTEM_ROLE_ONLY, accesses.legacyHashCost),
    replacePasswordHash: asSystem(db, SYSTEM_ROLE_ONLY, accesses.replacePasswordHash),
    passkeyOnlyChoice: asSystem(db, SYSTEM_ROLE_ONLY, accesses.passkeyOnlyChoice),
    setPasskeyOnly: asSystem(db, ACCESS, accesses.setPasskeyOnly),
  },
  signIns: {
    confirmKnownDevice: asSystem(db, SIGN_IN_NOTICES, signIns.confirmKnownDevice),
    forgetDevices: asSystem(db, SIGN_IN_NOTICES, signIns.forgetDevices),
    dueAccounts: asSystem(db, ALL_ACCOUNTS, signIns.dueAccounts),
    claim: asSystem(db, ALL_ACCOUNTS, signIns.claim),
    release: asSystem(db, ALL_ACCOUNTS, signIns.release),
    cleanup: asSystem(db, ALL_ACCOUNTS, signIns.cleanup),
  },
});

const SEAL_ON_START = 'Start: seals the addresses and names of every account';
const sealingAccess = (db: Database) => ({
  sealing: {
    sealStoredAccounts: asSystem(db, SEAL_ON_START, sealing.sealStoredAccounts),
    sealAccountCopies: asSystem(db, SEAL_ON_START, sealing.sealAccountCopies),
  },
});

const FOREIGN_ACCESS = 'Access end: shares belong to another area, their tables to the system role (0156)';
const foreignAccess = (db: Database, endShares: AccountDependencies['endShares']) => ({
  foreignAccesses: { endShares: asSystem(db, FOREIGN_ACCESS, endShares) },
});

export const access = (db: Database, endShares: AccountDependencies['endShares']) => ({
  ...setupAccess(db),
  ...accountAccess(db),
  ...sessionAccess(db),
  ...sealingAccess(db),
  ...foreignAccess(db, endShares),
});
export type AccountContext = Context<AccountDependencies, ReturnType<typeof access>>;

/** Every facade of the area is built over the same dependencies and access: the sub-areas share the
 * compartments (token cache, session versions), so a change one of them makes the others see at once. */
export function buildAccountArea<D extends object>(
  a: AccountDependencies,
  services: (k: AccountContext) => D,
  inspect?: Inspect<AccountContext>,
) {
  return buildArea(a, (db: Database) => access(db, a.endShares), services, inspect);
}
