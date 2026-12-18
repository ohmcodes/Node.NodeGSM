'use strict';
// Relay agent: keeps ONE outbound WebSocket to the relay (no inbound port needed) and forwards the tunnelled HTTP requests and
// WebSockets to this app's own local web server, which still does all authentication. Used by the desktop app and the headless server.
const http = require('http');
const https = require('https');
const WebSocket = require('ws');
const P = require('../../relay/src/protocol');

const MIN_BACKOFF = 1000; const MAX_BACKOFF = 60000; const WATCHDOG_MS = 75000;

/** https://host[:port][/path] -> wss://host[:port]/agent (http -> ws for local testing). */
function agentUrl(base) {
  const u = new URL(base); u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
  u.pathname = (u.pathname.replace(/\/+$/, '')) + '/agent'; u.search = ''; u.hash = '';
  return u.toString();
}
/** Public address of this install on the relay. */
const publicUrl = (base, id) => `${String(base).replace(/\/+$/, '')}/r/${id}/`;

/** Redeem an invite code at a public relay. Resolves { id, secret }. */
function enroll(base, code, name = 'NodeGSM') {
  return new Promise((resolve, reject) => {
    let u; try { u = new URL(String(base).replace(/\/+$/, '') + '/enroll'); } catch { return reject(new Error('Invalid relay address')); }
    const body = JSON.stringify({ code: String(code || '').trim(), name });
    const lib = u.protocol === 'http:' ? http : https;
    const req = lib.request({ protocol: u.protocol, hostname: u.hostname, port: u.port || undefined, path: u.pathname, method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), 'User-Agent': 'NodeGSM' }, timeout: 15000 }, (res) => {
      let d = ''; res.setEncoding('utf8'); res.on('data', (c) => { if (d.length < 8192) d += c; });
      res.on('end', () => { let j = {}; try { j = JSON.parse(d); } catch { /* not json */ } if (res.statusCode === 200 && j.ok && j.id && j.secret) resolve({ id: j.id, secret: j.secret }); else reject(new Error(j.error || `The relay refused (HTTP ${res.statusCode}). Is it in public mode?`)); });
    });
    req.on('timeout', () => req.destroy(new Error('The relay did not answer'))); req.on('error', (e) => reject(new Error(`Cannot reach the relay: ${e.message}`)));
    req.end(body);
  });
}

class RelayAgent {
  /** @param {{url:string,id:string,secret:string,target:{host:string,port:number},hasOwner?:()=>boolean,now?:()=>number}} o */
  constructor(o) {
    this.o = o; this.target = o.target; this.state = 'off'; this.error = ''; this.ws = null; this.timer = null; this.dog = null; this.delay = MIN_BACKOFF; this.stopped = true;
    this.local = new Map();   // sid -> local WebSocket
  }
  status() { return { state: this.state, error: this.error, url: publicUrl(this.o.url, this.o.id) }; }
  _set(state, error = '') { this.state = state; this.error = error; }

  start() { this.stopped = false; this._connect(); }
  stop() {
    this.stopped = true; clearTimeout(this.timer); clearTimeout(this.dog);
    if (this.ws) { try { this.ws.removeAllListeners(); this.ws.on('error', () => {}); this.ws.close(1000); } catch { /* ignore */ } }
    this.ws = null; for (const l of this.local.values()) { try { l.close(); } catch { /* ignore */ } } this.local.clear(); this._set('off');
  }
  _retry() {
    if (this.stopped) return;
    clearTimeout(this.timer); const d = this.delay; this.delay = Math.min(this.delay * 2, MAX_BACKOFF);
    this.timer = setTimeout(() => this._connect(), d); this.timer.unref && this.timer.unref();
  }
  _watch() { clearTimeout(this.dog); this.dog = setTimeout(() => { if (this.ws) try { this.ws.terminate(); } catch { /* ignore */ } }, WATCHDOG_MS); this.dog.unref && this.dog.unref(); }

