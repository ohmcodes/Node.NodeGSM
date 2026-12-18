'use strict';
// NodeGSM relay: agents (NodeGSM installs) connect OUT to /agent; browsers / the phone app open https://<relay>/r/<id>/ and the
// relay tunnels the requests to that agent. It never sees passwords stored anywhere and enforces no app permissions: the app does.
// Modes: private (you add agents with the CLI) | public (invite codes can be redeemed at POST /enroll). See docs/GUIDE-relay.md.
const fs = require('fs');
const path = require('path');
const http = require('http');
const { WebSocketServer } = require('ws');
const { RateLimiter } = require('./limiter');
const { AgentStore } = require('./agents');
const { Tunnel } = require('./tunnel');
const P = require('./protocol');

const json = (res, code, obj, headers = {}) => {
  const b = Buffer.from(JSON.stringify(obj));
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': b.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers });
  res.end(b);
};
const PUBLIC_DIR = path.join(__dirname, 'public');
const PAGES = { '/': ['index.html', 'text/html; charset=utf-8'], '/relay.js': ['relay.js', 'text/javascript; charset=utf-8'], '/relay.css': ['relay.css', 'text/css; charset=utf-8'] };
const ROUTE = /^\/r\/([a-f0-9]{16,64})(\/.*)?$/;
const day = (t) => Math.floor(t / 86400000);

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    if (parseInt(req.headers['content-length'] || '0', 10) > limit) { req.resume(); return reject(Object.assign(new Error('Request body too large'), { status: 413 })); }
    const chunks = []; let n = 0; let dead = false;
    req.on('data', (c) => { if (dead) return; n += c.length; if (n > limit) { dead = true; reject(Object.assign(new Error('Request body too large'), { status: 413 })); req.resume(); return; } chunks.push(c); });
    req.on('end', () => { if (!dead) resolve(Buffer.concat(chunks)); });
    req.on('error', (e) => { if (!dead) reject(e); });
  });
}

/**
 * opts: { dataDir, host, port, mode ('private'|'public'), trustProxy, limits, ipReqPerMin, now }
 * Resolves { server, store, tunnels, port, close() }.
 */
