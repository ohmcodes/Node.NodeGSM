'use strict';
// Tunnel protocol shared by the relay (src/relay) and the app's relay agent (src/main/relayAgent.js). See docs/TECH-api.md.
// Frames are JSON text messages on the agent WebSocket; bodies are base64. The relay only ever sees agents' hashed keys.
const crypto = require('crypto');

const MAX_SKEW_MS = 60 * 1000;
const MAX_BODY = 4 * 1024 * 1024;            // request body relay -> agent
const MAX_RES = 16 * 1024 * 1024;            // response body agent -> relay
const MAX_FRAME = 24 * 1024 * 1024;          // one WebSocket message on the agent socket
const REQ_TIMEOUT_MS = 60 * 1000;
const ID_RE = /^[a-f0-9]{16,64}$/;
const SECRET_RE = /^[A-Za-z0-9_-]{16,128}$/;

/** The relay stores only this key, never the secret itself. */
const keyOf = (secret) => crypto.createHash('sha256').update(String(secret)).digest('hex');
const sign = (key, id, ts, nonce) => crypto.createHmac('sha256', key).update(`${id}:${ts}:${nonce}`).digest('hex');
const safeEq = (a, b) => { const x = Buffer.from(String(a)); const y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

/** Hello frame an agent sends first. */
function hello(id, secret, now = Date.now()) {
  const nonce = crypto.randomBytes(12).toString('hex');
  return { t: 'hello', id, ts: now, nonce, sig: sign(keyOf(secret), id, now, nonce) };
}
/** True when the hello is signed with `key` (the stored sha256 of the secret) and fresh. */
function verifyHello(h, key, now = Date.now()) {
  if (!h || h.t !== 'hello' || !ID_RE.test(String(h.id)) || typeof h.nonce !== 'string' || h.nonce.length > 64) return false;
  if (!Number.isFinite(h.ts) || Math.abs(now - h.ts) > MAX_SKEW_MS) return false;
  return safeEq(h.sig, sign(key, h.id, h.ts, h.nonce));
}

/** Headers that may cross the tunnel (lower-case). Authorization is never forwarded. */
const REQ_HEADERS = new Set(['content-type', 'cookie', 'user-agent', 'accept', 'accept-language', 'origin', 'host', 'x-forwarded-for', 'x-forwarded-proto', 'sec-fetch-site', 'sec-fetch-mode', 'access-control-request-method', 'access-control-request-headers', 'sec-websocket-protocol']);
const RES_HEADERS = new Set(['content-type', 'cache-control', 'set-cookie', 'location', 'content-security-policy', 'strict-transport-security', 'x-content-type-options', 'x-frame-options', 'referrer-policy', 'cross-origin-resource-policy', 'retry-after', 'content-disposition', 'allow', 'etag', 'last-modified', 'access-control-allow-origin', 'access-control-allow-headers', 'access-control-allow-methods', 'access-control-max-age', 'vary']);
function pick(headers, allowed) {
  const out = {};
  for (const [k, v] of Object.entries(headers || {})) { const l = k.toLowerCase(); if (allowed.has(l) && v !== undefined) out[l] = v; }
  return out;
}

/** Request headers for the app: the allow-list, plus an `Authorization: Session <token>` header (cross-site web build); never Bearer / Basic. */
function pickReq(headers) {
  const out = pick(headers, REQ_HEADERS);
  for (const [k, v] of Object.entries(headers || {})) if (k.toLowerCase() === 'authorization' && /^Session\s+\S+$/i.test(String(v))) out.authorization = String(v);
  return out;
}

const b64 = (buf) => Buffer.from(buf).toString('base64');
const unb64 = (s) => Buffer.from(String(s || ''), 'base64');

module.exports = { MAX_SKEW_MS, MAX_BODY, MAX_RES, MAX_FRAME, REQ_TIMEOUT_MS, ID_RE, SECRET_RE, keyOf, sign, hello, verifyHello, pick, pickReq, REQ_HEADERS, RES_HEADERS, b64, unb64 };
