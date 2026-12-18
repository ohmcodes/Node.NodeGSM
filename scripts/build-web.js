#!/usr/bin/env node
'use strict';
// Builds the separately hosted web build into web/site/ (any static host: GitHub Pages, Netlify, nginx, S3 ...).
// It is the normal web UI with two differences: remote.js is switched to STATIC (talks cross-origin to a server / relay chosen on
// connect.html) and the page CSP allows connections to other https sites. The server or relay must allow this site's origin
// (Settings > Web access > "Allowed web pages", or --allow-origin / NODEGSM_ALLOWED_ORIGINS).
//   node scripts/build-web.js [outDir]        (default web/site, publish the contents of the web/ folder: see web/README.md)
//   WEB_RELAY_URL=https://relay.example.com node scripts/build-web.js    pre-fills the relay address on the connect page (for a service you run)
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const out = path.resolve(process.argv[2] || path.join(root, 'web', 'site'));
const SRC = path.join(root, 'src', 'renderer');
const CSP_OLD = /<meta http-equiv="Content-Security-Policy" content="[^"]*">/;
const csp = (img) => `<meta http-equiv="Content-Security-Policy" content="default-src 'self'; img-src 'self' data:${img ? ' https:' : ''}; style-src 'self' 'unsafe-inline'; connect-src 'self' https: wss: http://localhost:* http://127.0.0.1:* ws://localhost:* ws://127.0.0.1:*; frame-ancestors 'none'; base-uri 'none'; form-action 'self'">`;

function copy(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  if (fs.statSync(from).isDirectory()) { for (const f of fs.readdirSync(from)) copy(path.join(from, f), path.join(to, f)); return; }
  fs.copyFileSync(from, to);
}

function build() {
  fs.rmSync(out, { recursive: true, force: true });
  copy(SRC, out); copy(path.join(root, 'assets'), path.join(out, 'assets'));
  // not for the hosted build: the Electron-only preload bridge is not in src/renderer; the service worker is rewritten below
  const remote = path.join(out, 'remote.js');
  const r = fs.readFileSync(remote, 'utf8');
  if (!r.includes('var STATIC = false;')) throw new Error('remote.js changed: STATIC marker not found');
  fs.writeFileSync(remote, r.replace('var STATIC = false;', 'var STATIC = true;'));
  for (const f of fs.readdirSync(out).filter((n) => n.endsWith('.html'))) {
    const p = path.join(out, f); const h = fs.readFileSync(p, 'utf8');
    if (CSP_OLD.test(h)) fs.writeFileSync(p, h.replace(CSP_OLD, csp(f === 'index.html')));
  }
  const relayUrl = String(process.env.WEB_RELAY_URL || '').trim().replace(/\/+$/, '');
  if (relayUrl) {
    if (!/^https:\/\/[A-Za-z0-9.-]+(:\d+)?$/.test(relayUrl)) throw new Error('WEB_RELAY_URL must look like https://relay.example.com');
    const cp = path.join(out, 'connect.html'); const ch = fs.readFileSync(cp, 'utf8');
    if (!ch.includes('id="cnRelayUrl" type="url"')) throw new Error('connect.html changed: relay input not found');
    fs.writeFileSync(cp, ch.replace('id="cnRelayUrl" type="url"', 'id="cnRelayUrl" type="url" value="' + relayUrl + '"'));
  }
  fs.writeFileSync(path.join(out, '.nojekyll'), '');
  fs.writeFileSync(path.join(out, 'README.txt'), 'NodeGSM hosted web build. Open index.html; on first use it asks for the address of your NodeGSM server or relay.\nThat server must list this site under "Allowed web pages" (Settings > Web access). See docs/GUIDE-relay.md.\n');
  return out;
}

if (require.main === module) { const o = build(); console.log(`Hosted web build written to ${o}`); }
module.exports = { build };
