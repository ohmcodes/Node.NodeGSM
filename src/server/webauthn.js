'use strict';
// WebAuthn (passkeys / security keys) for the web sign-in, no dependencies: a small CBOR reader, registration and assertion checks.
// Used as a SECOND factor next to the password (it coexists with the authenticator-app code: an account may have either or both).
// What is verified (https://www.w3.org/TR/webauthn-2/#sctn-registering-a-new-credential and #sctn-verifying-assertion):
//   clientDataJSON: type, one-time challenge, origin (must equal the page's origin), no cross-origin framing
//   authenticatorData: rpIdHash = sha256(rpId), "user present" flag, (registration) attested credential data, signature counter
//   assertion signature over authenticatorData || sha256(clientDataJSON) with the stored public key (ES256, RS256, EdDSA)
// Attestation is not requested (attestation: "none"): NodeGSM trusts the credential the user's own device creates, like most sites.
// All binary values travel as base64url strings.
const crypto = require('crypto');

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const fromB64u = (s) => Buffer.from(String(s || ''), 'base64url');
const sha256 = (b) => crypto.createHash('sha256').update(b).digest();
const bad = (m) => Object.assign(new Error(m), { status: 400 });

// ---------- minimal CBOR (RFC 8949): unsigned / negative ints, byte / text strings, arrays, maps, simple values ----------
function cborDecode(buf, state = { off: 0, depth: 0 }) {
  if (state.depth > 8) throw bad('Invalid passkey data (too deep)');
  if (state.off >= buf.length) throw bad('Invalid passkey data (truncated)');
  const first = buf[state.off++]; const major = first >> 5; const info = first & 31;
  let n;
  if (info < 24) n = info;
  else if (info === 24) { n = buf[state.off]; state.off += 1; }
  else if (info === 25) { n = buf.readUInt16BE(state.off); state.off += 2; }
  else if (info === 26) { n = buf.readUInt32BE(state.off); state.off += 4; }
  else if (info === 27) { n = Number(buf.readBigUInt64BE(state.off)); state.off += 8; }
  else if (major === 7 && info >= 20 && info <= 22) n = 0;
  else throw bad('Unsupported passkey data');
  if (n === undefined || Number.isNaN(n) || n > 1e7) throw bad('Invalid passkey data (length)');
  switch (major) {
    case 0: return n;
    case 1: return -1 - n;
    case 2: { if (state.off + n > buf.length) throw bad('Invalid passkey data (truncated)'); const v = buf.slice(state.off, state.off + n); state.off += n; return v; }
    case 3: { if (state.off + n > buf.length) throw bad('Invalid passkey data (truncated)'); const v = buf.slice(state.off, state.off + n).toString('utf8'); state.off += n; return v; }
    case 4: { const a = []; if (n > 1000) throw bad('Invalid passkey data (array)'); state.depth++; for (let i = 0; i < n; i++) a.push(cborDecode(buf, state)); state.depth--; return a; }
    case 5: { const m = new Map(); if (n > 1000) throw bad('Invalid passkey data (map)'); state.depth++; for (let i = 0; i < n; i++) { const k = cborDecode(buf, state); m.set(k, cborDecode(buf, state)); } state.depth--; return m; }
    case 7: return info === 20 ? false : info === 21 ? true : null;
    default: throw bad('Unsupported passkey data');
  }
}

/** COSE_Key -> { alg, key (KeyObject) }. ES256 (P-256), RS256, EdDSA (Ed25519). */
function coseToKey(map) {
  const kty = map.get(1); const alg = map.get(3);
  let jwk;
  if (kty === 2 && alg === -7 && map.get(-1) === 1) jwk = { kty: 'EC', crv: 'P-256', x: b64u(map.get(-2)), y: b64u(map.get(-3)) };
  else if (kty === 3 && alg === -257) jwk = { kty: 'RSA', n: b64u(map.get(-1)), e: b64u(map.get(-2)) };
  else if (kty === 1 && alg === -8 && map.get(-1) === 6) jwk = { kty: 'OKP', crv: 'Ed25519', x: b64u(map.get(-2)) };
  else throw bad('This passkey uses an algorithm NodeGSM does not support (need ES256, RS256 or EdDSA).');
  let key; try { key = crypto.createPublicKey({ key: jwk, format: 'jwk' }); } catch { throw bad('The passkey has an invalid public key.'); }
  return { alg, key };
}