async function startRelay(opts = {}) {
  const now = opts.now || Date.now;
  const store = opts.store || new AgentStore(opts.dataDir, { limits: opts.limits, now });
  const mode = opts.mode === 'public' ? 'public' : 'private';
  const trustProxy = !!opts.trustProxy;
  const webUi = opts.webUi === true;       // front page at / (enter an agent id); off = a plain text line
  const tunnels = new Map();            // id -> Tunnel
  const usage = new Map();              // id -> { day, bytes, reqs:[timestamps] }
  const nonces = new Map();             // nonce -> ts (replay guard for agent hellos)
  const enrolLimiter = new RateLimiter({ maxFailures: 5, windowMs: 15 * 60 * 1000, lockMs: 15 * 60 * 1000, now });
  const agentLimiter = new RateLimiter({ maxFailures: 10, windowMs: 10 * 60 * 1000, lockMs: 10 * 60 * 1000, now });
  const ipHits = new Map();             // ip -> [timestamps] (flood guard in front of everything)
  const ipLimit = Number(opts.ipReqPerMin) > 0 ? Number(opts.ipReqPerMin) : 1200;

  const ipOf = (req) => {
    if (trustProxy) { const x = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim(); if (x) return x; }
    return String(req.socket.remoteAddress || '?').replace(/^::ffff:/, '');
  };
  const protoOf = (req) => (req.socket.encrypted ? 'https' : trustProxy ? (String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() || 'http') : 'http');
  const flood = (ip) => {
    const t = now(); const a = (ipHits.get(ip) || []).filter((x) => t - x < 60000); a.push(t); ipHits.set(ip, a);
    if (ipHits.size > 20000) for (const [k, v] of ipHits) if (!v.length || t - v[v.length - 1] > 60000) ipHits.delete(k);
    return a.length > ipLimit;
  };
  const usageOf = (id) => {
    const d = day(now()); let u = usage.get(id);
    if (!u || u.day !== d) { u = { day: d, bytes: 0, reqs: [] }; usage.set(id, u); }
    return u;
  };
  /** Per-agent limits; returns an error { status, message } or null. */
  const check = (id, lim, u, isDownload) => {
    const t = now(); u.reqs = u.reqs.filter((x) => t - x < 60000);
    if (u.reqs.length >= lim.reqPerMin) return { status: 429, message: 'Too many requests for this server' };
    if (u.bytes >= lim.bytesPerDay) return { status: 429, message: 'Daily traffic limit reached for this server' };
    if (isDownload && !lim.allowDownloads) return { status: 403, message: 'Downloads are disabled over the relay' };
    u.reqs.push(t); return null;
  };
  const offline = (res) => json(res, 502, { ok: false, error: 'This NodeGSM is not connected to the relay' });
  const tunnelFor = (id) => { const a = store.get(id); const tn = tunnels.get(id); return a && !a.suspended && tn && tn.online ? tn : null; };

  /** Headers for the app: the allow-list of the client's headers, Host kept as the browser sent it (the app's CSRF / CSP checks use it). */
  const forwardHeaders = (req) => ({ ...P.pickReq(req.headers), host: req.headers.host || 'localhost', 'x-forwarded-for': ipOf(req), 'x-forwarded-proto': protoOf(req) });
  /** Relay-side fix-ups of the app's response: cookies scoped to this agent's prefix, absolute redirects prefixed. */
  const fixResponse = (headers, prefix) => {
    const h = { ...headers };
    if (h['set-cookie']) h['set-cookie'] = [].concat(h['set-cookie']).map((c) => String(c).replace(/;\s*Path=\/(?=;|$)/i, `; Path=${prefix}/`));
    if (typeof h.location === 'string' && h.location.startsWith('/') && !h.location.startsWith('//')) h.location = prefix + h.location;
    return h;
  };

  async function handle(req, res) {
    const ip = ipOf(req);
    if (flood(ip)) return json(res, 429, { ok: false, error: 'Too many requests' }, { 'Retry-After': '60' });
    const url = new URL(req.url, 'http://x'); const pathname = url.pathname;
    if (pathname === '/healthz') return json(res, 200, { ok: true, mode, agents: tunnels.size });
    if (webUi && PAGES[pathname] && (req.method === 'GET' || req.method === 'HEAD')) {
      const [file, type] = PAGES[pathname]; const data = fs.readFileSync(path.join(PUBLIC_DIR, file));
      res.writeHead(200, { 'Content-Type': type, 'Content-Length': data.length, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'self'; style-src 'self'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'" });
      return res.end(req.method === 'HEAD' ? undefined : data);
    }
    if (pathname === '/' && req.method === 'GET') { res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('NodeGSM relay\n'); }

    if (pathname === '/enroll' && req.method === 'POST') {
      const wait = enrolLimiter.retryAfter(ip); if (wait) return json(res, 429, { ok: false, error: 'Too many attempts' }, { 'Retry-After': String(wait) });
      if (mode !== 'public') return json(res, 404, { ok: false, error: 'Not found' });
      let body; try { body = JSON.parse((await readBody(req, 2048)).toString('utf8')); } catch { return json(res, 400, { ok: false, error: 'Invalid JSON' }); }
      try { const r = store.redeem(String(body && body.code || ''), body && body.name); enrolLimiter.success(ip); return json(res, 200, { ok: true, id: r.id, secret: r.secret }); }
      catch (e) { enrolLimiter.fail(ip); return json(res, e.status || 400, { ok: false, error: e.message }); }
    }

    const m = ROUTE.exec(pathname);
    if (!m) return json(res, 404, { ok: false, error: 'Not found' });
    const id = m[1]; const rest = m[2];
    if (!rest) { res.writeHead(302, { Location: `/r/${id}/${url.search}` }); return res.end(); }
    const tn = tunnelFor(id); if (!tn) return offline(res);
    const lim = store.limitsOf(id); const u = usageOf(id);
    const err = check(id, lim, u, rest.startsWith('/download/'));
    if (err) return json(res, err.status, { ok: false, error: err.message }, { 'Retry-After': '60' });
    let body = Buffer.alloc(0);
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      try { body = await readBody(req, Math.min(P.MAX_BODY, lim.maxBody || P.MAX_BODY)); } catch (e) { return json(res, e.status || 400, { ok: false, error: e.message }); }
    }
    tn.usage = u;
    try {
      const r = await tn.request({ method: req.method, path: rest + url.search, headers: forwardHeaders(req), body });
      const headers = fixResponse(r.headers, `/r/${id}`);
      delete headers['content-length'];
      res.writeHead(r.status, { ...headers, 'Content-Length': r.body.length, 'X-Content-Type-Options': 'nosniff' });
      res.end(req.method === 'HEAD' ? undefined : r.body);
    } catch (e) { if (!res.headersSent) json(res, e.status || 502, { ok: false, error: e.status === 504 ? 'The NodeGSM did not answer in time' : 'This NodeGSM is not connected to the relay' }); }
  }

  const server = http.createServer((req, res) => { handle(req, res).catch(() => { if (!res.headersSent) json(res, 500, { ok: false, error: 'Internal error' }); else res.destroy(); }); });
  server.requestTimeout = 120000; server.headersTimeout = 20000;

  const agentWss = new WebSocketServer({ noServer: true, maxPayload: P.MAX_FRAME });
  const clientWss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024, handleProtocols: (protocols) => [...protocols].find((p) => p.startsWith('nodegsm.s.')) || false });
  const reject = (socket, code, text) => { try { socket.write(`HTTP/1.1 ${code} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`); } catch { /* gone */ } socket.destroy(); };

  server.on('upgrade', (req, socket, head) => {
    const ip = ipOf(req); const pathname = new URL(req.url, 'http://x').pathname;
    if (flood(ip)) return reject(socket, 429, 'Too Many Requests');
    if (pathname === '/agent') {
      const wait = agentLimiter.retryAfter(ip); if (wait) return reject(socket, 429, 'Too Many Requests');
      return agentWss.handleUpgrade(req, socket, head, (ws) => onAgent(ws, ip));
    }
    const m = /^\/r\/([a-f0-9]{16,64})\/ws$/.exec(pathname);
    if (!m) return reject(socket, 404, 'Not Found');
    const tn = tunnelFor(m[1]); if (!tn) return reject(socket, 502, 'Bad Gateway');
    const lim = store.limitsOf(m[1]); if (tn.sockets.size >= lim.maxClients) return reject(socket, 503, 'Service Unavailable');
    const u = usageOf(m[1]); const err = check(m[1], lim, u, false); if (err) return reject(socket, err.status, 'Limit');
    tn.usage = u;
    clientWss.handleUpgrade(req, socket, head, (ws) => onClient(ws, tn, req));
  });

  function onAgent(ws, ip) {
    let done = false;
    ws.isAlive = true; ws.on('pong', () => { ws.isAlive = true; });
    const timer = setTimeout(() => { if (!done) ws.close(4401, 'hello timeout'); }, 10000);
    ws.once('message', (data) => {
      clearTimeout(timer); done = true;
      let h; try { h = JSON.parse(data.toString('utf8')); } catch { return ws.close(4401, 'bad hello'); }
      const a = h && store.get(String(h.id));
      const t = now();
      for (const [k, v] of nonces) if (t - v > 2 * P.MAX_SKEW_MS) nonces.delete(k);
      if (!a || a.suspended || nonces.has(h.nonce) || !P.verifyHello(h, a.key, t)) { agentLimiter.fail(ip); return ws.close(4401, 'unauthorized'); }
      agentLimiter.success(ip); nonces.set(h.nonce, t);
      const old = tunnels.get(a.id); if (old) old.close(4409);
      const tn = new Tunnel(ws, { id: a.id, limits: store.limitsOf(a.id), usage: usageOf(a.id), now });
      tunnels.set(a.id, tn);
      ws.on('close', () => { if (tunnels.get(a.id) === tn) tunnels.delete(a.id); });
      ws.send(JSON.stringify({ t: 'ok', id: a.id }));
    });
    ws.on('error', () => {});
  }

  function onClient(ws, tn, req) {
    let sid = null; let closed = false; const early = [];
    ws.on('message', (d, bin) => { const buf = Buffer.isBuffer(d) ? d : Buffer.from(d); if (sid) tn.socketSend(sid, buf, bin); else if (early.length < 16) early.push([buf, bin]); });
    ws.on('close', () => { closed = true; if (sid) tn.socketClose(sid); });
    ws.on('error', () => {});
    tn.openSocket(ws, { path: '/ws', headers: forwardHeaders(req) }).then((s) => {
      if (closed) { tn.socketClose(s); return; }
      sid = s; for (const [b, bin] of early) tn.socketSend(sid, b, bin);
    }).catch((e) => { try { ws.close(e.status === 401 ? 4401 : e.status === 403 ? 4403 : 1011, 'refused'); } catch { /* ignore */ } });
  }

  const beat = setInterval(() => {
    for (const tn of tunnels.values()) {
      if (!tn.alive) continue;
      if (tn.ws.isAlive === false) { tn.close(); continue; }
      tn.ws.isAlive = false; try { tn.ws.ping(); } catch { /* closing */ }
    }
    store.sweepInvites();
  }, 30000);
  beat.unref();

  await new Promise((resolve, reject2) => { server.once('error', reject2); server.listen(Number(opts.port) >= 0 ? Number(opts.port) : 8740, opts.host || '127.0.0.1', resolve); });
  const close = async () => {
    clearInterval(beat);
    for (const tn of tunnels.values()) tn.close();
    for (const ws of clientWss.clients) { try { ws.terminate(); } catch { /* ignore */ } }
    await new Promise((r) => { server.close(() => r()); if (server.closeAllConnections) server.closeAllConnections(); });
  };
  return { server, store, tunnels, mode, webUi, port: server.address().port, close };
}

module.exports = { startRelay };