  _connect() {
    if (this.stopped) return;
    if (this.o.hasOwner && !this.o.hasOwner()) { this._set('error', 'Create an owner account first (Web access > Accounts); the relay connects after that.'); return this._retry(); }
    let url; try { url = agentUrl(this.o.url); } catch { this._set('error', 'Invalid relay address'); return; }
    this._set('connecting');
    const ws = new WebSocket(url, { handshakeTimeout: 15000, maxPayload: P.MAX_FRAME, headers: { 'User-Agent': 'NodeGSM' } });
    this.ws = ws;
    ws.on('open', () => { ws.send(JSON.stringify(P.hello(this.o.id, this.o.secret, (this.o.now || Date.now)()))); this._watch(); });
    ws.on('ping', () => this._watch());
    ws.on('message', (data, isBinary) => { if (!isBinary) this._frame(ws, data.toString('utf8')); });
    ws.on('close', (code) => {
      if (this.ws !== ws) return;
      this.ws = null; clearTimeout(this.dog);
      for (const l of this.local.values()) { try { l.close(); } catch { /* ignore */ } } this.local.clear();
      if (this.stopped) return;
      if (code === 4401) this._set('error', 'The relay refused the id / secret (wrong, revoked or suspended).');
      else if (code === 4409) this._set('error', 'Another NodeGSM is using the same relay id.');
      else this._set('connecting', this.error && this.state === 'error' ? this.error : '');
      this._retry();
    });
    ws.on('error', (e) => { if (this.ws === ws && this.state !== 'online') this._set('connecting', e && e.message ? e.message : ''); });
  }

  _send(ws, o) { try { if (ws.readyState === 1) ws.send(JSON.stringify(o)); } catch { /* closing */ } }

  _frame(ws, text) {
    let f; try { f = JSON.parse(text); } catch { return; }
    if (!f) return;
    if (f.t === 'ok') { this.delay = MIN_BACKOFF; this._set('online'); return; }
    if (f.t === 'req') return this._http(ws, f);
    if (f.t === 'wsopen') return this._wsOpen(ws, f);
    if (f.t === 'wsmsg') { const l = this.local.get(f.sid); if (l && l.readyState === 1) { try { const d = P.unb64(f.data); l.send(f.bin ? d : d.toString('utf8'), { binary: !!f.bin }); } catch { /* closing */ } } return; }
    if (f.t === 'wsclose') { const l = this.local.get(f.sid); this.local.delete(f.sid); if (l) { try { l.close(); } catch { /* ignore */ } } }
  }

  _http(ws, f) {
    const headers = P.pickReq(f.headers);
    const body = P.unb64(f.body);
    if (body.length) headers['content-length'] = String(body.length);
    const done = (o) => this._send(ws, o);
    const req = http.request({ host: this.target.host, port: this.target.port, method: String(f.method || 'GET'), path: String(f.path || '/'), headers, timeout: 55000 }, (res) => {
      const chunks = []; let n = 0; let over = false;
      res.on('data', (c) => { n += c.length; if (n > P.MAX_RES) { over = true; res.destroy(); return; } chunks.push(c); });
      res.on('end', () => { if (over) return done({ t: 'err', rid: f.rid, status: 502, message: 'Response too large for the relay' }); done({ t: 'res', rid: f.rid, status: res.statusCode, headers: P.pick(res.headers, P.RES_HEADERS), body: P.b64(Buffer.concat(chunks)) }); });
      res.on('error', () => done({ t: 'err', rid: f.rid, status: 502, message: 'Local server error' }));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', () => done({ t: 'err', rid: f.rid, status: 502, message: 'Local server not reachable' }));
    req.end(body);
  }

  _wsOpen(ws, f) {
    const headers = P.pickReq(f.headers);
    const protocols = String(headers['sec-websocket-protocol'] || '').split(',').map((x) => x.trim()).filter(Boolean); delete headers['sec-websocket-protocol'];   // a client must pass sub-protocols as an argument
    const l = new WebSocket(`ws://${this.target.host.includes(':') ? `[${this.target.host}]` : this.target.host}:${this.target.port}${String(f.path || '/ws')}`, protocols, { headers, maxPayload: 8 * 1024 * 1024 });
    let opened = false;
    l.on('open', () => { opened = true; this.local.set(f.sid, l); this._send(ws, { t: 'wsopened', sid: f.sid }); });
    l.on('unexpected-response', (_req, res) => { this._send(ws, { t: 'wsfail', sid: f.sid, status: res.statusCode }); res.resume(); });
    l.on('message', (d, bin) => { const buf = Buffer.isBuffer(d) ? d : Buffer.from(d); this._send(ws, { t: 'wsmsg', sid: f.sid, data: P.b64(buf), bin: !!bin }); });
    l.on('close', (code) => { this.local.delete(f.sid); if (opened) this._send(ws, { t: 'wsclose', sid: f.sid, code }); });
    l.on('error', () => { if (!opened) this._send(ws, { t: 'wsfail', sid: f.sid, status: 502 }); });
  }
}

module.exports = { RelayAgent, enroll, agentUrl, publicUrl };
