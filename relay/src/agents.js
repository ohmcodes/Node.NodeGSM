'use strict';
// Relay tenants: one agent per NodeGSM install. <data>/agents.json holds { id, name, key (sha256 of the secret), limits, suspended };
// <data>/invites.json holds one-time enrol codes (stored hashed). The secret itself is shown once and never stored.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { keyOf } = require('./protocol');

const DEFAULT_LIMITS = { maxClients: 20, reqPerMin: 600, bytesPerDay: 2 * 1024 * 1024 * 1024, allowDownloads: false };
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const rand = (n) => crypto.randomBytes(n).toString('base64url');

class AgentStore {
  constructor(dataDir, { limits = {}, now = Date.now } = {}) {
    this.dir = dataDir; this.now = now; this.limits = { ...DEFAULT_LIMITS, ...limits };
    this.file = path.join(dataDir, 'agents.json'); this.inviteFile = path.join(dataDir, 'invites.json');
    fs.mkdirSync(dataDir, { recursive: true });
    this.agents = this._read(this.file, {}); this.invites = this._read(this.inviteFile, {});
  }
  _read(f, d) { try { const j = JSON.parse(fs.readFileSync(f, 'utf8')); return j && typeof j === 'object' ? j : d; } catch { return d; } }
  _write(f, o) { const tmp = f + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(o, null, 2), { mode: 0o600 }); fs.renameSync(tmp, f); }
  _save() { this._write(this.file, this.agents); }

  /** Creates an agent. Returns { id, secret } - the secret is only available here. */
  add(name, limits = {}) {
    const id = crypto.randomBytes(12).toString('hex'); const secret = rand(24);
    this.agents[id] = { id, name: String(name || 'agent').slice(0, 60), key: keyOf(secret), created: this.now(), suspended: false, limits: { ...limits } };
    this._save();
    return { id, secret };
  }
  get(id) { return this.agents[id] || null; }
  list() { return Object.values(this.agents).map((a) => ({ id: a.id, name: a.name, created: a.created, suspended: !!a.suspended })); }
  limitsOf(id) { const a = this.get(id); return { ...this.limits, ...((a && a.limits) || {}) }; }
  setSuspended(id, v) { const a = this.get(id); if (!a) return false; a.suspended = !!v; this._save(); return true; }
  revoke(id) { if (!this.agents[id]) return false; delete this.agents[id]; this._save(); return true; }

  /** One-time enrol code, valid for `hours`. Returns the code (shown once). */
  invite(hours = 24) {
    const code = rand(12);
    this.invites[sha(code)] = { exp: this.now() + hours * 3600 * 1000 };
    this._write(this.inviteFile, this.invites);
    return code;
  }
  /** Spends an invite and creates the agent. Throws on a bad / used / expired code. */
  redeem(code, name) {
    const h = sha(code); const inv = this.invites[h];
    if (!inv || inv.exp < this.now()) throw Object.assign(new Error('Invalid or expired invite code'), { status: 403 });
    delete this.invites[h]; this._write(this.inviteFile, this.invites);
    return this.add(name);
  }
  sweepInvites() { const t = this.now(); let n = 0; for (const [k, v] of Object.entries(this.invites)) if (v.exp < t) { delete this.invites[k]; n++; } if (n) this._write(this.inviteFile, this.invites); }
}

module.exports = { AgentStore, DEFAULT_LIMITS };
