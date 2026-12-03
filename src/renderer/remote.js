'use strict';
// Where the pages talk to. Served by a NodeGSM server (or relay) the pages and the API share one origin and everything is relative.
// In the separately hosted web build (npm run build:web sets STATIC to true) the pages live on another site (e.g. GitHub Pages):
// requests go cross-origin to the address saved on connect.html (a NodeGSM server or a relay /r/<id>/ address), and because the
// session cookie cannot travel cross-site the login returns a token that is sent as "Authorization: Session <token>" (and as a
// WebSocket sub-protocol). The token lives in sessionStorage only: closing the tab signs out.
(function () {
  var STATIC = false;
  var KEY = 'nodegsm.remote'; var TOK = 'nodegsm.token';
  function get(k, store) { try { return (store || localStorage).getItem(k) || ''; } catch (e) { return ''; } }
  function set(k, v, store) { try { if (v) (store || localStorage).setItem(k, v); else (store || localStorage).removeItem(k); } catch (e) { /* storage blocked */ } }

  /** Normalise what the user typed: https://host[:port][/r/<id>]/ ; http only for localhost / private networks is the user's call, but never a non-http scheme. */
  function clean(v) {
    try { var u = new URL(String(v || '').trim()); if (u.protocol !== 'https:' && u.protocol !== 'http:') return ''; u.search = ''; u.hash = ''; u.pathname = u.pathname.replace(/\/+$/, '') + '/'; return u.toString(); } catch (e) { return ''; }
  }
  var base = STATIC ? clean(get(KEY)) : '';

  var R = {
    isStatic: STATIC,
    base: base,
    clean: clean,
    saved: function () { return clean(get(KEY)); },
    save: function (v) { set(KEY, clean(v)); set(TOK, '', sessionStorage); },
    token: function () { return STATIC ? get(TOK, sessionStorage) : ''; },
    setToken: function (t) { set(TOK, t || '', sessionStorage); },
    /** Absolute URL of an API path ('api/x', 'login', 'auth/status', 'ws'). Relative when the pages are served by the server itself. */
    url: function (p) { return base ? base + p : p; },
    /** fetch() with the right credentials mode and the session token. */
    fetch: function (p, init) {
      init = init || {}; var h = Object.assign({}, init.headers);
      if (STATIC) { var t = R.token(); if (t) h.Authorization = 'Session ' + t; }
      return fetch(R.url(p), Object.assign({}, init, { headers: h, credentials: STATIC ? 'omit' : 'same-origin' }));
    },
    wsUrl: function () {
      if (!base) return (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + location.pathname.replace(/[^/]*$/, '') + 'ws';
      return base.replace(/^http/, 'ws') + 'ws';
    },
    wsProtocols: function () { var t = R.token(); return STATIC && t ? ['nodegsm.s.' + t] : undefined; },
    /** Static build with no server chosen yet: go to the connect page. */
    need: function () { if (STATIC && !base && !/connect\.html$/.test(location.pathname)) { location.replace('connect.html'); return true; } return false; },
  };
  window.ngsmRemote = R;
  R.need();
})();
