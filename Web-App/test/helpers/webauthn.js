/**
 * A WebAuthn authenticator from a P-256 key pair generated in Node: it signs the
 * attestation "none" and every assertion itself, for tests against the real routes.
 */
const crypto = require('node:crypto');
const path = require('node:path');
const { isoCBOR } = require(
  path.join(__dirname, '..', '..', 'node_modules', '@simplewebauthn', 'server', 'script', 'helpers', 'index.js'),
);

/** @param {Buffer} b */
const b64u = b => Buffer.from(b).toString('base64url');
/** @param {Buffer | string} b */
const sha = b => crypto.createHash('sha256').update(b).digest();

/** An authenticator from a key pair: produces attestation and assertions.
 * @param {string} RP
 * @param {string} ORIGIN
 */
function authenticator(RP, ORIGIN) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const id = crypto.randomBytes(16);
  let counter = 0;
  const cose = isoCBOR.encode(
    new Map(
      /** @type {[number, unknown][]} */ ([
        [1, 2],
        [3, -7],
        [-1, 1],
        [-2, Buffer.from(jwk.x ?? '', 'base64url')],
        [-3, Buffer.from(jwk.y ?? '', 'base64url')],
      ]),
    ),
  );
  /** @param {number} n */
  const num = n => {
    const b = Buffer.alloc(4);
    b.writeUInt32BE(n);
    return b;
  };
  return {
    id: b64u(id),
    /** @param {string} challenge @param {string} [origin] @param {boolean} [uv] user verification set */
    register(challenge, origin = ORIGIN, uv = true) {
      const client = Buffer.from(JSON.stringify({ type: 'webauthn.create', challenge, origin, crossOrigin: false }));
      const len = Buffer.alloc(2);
      len.writeUInt16BE(id.length);
      const authData = Buffer.concat([
        sha(RP),
        Buffer.from([uv ? 0x45 : 0x41]),
        num(0),
        Buffer.alloc(16),
        len,
        id,
        Buffer.from(cose),
      ]);
      const att = isoCBOR.encode(
        new Map(
          /** @type {[string, unknown][]} */ ([
            ['fmt', 'none'],
            ['attStmt', new Map()],
            ['authData', authData],
          ]),
        ),
      );
      return {
        id: b64u(id),
        rawId: b64u(id),
        type: 'public-key',
        clientExtensionResults: {},
        response: { clientDataJSON: b64u(client), attestationObject: b64u(att), transports: ['internal'] },
      };
    },
    /** @param {string} challenge @param {object} [o] @param {boolean} [o.uv] user verification set
     *  @param {number} [o.counter] fixed counter value @param {string} [o.origin] origin of the login */
    signIn(challenge, o = {}) {
      const origin = o.origin ?? ORIGIN;
      const state = o.counter ?? ++counter;
      const client = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge, origin, crossOrigin: false }));
      const authData = Buffer.concat([sha(RP), Buffer.from([o.uv === false ? 0x01 : 0x05]), num(state)]);
      const sig = crypto.sign('sha256', Buffer.concat([authData, sha(client)]), privateKey);
      return {
        id: b64u(id),
        rawId: b64u(id),
        type: 'public-key',
        clientExtensionResults: {},
        response: { clientDataJSON: b64u(client), authenticatorData: b64u(authData), signature: b64u(sig) },
      };
    },
  };
}

module.exports = { authenticator };