function parseAuthData(ad) {
  if (ad.length < 37) throw bad('Invalid passkey data (authenticator data).');
  return { rpIdHash: ad.slice(0, 32), flags: ad[32], signCount: ad.readUInt32BE(33), rest: ad.slice(37) };
}
function checkClientData(clientDataJSON, type, expect) {
  let c; try { c = JSON.parse(clientDataJSON.toString('utf8')); } catch { throw bad('Invalid passkey data (client data).'); }
  if (!c || c.type !== type) throw bad('The passkey answer is for something else.');
  if (typeof c.challenge !== 'string' || !crypto.timingSafeEqual(sha256(Buffer.from(c.challenge)), sha256(Buffer.from(String(expect.challenge))))) throw bad('The passkey challenge does not match (try again).');
  if (c.origin !== expect.origin) throw bad('The passkey was made for a different address (' + String(c.origin).slice(0, 100) + ').');
  if (c.crossOrigin === true) throw bad('Cross-origin passkey use is refused.');
}
function checkRp(authData, rpId) {
  if (!crypto.timingSafeEqual(authData.rpIdHash, sha256(Buffer.from(rpId)))) throw bad('The passkey belongs to a different site.');
  if (!(authData.flags & 0x01)) throw bad('The passkey was not confirmed by the user.');
}

const newChallenge = () => b64u(crypto.randomBytes(32));

/** Options for navigator.credentials.create(). user.id is a stable random handle, not the username. */
function registrationOptions({ rpId, rpName = 'NodeGSM', userId, username, challenge, exclude = [] }) {
  return {
    rp: { id: rpId, name: rpName }, user: { id: userId, name: username, displayName: username }, challenge,
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }, { type: 'public-key', alg: -8 }],
    timeout: 120000, attestation: 'none', authenticatorSelection: { residentKey: 'discouraged', userVerification: 'preferred' },
    excludeCredentials: exclude.map((id) => ({ type: 'public-key', id })),
  };
}
function authenticationOptions({ rpId, challenge, allow = [] }) {
  return { challenge, rpId, timeout: 120000, userVerification: 'preferred', allowCredentials: allow.map((id) => ({ type: 'public-key', id })) };
}

/** Verifies a registration answer { id, clientDataJSON, attestationObject } -> { id, publicKey (SPKI base64url), alg, signCount }. */
function verifyRegistration(att, expect) {
  const clientDataJSON = fromB64u(att && att.clientDataJSON); const attObj = fromB64u(att && att.attestationObject);
  if (!clientDataJSON.length || !attObj.length || clientDataJSON.length > 8192 || attObj.length > 65536) throw bad('Invalid passkey data.');
  checkClientData(clientDataJSON, 'webauthn.create', expect);
  const a = cborDecode(attObj); if (!(a instanceof Map)) throw bad('Invalid passkey data (attestation).');
  const authData = a.get('authData'); if (!Buffer.isBuffer(authData)) throw bad('Invalid passkey data (authenticator data).');
  const ad = parseAuthData(authData); checkRp(ad, expect.rpId);
  if (!(ad.flags & 0x40)) throw bad('The passkey answer has no credential data.');
  const rest = ad.rest; if (rest.length < 18) throw bad('Invalid passkey data (credential).');
  const idLen = rest.readUInt16BE(16); if (idLen < 1 || idLen > 1024 || rest.length < 18 + idLen) throw bad('Invalid passkey data (credential id).');
  const id = rest.slice(18, 18 + idLen); const st = { off: 0, depth: 0 };
  const cose = cborDecode(rest.slice(18 + idLen), st); if (!(cose instanceof Map)) throw bad('Invalid passkey data (public key).');
  const { alg, key } = coseToKey(cose);
  if (att.id && att.id !== b64u(id)) throw bad('The passkey id does not match.');
  return { id: b64u(id), publicKey: b64u(key.export({ type: 'spki', format: 'der' })), alg, signCount: ad.signCount };
}

/** Verifies a sign-in answer { id, clientDataJSON, authenticatorData, signature } against a stored credential { publicKey, alg, signCount } -> { signCount }. */
function verifyAssertion(ans, expect, cred) {
  const clientDataJSON = fromB64u(ans && ans.clientDataJSON); const authData = fromB64u(ans && ans.authenticatorData); const sig = fromB64u(ans && ans.signature);
  if (!clientDataJSON.length || !authData.length || !sig.length || clientDataJSON.length > 8192 || authData.length > 4096 || sig.length > 2048) throw bad('Invalid passkey data.');
  checkClientData(clientDataJSON, 'webauthn.get', expect);
  const ad = parseAuthData(authData); checkRp(ad, expect.rpId);
  let key; try { key = crypto.createPublicKey({ key: fromB64u(cred.publicKey), format: 'der', type: 'spki' }); } catch { throw bad('The stored passkey is damaged.'); }
  const data = Buffer.concat([authData, sha256(clientDataJSON)]);
  let ok = false; try { ok = crypto.verify(cred.alg === -8 ? null : 'sha256', data, key, sig); } catch { ok = false; }
  if (!ok) throw bad('The passkey signature is not valid.');
  const stored = Number(cred.signCount) || 0;
  if ((ad.signCount !== 0 || stored !== 0) && ad.signCount <= stored) throw bad('The passkey counter went backwards (a copied key?). Sign-in refused.');
  return { signCount: ad.signCount };
}

module.exports = { newChallenge, registrationOptions, authenticationOptions, verifyRegistration, verifyAssertion, cborDecode, b64u, fromB64u };
