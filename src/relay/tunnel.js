'use strict';
// One connected agent: turns client HTTP requests / WebSockets into frames on the agent socket and routes the answers back.
const crypto = require('crypto');
const P = require('./protocol');

const rid = () => crypto.randomBytes(8).toString('hex');

class Tunnel {
  /** @param ws the agent WebSocket (already authenticated)  @param {{id:string,limits:object,usage:object,now?:()=>number}} meta */
  constructor(ws, meta) {
    this.ws = ws; this.id = meta.id; this.limits = meta.limits; this.usage = meta.usage; this.now = meta.now || Date.now;
    this.pending = new Map();   // rid -> { res, timer }
    this.sockets = new Map();   // sid -> client ws
    this.alive = true;
    ws.on('message', (data, isBinary) => { if (!isBinary) this._frame(data.toString('utf8')); });
    ws.on('close', () => this.close());
    ws.on('error', () => {});
  }
  get online() { return this.alive && this.ws.readyState === 1; }
  _send(o) { try { this.ws.send(JSON.stringify(o)); return true; } catch { return false; } }

  /** Forward one HTTP request. Resolves { status, headers, body:Buffer } or rejects with { status, message }. */
  request({ method, path, headers, body }) {
    return new Promise((resolve, reject) => {
      if (!this.online) return reject(Object.assign(new Error('Agent offline'), { status: 502 }));
      const id = rid();
      const timer = setTimeout(() => { this.pending.delete(id); reject(Object.assign(new Error('Agent timed out'), { status: 504 })); }, P.REQ_TIMEOUT_MS);
      this.pending.set(id, { resolve, reject, timer });
      this.usage.bytes += body ? body.length : 0;
      if (!this._send({ t: 'req', rid: id, method, path, headers, body: P.b64(body || Buffer.alloc(0)) })) { clearTimeout(timer); this.pending.delete(id); reject(Object.assign(new Error('Agent offline'), { status: 502 })); }
    });
  }

  /** Open a WebSocket to the app through the tunnel; `client` is the browser-side ws. Resolves when the app accepted it. */
  openSocket(client, { path, headers }) {
    return new Promise((resolve, reject) => {
      if (!this.online) return reject(Object.assign(new Error('Agent offline'), { status: 502 }));
      const sid = rid();
      const timer = setTimeout(() => { this.pending.delete('ws:' + sid); reject(Object.assign(new Error('Agent timed out'), { status: 504 })); }, 15000);
      this.pending.set('ws:' + sid, { resolve: () => { this.sockets.set(sid, client); resolve(sid); }, reject, timer });
      this._send({ t: 'wsopen', sid, path, headers });
    });
  }
  socketSend(sid, data, bin) { if (!this.sockets.has(sid)) return; this.usage.bytes += data.length; this._send({ t: 'wsmsg', sid, data: P.b64(data), bin: !!bin }); }
  socketClose(sid, code) { if (this.sockets.delete(sid)) this._send({ t: 'wsclose', sid, code: code || 1000 }); }

  _frame(text) {
    let f; try { f = JSON.parse(text); } catch { return; }
    if (!f || typeof f.t !== 'string') return;
    if (f.t === 'res' || f.t === 'err') {
      const p = this.pending.get(f.rid); if (!p) return;
      this.pending.delete(f.rid); clearTimeout(p.timer);
      if (f.t === 'err') return p.reject(Object.assign(new Error(String(f.message || 'Agent error')), { status: Number(f.status) || 502 }));
      const body = P.unb64(f.body); this.usage.bytes += body.length;
      return p.resolve({ status: Number(f.status) || 502, headers: P.pick(f.headers, P.RES_HEADERS), body });
    }
    if (f.t === 'wsopened' || f.t === 'wsfail') {
      const p = this.pending.get('ws:' + f.sid); if (!p) return;
      this.pending.delete('ws:' + f.sid); clearTimeout(p.timer);
      return f.t === 'wsopened' ? p.resolve() : p.reject(Object.assign(new Error('Refused'), { status: Number(f.status) || 502 }));
    }
    if (f.t === 'wsmsg') { const c = this.sockets.get(f.sid); if (c && c.readyState === 1) { const d = P.unb64(f.data); this.usage.bytes += d.length; try { c.send(f.bin ? d : d.toString('utf8'), { binary: !!f.bin }); } catch { /* closing */ } } return; }
    if (f.t === 'wsclose') { const c = this.sockets.get(f.sid); this.sockets.delete(f.sid); if (c) { try { c.close(Number(f.code) >= 1000 && Number(f.code) < 5000 && Number(f.code) !== 1005 && Number(f.code) !== 1006 ? Number(f.code) : 1000); } catch { /* ignore */ } } }
  }

  close(code = 1001) {
    if (!this.alive) return; this.alive = false;
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(Object.assign(new Error('Agent disconnected'), { status: 502 })); }
    this.pending.clear();
    for (const c of this.sockets.values()) { try { c.close(1012, 'Agent disconnected'); } catch { /* ignore */ } }
    this.sockets.clear();
    try { this.ws.close(code); } catch { /* ignore */ }
  }
}

module.exports = { Tunnel };
