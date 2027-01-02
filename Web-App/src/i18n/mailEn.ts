/** The English mail texts, typed against the German catalog. */
import type { MAIL_DE, NoticeFacts } from './mailDe';

const q = (s: string) => `“${s}”`;

export const MAIL_EN: typeof MAIL_DE = {
  hello: 'Hello',
  signature: 'BrickInventory Manager',
  automatic: 'automatically generated email',
  copyLink: 'Or copy this link:',
  lockButton: 'This wasn’t me – lock the account',

  takeoverWhat: {
    password: 'set a new password',
    second_factor: 'remove the second factor',
    deactivate: 'deactivate the account',
    revoke_role: 'revoke the administrator rights',
    delete: 'delete the account',
  },
  and: ' and ',

  sideEffects: {
    household: (names: string[]) => `the link to ${names.map(q).join(', ')} (these accounts could see your collection)`,
    address: (address: string) => `the pending change of your email address to ${address}`,
    invitations: (n: number) => `${n} open household invitation(s)`,
    shares: (n: number) => `${n} active read-only share(s)`,
    lead: (parts: string) => ` Also removed: ${parts}.`,
  },

  notice: {
    takeover_announced: (f: NoticeFacts) =>
      `the administrator ${q(f.actor)} wants to ${f.what} for your account. This takes effect on ${f.until}. If you do not want this, sign in before then (signing out and in again is enough) or open the link below; the change is then dropped. If you asked for it yourself, you need not do anything.`,
    admin_takeover_announced: (f: NoticeFacts) =>
      `${q(f.actor)} wants to ${f.what} for the account ${q(f.account)}, effective ${f.until} unless ${q(f.account)} signs in before then.`,
    admin_takeover_cancelled: (f: NoticeFacts) =>
      `${q(f.account)} signed in or cancelled by the link in the email; the announced change (${f.what}) is dropped.`,
    admin_action_performed: (f: NoticeFacts) =>
      `the announced change by the administrator ${q(f.actor)} took effect: ${f.what}.`,
    admin_action_received: (f: NoticeFacts) =>
      `the change to the administrator account ${q(f.account)} announced by ${q(f.actor)} took effect: ${f.what}.`,
    login_release: (f: NoticeFacts) =>
      `your account reached the limit of failed sign-in attempts. Signing in with the password from a new place (address ${f.address}) is blocked for now. If that was you, open the link below: it allows signing in from that address again. If not, ignore this email.`,
    passkey_added: (f: NoticeFacts) => `a new passkey (${q(f.passkey)}) was added to your account.`,
    password_changed: () => 'the password of your account was changed.',
    password_reset: (f: NoticeFacts) =>
      `the password of your account was reset by email. All sign-ins, app tokens and passkeys were ended.${f.removed}`,
    token_added: (f: NoticeFacts) => `a new app token (${q(f.passkey)}) was created for your account.`,
    qr_access_added: () => 'a QR code to sign in the app was created for your account.',
    second_factor_removed: (f: NoticeFacts) =>
      `the administrator ${q(f.actor)} removed the second factor of your account.`,
    admin_appointed: (f: NoticeFacts) => `${q(f.actor)} made the account ${q(f.account)} an administrator.`,
    admin_factor_removed: (f: NoticeFacts) => `${q(f.actor)} removed the second factor of the account ${q(f.account)}.`,
    password_by_admin: (f: NoticeFacts) =>
      `the administrator ${q(f.actor)} set a new password for your account. All sign-ins and app tokens were ended.`,
    admin_password_set: (f: NoticeFacts) => `${q(f.actor)} set a new password for the account ${q(f.account)}.`,
    second_factor_enabled: () =>
      'a second factor (authenticator app) was set up for your account. All other sign-ins and app tokens were ended.',
    second_factor_disabled: () => 'the second factor of your account was turned off.',
    passkey_only_enabled: () => 'your account is now “passkey only”: the password no longer opens it.',
    passkey_only_disabled: () => '“passkey only” was turned off for your account: the password opens it again.',
    account_locked: (f: NoticeFacts) =>
      `your account was locked via the link in a notice mail: all sign-ins, app tokens and passkeys were ended and the password no longer works. Set a new password via “Forgot password”.${f.removed}`,
    login_throttled: () =>
      'there were several failed sign-in attempts for your account; further attempts are slowed down for now.',
    login_daily_limit: () =>
      'there were 50 failed sign-in attempts for your account within 24 hours. For now, signing in with the password only works together with the second factor; a passkey or “Forgot password” work as before. Change your password if it may be known.',
    second_factor_locked: () =>
      'someone entered the right password for your account but many wrong codes of the second factor. For up to 24 hours, sign-in only works with a recovery code or a passkey. Change your password: it is probably known.',
    confirmation_throttled: () =>
      'in a signed-in session or app of your account, the password or code was entered wrongly several times when confirming; further attempts are slowed down for now.',
    share_created: (f: NoticeFacts) =>
      `a read-only share to ${f.address} was created for your account. Whoever holds its link and code sees parts of your collection until the share ends. If that was not you, lock the account: that also revokes every share.`,
    share_extended: (f: NoticeFacts) =>
      `the read-only share to ${f.address} was extended. If that was not you, lock the account: that also revokes every share.`,
    voucher_revealed: (f: NoticeFacts) =>
      `voucher card numbers and PINs of your account were revealed for the first time in the sign-in ${q(f.passkey || 'Browser')}. If that was not you, lock the account and change your password.`,
    settings_changed: (f: NoticeFacts) => `${q(f.actor)} changed security-relevant settings: ${f.account}.`,
    access_ended: (f: NoticeFacts) =>
      `the app token ${q(f.passkey)} of your account was signed out from another device.`,
    session_ended: (f: NoticeFacts) =>
      `the browser sign-in ${q(f.passkey || 'Browser')} of your account was signed out from another device.`,
    accesses_ended: () => 'all other sign-ins and app tokens of your account were ended.',
    token_reused: (f: NoticeFacts) =>
      `an already replaced app token (${q(f.passkey)}) was used again, so someone has a copy. All tokens of that device were ended; sign in to the app again.`,
  },

  noticeMail: {
    subject: 'BrickInventory Manager — Change to your account',
    title: 'Account changed',
    note: 'If this was not you, reset your password via “Forgot password”, check More → Account & settings and More → Household — or ask the administrator.',
    cancelButton: 'Cancel the change',
    releaseButton: 'Allow this sign-in',
    household: (names: string) => `These accounts can see and change your collection: ${names}.`,
  },

  reset: (url: string) => ({
    subject: 'BrickInventory Manager — Reset your password',
    text: `Hello,\n\nReset your password:\n${url}\n\nValid for 1 hour.\n\nBrickInventory Manager`,
    title: 'Reset password',
    preheader: 'Reset your BrickInventory Manager password.',
    greetHtml: `<p style="margin:0 0 8px">Hello,</p>
       <p style="margin:0 0 20px">you asked to reset your password. Click the button to choose a new one.</p>`,
    btn: '🔑  Reset password',
    box: 'The link is valid for <strong>1 hour</strong> and can only be used once.',
    note: `If you did not ask for a reset, you can safely ignore this email.<br>
           Your password stays unchanged.`,
  }),

  smtpTest: {
    subject: 'BrickInventory Manager — SMTP test',
    text: 'This email confirms that your SMTP configuration works.',
    html: '<div style="font-family:Arial,sans-serif;padding:20px"><h2>✅ SMTP test successful</h2><p>Your SMTP configuration works.</p></div>',
  },

  signIn: {
    subject: 'BrickInventory Manager — New sign-in to your account',
    title: 'New sign-in',
    said: (several: boolean) =>
      several ? 'new devices signed in to your account:' : 'a new device signed in to your account:',
    note: 'If this was you, there is nothing to do. If not, lock the account with the button and then set a new password via “Forgot password”.',
    label: (label: string) => ` ${q(label)}`,
  },

  verification: (url: string, addressChange: boolean) => ({
    subject: 'BrickInventory Manager — Confirm your email',
    text: `Hello,\n\nplease confirm your email address:\n${url}\n\nThe link is valid for 24 hours.\n\nBrickInventory Manager`,
    title: 'Confirm email',
    preheader: 'Please confirm your email address.',
    greetHtml: `<p style="margin:0 0 8px">Hello,</p>
       <p style="margin:0 0 20px">${
         addressChange
           ? 'this address is to become the new email address of a BrickInventory Manager account. It only takes effect once you confirm it.'
           : 'welcome to BrickInventory Manager! Please confirm your email address to activate your account.'
       }</p>`,
    btn: '✓  Confirm email',
    multiple:
      'Several sign-ups name this address. Before confirming, the page shows the username this link belongs to: confirm only if it is yours.',
    note: `<p style="margin:0;font-size:13px;color:#6b7280">
         The link is valid for <strong>24 hours</strong>.<br>
         ${addressChange ? 'If you did not request this, ignore this email; nothing changes.' : 'If you did not sign up, you can safely ignore this email.'}
       </p>`,
  }),

  emailChanged: (newAddress: string, newAddressHtml: string, withButton: boolean) => ({
    subject: 'BrickInventory Manager — New email address requested',
    title: 'Email address change requested',
    said: `a change of your account's email address to ${newAddress} was requested. It takes effect once it is confirmed there; until then this address stays.`,
    saidHtml: `a change of your account's email address to <strong>${newAddressHtml}</strong> was requested. It takes effect once it is confirmed there; until then this address stays.`,
    button: 'This was not me',
    note: withButton
      ? 'If this was not you, use the button: it takes the change back and signs out every device. Then change your password.'
      : 'If this was not you, sign in and change your password — or ask the administrator.',
  }),

  registrationAttempt: {
    address: {
      subject: 'BrickInventory Manager — Your email address in another account',
      title: 'Email address entered elsewhere',
      said: 'someone tried to change the email address of another account to yours. Your account keeps it; nothing was changed.',
      note: 'You do not need to do anything.',
      noteInText: false,
    },
    registration: {
      subject: 'BrickInventory Manager — Registration with your email address',
      title: 'Registration attempt',
      said: 'someone tried to register a new account with your email address. You already have an account; nothing was changed.',
      note: 'If you forgot your password, use “Forgot password” on the sign-in page.',
      noteInText: true,
    },
  },

  usernameTaken: {
    subject: 'BrickInventory Manager — Username already taken',
    title: 'Username taken',
    said: 'someone tried to register an account with this email address under a username that already exists; no account was created.',
    note: 'If this was you, register again with a different username.',
    retry: (base: string) => `If this was you, register again with a different username: ${base}`,
  },

  householdLinked: {
    subject: 'BrickInventory Manager — Your account joined a household',
    title: 'Household linked',
    said: (main: string) =>
      `your account is now a sub-account of ${main}. That account can see and change your collection.`,
    note: 'If you no longer want this, unlink under More → Household. If this was not you, sign in, change your password and leave the household — or ask the administrator.',
    leave: 'Open the household to remove the link',
  },

  share: {
    invite: {
      subject: (owner: string) => `${owner} is sharing a collection with you`,
      title: 'View a collection',
      said: (owner: string, views: string, until: string) =>
        `${owner} has shared part of their collection in BrickInventory Manager with you (${views}). You can view it until ${until}; you cannot change anything.`,
      button: 'Open the collection',
      note: 'The first time you open it on a device, we send a code to this address. Please do not pass the link on: it is meant for you.',
    },
    code: {
      subject: 'Your code for the shared collection',
      title: 'Code for viewing',
      said: (owner: string) => `someone wants to open the collection ${owner} is sharing with you. Your code:`,
      note: 'The code is valid for 15 minutes. If you did not just open the link, ignore this email; without the code the link opens nothing.',
    },
    views: {
      sets: 'sets',
      parts: 'parts',
      minifigs: 'minifigures',
      wanted: 'wishlist',
      finances: 'finances',
    } as Record<string, string>,
  },

  alert: {
    hello: 'Hi',
    marketPrice: 'Market price',
    yourThreshold: 'Your threshold',
    used: 'used',
    new: 'new',
    below: 'below',
    above: 'above',
    title: 'Price alert',
    subject: (setNumber: string, direction: string, threshold: string) =>
      `Price alert: ${setNumber} is ${direction} ${threshold}`,
    preheader: (setNumber: string, direction: string, threshold: string) =>
      `${setNumber} is ${direction} ${threshold}.`,
    text: (setNumber: string, condition: string, price: string, direction: string, threshold: string) =>
      `the market price for ${setNumber} (${condition}) is ${price}, ` +
      `which is ${direction} your threshold of ${threshold}.\n\n` +
      `You get this once per crossing: it can only trigger again after the ` +
      `price has moved back to the other side.\n`,
    introHtml: (titleHtml: string, detailHtml: string, directionHtml: string) =>
      `the market price for <strong>${titleHtml}</strong>
          (${detailHtml}) is <strong>${directionHtml}</strong> your threshold.`,
    notice:
      'You get this <strong>once per crossing</strong>. It can only trigger again after the price has moved back to the other side.',
    button: '🔔  View set',
    why: 'You receive this email because you set a price alert for this set.',
  },
};
