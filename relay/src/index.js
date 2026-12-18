#!/usr/bin/env node
'use strict';
// NodeGSM relay entry point.
//   node relay/src/index.js                 start the relay
//   node relay/src/index.js add-agent <name>   create an agent (prints id + secret once)
//   node relay/src/index.js invite [hours]     one-time enrol code (RELAY_MODE=public, redeemed from NodeGSM Settings)
//   node relay/src/index.js list | suspend <id> | resume <id> | revoke <id>
// Env: RELAY_HOST RELAY_PORT RELAY_DATA RELAY_MODE=private|public RELAY_TRUST_PROXY RELAY_WEB=1 (front page at /) RELAY_MAX_CLIENTS RELAY_REQ_PER_MIN RELAY_BYTES_PER_DAY RELAY_ALLOW_DOWNLOADS
const path = require('path');
const os = require('os');
const { AgentStore } = require('./agents');
const { startRelay } = require('./server');

const yes = (v) => /^(1|true|yes)$/i.test(v || '');
function config(env = process.env) {
  const limits = {};
  if (env.RELAY_MAX_CLIENTS) limits.maxClients = Number(env.RELAY_MAX_CLIENTS);
  if (env.RELAY_REQ_PER_MIN) limits.reqPerMin = Number(env.RELAY_REQ_PER_MIN);
  if (env.RELAY_BYTES_PER_DAY) limits.bytesPerDay = Number(env.RELAY_BYTES_PER_DAY);
  if (env.RELAY_ALLOW_DOWNLOADS) limits.allowDownloads = yes(env.RELAY_ALLOW_DOWNLOADS);
  return {
    host: env.RELAY_HOST || '127.0.0.1', port: env.RELAY_PORT ? Number(env.RELAY_PORT) : 8740,
    dataDir: env.RELAY_DATA || path.join(os.homedir(), '.nodegsm-relay'), mode: env.RELAY_MODE === 'public' ? 'public' : 'private',
    trustProxy: yes(env.RELAY_TRUST_PROXY), webUi: yes(env.RELAY_WEB), limits,
  };
}

async function main(argv = process.argv.slice(2), env = process.env) {
  const cfg = config(env); const [cmd, arg] = argv;
  if (cmd && cmd !== 'serve') {
    const store = new AgentStore(cfg.dataDir, { limits: cfg.limits });
    if (cmd === 'add-agent') { const r = store.add(arg || 'agent'); console.log(`Agent created.\n  id:     ${r.id}\n  secret: ${r.secret}\nEnter both in NodeGSM > Settings > Relay. The secret is not stored and cannot be shown again.`); }
    else if (cmd === 'invite') { console.log(`Invite code (valid ${Number(arg) || 24} h, one use; needs RELAY_MODE=public):\n  ${store.invite(Number(arg) || 24)}`); }
    else if (cmd === 'list') { for (const a of store.list()) console.log(`${a.id}  ${a.suspended ? '[suspended] ' : ''}${a.name}`); }
    else if (cmd === 'suspend' || cmd === 'resume') console.log(store.setSuspended(arg, cmd === 'suspend') ? 'ok' : 'unknown id');
    else if (cmd === 'revoke') console.log(store.revoke(arg) ? 'revoked' : 'unknown id');
    else { console.error('Unknown command. Use: add-agent <name> | invite [hours] | list | suspend <id> | resume <id> | revoke <id>'); process.exit(2); }
    return;
  }
  const r = await startRelay(cfg);
  console.log(`NodeGSM relay (${r.mode}) listening on http://${cfg.host}:${r.port}  (data: ${cfg.dataDir})`);
  if (!['127.0.0.1', '::1', 'localhost'].includes(cfg.host)) console.log('NOTE: put a TLS reverse proxy in front (nginx / Caddy, keep the Host header) and set RELAY_TRUST_PROXY=1; see docs/GUIDE-relay.md.');
  const stop = async () => { await r.close(); process.exit(0); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
}

if (require.main === module) main().catch((e) => { console.error(e.message); process.exit(1); });
module.exports = { main, config };
