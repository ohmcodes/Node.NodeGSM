'use strict';
// Discord live status board: ONE embed per game server in the channel of a webhook, edited in place (status, players, CPU / RAM,
// FPS / tick, latency, uptime) instead of posting new messages. It is created once (POST ?wait=true returns the message id), then
// PATCHed when something changed: at once for status changes, otherwise every settings.discord.status.intervalSec (default 60 s).
// Message ids live in <data>/discord-status.json so a restart edits the same message. It never throws into the caller.
// See docs/GUIDE-discord.md and docs/GUIDELINES.md.
const fs = require('fs');
const path = require('path');
const { isDiscordWebhook } = require('../settings');

const COLORS = { online: 0x2ecc71, offline: 0x95a5a6, busy: 0xf1c40f, bad: 0xe74c3c };
const clip = (v, n) => String(v == null ? '' : v).slice(0, n);
const pct = (v) => (v == null ? 'n/a' : `${Math.round(v)}%`);
const mb = (b) => (b == null ? 'n/a' : b >= 1073741824 ? `${(b / 1073741824).toFixed(1)} GB` : `${Math.round(b / 1048576)} MB`);
function uptime(ms) {
  if (ms == null || ms < 0) return 'n/a';
  const s = Math.floor(ms / 1000); const d = Math.floor(s / 86400); const h = Math.floor((s % 86400) / 3600); const m = Math.floor((s % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
}
/** Colour + label for a server row of the metrics snapshot. */
function statusOf(row, crashed) {
  if (crashed) return { label: 'Crashed', color: COLORS.bad };
  const s = String(row.status || '');
  if (s === 'Started') return { label: 'Online', color: COLORS.online };
  if (s === 'Stopped') return { label: 'Offline', color: COLORS.offline };
  return { label: s || 'Unknown', color: COLORS.busy };   // Starting / Stopping / Updating / Validating ...
}

/** Headline player count: "👥 7/20 players" (bold), or why there is none (offline / the game cannot be queried). */
function playersLine(row, online) {
  if (!online) return '👥 Players: -';
  if (row.players == null) return '👥 Players: no data (this game cannot be queried)';
  return `👥 **${row.players}${row.maxPlayers ? `/${row.maxPlayers}` : ''}** player${row.players === 1 && !row.maxPlayers ? '' : 's'} online`;
}

/**
 * Pure: metrics row (+ host system stats, channel id) -> webhook JSON. Mentions are disabled so a server name can never ping anyone.
 * `stamp` is kept out of the change check (see hashOf) so the board is only edited when something real changed.
 */
function render(row, system, { channelId = '', crashed = false, now = Date.now() } = {}) {
  const st = statusOf(row, crashed); const online = st.label === 'Online';
  const fields = [
    { name: 'Status', value: st.label, inline: true },
    { name: 'Game', value: clip(row.gameName || row.game || 'n/a', 100), inline: true },
    { name: 'Address', value: `${clip(row.ip, 60)}:${row.port}`, inline: true },
    { name: 'Players', value: row.players != null ? `${row.players}/${row.maxPlayers}` : 'n/a', inline: true },
  ];
  if (row.map) fields.push({ name: 'Map', value: clip(row.map, 100), inline: true });
  fields.push({ name: 'Uptime', value: online ? uptime(row.uptime) : '-', inline: true });
  if (online) {
    fields.push({ name: 'Server CPU / RAM', value: `${pct(row.cpu)} / ${mb(row.mem)}`, inline: true });
    if (row.tick) fields.push({ name: clip(row.tick.name || 'Tick', 40), value: `${Math.round(row.tick.value * 100) / 100}${row.tick.unit ? ' ' + clip(row.tick.unit, 10) : ''}`, inline: true });
    const lat = row.metrics && row.metrics.latency; if (lat) fields.push({ name: 'Latency', value: `${Math.round(lat.value)} ms`, inline: true });
  }
  if (system) fields.push({ name: 'Host CPU / RAM', value: `${pct(system.cpuPercent)} / ${mb(system.memUsed)} of ${mb(system.memTotal)}`, inline: true });
  const embed = {
    title: clip(`${online ? '\u{1F7E2}' : st.label === 'Crashed' ? '\u{1F534}' : st.label === 'Offline' ? '⚫' : '\u{1F7E1}'} ${row.name}`, 256),
    description: clip(`${playersLine(row, online)}
Server #${row.id}${channelId ? ` - posted in <#${channelId}>` : ''}`, 300),
    color: st.color, fields, footer: { text: `NodeGSM - server #${row.id}` }, timestamp: new Date(now).toISOString(),
  };
  return { username: 'NodeGSM', allowed_mentions: { parse: [] }, embeds: [embed] };
}
/** Change detection: the embed without its timestamp. */
const hashOf = (body) => JSON.stringify({ ...body, embeds: body.embeds.map(({ timestamp, ...e }) => e) });

const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

class DiscordStatus {
  /**
   * @param mgr server manager  @param plugins (unused)  @param settings snapshot (mgr.settings is read live)  @param dataDir data folder
   * @param {{now?:()=>number, debounceMs?:number}} [opts]
   * collector (MetricsCollector) and discord (the Discord service, used for its queue / 429 handling) are set by core.js.
   */
  constructor(mgr, plugins, settings, dataDir, opts = {}) {
    this.mgr = mgr; this.dataDir = dataDir; this.now = opts.now || Date.now; this.debounceMs = opts.debounceMs == null ? 2000 : opts.debounceMs;
    this.collector = null; this.discord = null;
    this.file = path.join(dataDir, 'discord-status.json');
    this.msgs = this._load();          // serverId -> { hook, id (message), channel }
    this.last = new Map();             // serverId -> { hash, at }
    this.crashed = new Set(); this.dirty = new Set();
    this.timer = null; this.handlers = []; this.started = false; this.running = false; this.again = false;
    this.error = '';
  }
  get cfg() { return (this.mgr.settings.discord || {}).status || {}; }
  get alertHook() { return (this.mgr.settings.discord || {}).webhookUrl || ''; }
  _load() { try { const j = JSON.parse(fs.readFileSync(this.file, 'utf8')); return j && typeof j === 'object' ? j : {}; } catch { return {}; } }
  _save() { try { fs.writeFileSync(this.file, JSON.stringify(this.msgs, null, 2)); } catch { /* read-only data folder: the board still works, just re-posts after a restart */ } }

  start() {
    if (this.started) return; this.started = true;
    const on = (ev, fn) => { this.mgr.events.on(ev, fn); this.handlers.push([ev, fn]); };
    const flag = (p, crashed) => { if (!p || p.id == null) return; const id = String(p.id); if (crashed === true) this.crashed.add(id); else if (crashed === false) this.crashed.delete(id); this.dirty.add(id); this._soon(); };
    on('server:started', (p) => flag(p, false)); on('server:restarted', (p) => flag(p, false)); on('server:updated', (p) => flag(p, false));
    on('server:stopped', (p) => flag(p)); on('server:crashed', (p) => flag(p, true));
    const st = (v) => { if (v && v.id != null) { this.dirty.add(String(v.id)); this._soon(); } };
    this.mgr.on('status', st); this.handlers.push(['@status', st]);
    const rm = (id) => { this.remove(id).catch(() => {}); };
    this.mgr.on('removed', rm); this.handlers.push(['@removed', rm]);
    if (this.collector) { const m = () => { this._soon(true); }; this.collector.on('metrics', m); this.handlers.push(['@metrics', m]); }
  }
  stop() {
    this.started = false; clearTimeout(this.timer);
    for (const [ev, fn] of this.handlers) { if (ev.startsWith('@')) { const e = ev === '@metrics' ? this.collector : this.mgr; if (e) e.removeListener(ev === '@status' ? 'status' : ev === '@removed' ? 'removed' : 'metrics', fn); } else this.mgr.events.removeListener(ev, fn); }
    this.handlers = [];
  }
  /** Run a sync soon. `tick` = periodic (metrics event): only syncs servers whose refresh interval has passed. */
  _soon(tick) {
    if (!this.started || !this.cfg.enabled) return;
    if (tick) { this._tickPending = true; }
    if (this.timer) return;
    this.timer = setTimeout(() => { this.timer = null; this.sync().catch(() => {}); }, tick && !this.dirty.size ? 0 : this.debounceMs);
    this.timer.unref && this.timer.unref();
  }

  hookFor(id) {
    const c = this.mgr.getConfig(id) || {};
    const h = c.discordStatusWebhook || this.cfg.webhookUrl || this.alertHook;
    return h && (this.discord && this.discord.opts.allowAnyUrl ? /^https?:\/\//i.test(h) : isDiscordWebhook(h)) ? h : '';
  }
  wants(id) { const c = this.mgr.getConfig(id) || {}; return this.cfg.enabled === true && c.discordStatus === true && !!this.hookFor(id); }

  /** Sync every wanted server (changed ones, or whose interval passed); never overlaps; never throws. */
  async sync(force = false) {
    if (!this.discord || !this.collector) return { ok: false, error: 'not ready' };
    if (this.running) { this.again = true; return { ok: true, queued: true }; }
    this.running = true; this.error = '';
    try {
      // a status change needs fresh numbers (the periodic snapshot can be 5 s old); otherwise the last snapshot is enough
      const snap = this.dirty.size || force || !this.collector.last ? await this.collector.tick().catch(() => this.collector.last) : this.collector.last;
      if (!snap) return { ok: false, error: 'no metrics yet' };
      const every = Math.max(30, Number(this.cfg.intervalSec) || 60) * 1000; const t = this.now();
      const rows = new Map(snap.servers.map((r) => [String(r.id), r]));
      let n = 0;
      for (const [id, row] of rows) {
        if (!this.wants(id)) continue;
        const prev = this.last.get(id);
        const due = force || this.dirty.has(id) || !prev || t - prev.at >= every;
        if (!due) continue;
        this.dirty.delete(id);
        try { if (await this._push(id, row, snap.system, force)) n++; } catch (e) { this.error = e.message; }
      }
      // boards of servers that no longer want one are removed (toggle off, webhook cleared, board disabled)
      for (const id of Object.keys(this.msgs)) if (!rows.has(id) || !this.wants(id)) await this.remove(id).catch(() => {});
      return { ok: !this.error, updated: n, error: this.error };
    } finally { this.running = false; if (this.again) { this.again = false; this._soon(); } }
  }

  async _push(id, row, system, force) {
    const hook = this.hookFor(id); let rec = this.msgs[id];
    if (rec && rec.hook !== hook) { await this._delete(rec).catch(() => {}); delete this.msgs[id]; rec = null; }
    if (!rec) rec = this.msgs[id] = { hook, id: '', channel: '' };
    if (!rec.channel) { const r = await this.discord.enqueue(hook, undefined, 'GET'); if (r.ok && r.json && r.json.channel_id) rec.channel = String(r.json.channel_id); }
    const body = render(row, system, { channelId: rec.channel, crashed: this.crashed.has(id), now: this.now() });
    const hash = hashOf(body); const prev = this.last.get(id);
    if (!force && rec.id && prev && prev.hash === hash) { this.last.set(id, { hash, at: this.now() }); return false; }   // nothing changed: no edit
    const base = hook.replace(/\?.*$/, '').replace(/\/$/, '');
    if (rec.id) {
      const r = await this.discord.enqueue(`${base}/messages/${rec.id}`, body, 'PATCH');
      if (r.ok) { this.last.set(id, { hash, at: this.now() }); return true; }
      if (r.status !== 404) { this.error = `Discord answered ${r.status || r.error}`; return false; }
      rec.id = '';   // the message was deleted: post a new one below
    }
    const r = await this.discord.enqueue(`${base}?wait=true`, body, 'POST');
    if (r.ok && r.json && r.json.id) { rec.id = String(r.json.id); if (r.json.channel_id) rec.channel = String(r.json.channel_id); this._save(); this.last.set(id, { hash, at: this.now() }); return true; }
    this.error = `Discord answered ${r.status || r.error}`; return false;
  }
  async _delete(rec) { if (rec && rec.id && rec.hook) await this.discord.enqueue(`${rec.hook.replace(/\?.*$/, '').replace(/\/$/, '')}/messages/${rec.id}`, undefined, 'DELETE'); }
  /** Delete a server's board message and forget it. */
  async remove(id) {
    id = String(id); const rec = this.msgs[id]; if (!rec) return;
    delete this.msgs[id]; this.last.delete(id); this._save();
    if (this.discord) await this._delete(rec);
  }

  /** For Settings: what the board shows. */
  info() {
    const boards = Object.entries(this.msgs).filter(([, r]) => r.id).map(([id, r]) => ({ id, channel: r.channel || '' }));
    return { enabled: this.cfg.enabled === true, boards, error: this.error };
  }
  /** "Post / refresh now" button. */
  async refresh() { this.last.clear(); const r = await this.sync(true); return { ...r, ...this.info() }; }
}

module.exports = { DiscordStatus, render, hashOf, statusOf, uptime };
