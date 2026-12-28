/**
 * Registration only exists with mail sending (mailReady: mail server and
 * APP_BASE_URL). For tests that register: a registered mail server
 * whose transport sends nothing; `gesendet` collects the mails.
 * The mailer only builds the transport when sending, which is why this also applies
 * after buildAndRequire — just not in a separate server process.
 */
const path = require('node:path');

const KEY = ['smtp_host', 'smtp_user', 'fallback_language'];

/** A mail as the mailer hands it to the transport. @typedef {{ to: string, subject: string, text: string, html: string, from?: string }} SentMail */

/** The notice details a faked mailAccountNotice receives, as far as tests read them.
 * @typedef {{ passkey?: string, account?: string, actor?: string, cancelToken?: string,
 *   loginApprovalToken?: string, lockToken?: string, what?: string, until?: string, address?: string }} NoticeDetails */

/** @returns {SentMail[]} */
function mailFake() {
  const nodemailer = require(path.join(__dirname, '..', '..', 'node_modules', 'nodemailer'));
  /** @type {SentMail[]} */
  const sent = [];
  nodemailer.createTransport = () => ({
    sendMail: async (/** @type {SentMail} */ m) => {
      sent.push(m);
      return { messageId: 'attrappe' };
    },
  });
  return sent;
}

/** Registers the mail server; returns the cleanup back to the state before.
 * @param {import('./db').TestDb} db
 */
async function enterMailServer(db) {
  const prior = await db.all('SELECT key, value FROM global_settings WHERE key = ANY($1)', [KEY]);
  for (const [k, v] of [
    ['smtp_host', '192.0.2.25' /* one address: a name would have to resolve */],
    ['smtp_user', 'versand'],
    // As on an installation from before migration 0321: an account without a language reads German mails.
    ['fallback_language', 'de'],
  ])
    await db.run(
      'INSERT INTO global_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = $2',
      [k, v],
    );
  return async () => {
    await db.run('DELETE FROM global_settings WHERE key = ANY($1)', [KEY]);
    for (const row of prior)
      await db.run('INSERT INTO global_settings (key, value) VALUES ($1, $2)', [row.key, row.value]);
  };
}

module.exports = { mailFake, enterMailServer };
