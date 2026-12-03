# Handoff: relay, APK access and Discord status board

Written 2026-12-02. Plan file (approved): `C:\Users\ohmco\.claude\plans\on-this-project-please-reactive-gizmo.md`. This file is self-contained; a new session can continue from it.

## Status
| Item | State |
|---|---|
| Investigation of web hosting / settings / tests / docs | done |
| Relay server `src/relay` (protocol, agents, tunnel, server, CLI) | DONE, tested in `test/smoke.js` |
| App-side relay agent + Settings (`relay` key, toggle, UI, headless env) | DONE, tested (UI not clicked through in the real Electron window) |
| Prefix-aware web UI (relative URLs) | DONE |
| Mobile: responsive CSS + PWA | DONE (layout not checked on a real phone) |
| Mobile: `mobile/` Capacitor shell | Debug APK BUILDS locally (JDK 17 at C:Javajdk-17.0.21+9 (or 21) + Android SDK; JDK 25 fails with Gradle 8.2.1); `mobile/android/` generated; no GitHub workflow (user does not want one); not installed on a phone yet |
| Hosted web build (`npm run build:web` -> `dist-web/`, `src/renderer/remote.js`, `connect.html`): CORS allow-list (`web.allowedOrigins`, `--allow-origin`, `NODEGSM_ALLOWED_ORIGINS`), `Authorization: Session` token + ws sub-protocol, relay passthrough | DONE, tested through the relay; NOT tried on a real static host / phone |
| Relay front page (`RELAY_WEB=1`) | DONE, tested |
| Docker / .env.example / docs / CHANGELOG / GUIDELINES | DONE |
| Discord live status board (`src/main/services/discordStatus.js`, Discord view card, per-server toggle) | DONE, tested against a fake Discord server; NOT tried against the real Discord API |

`npm test` passes (2026-12-02). Nothing is committed. Open items: real-device check of the APK and mobile layout, end-to-end click-through of Settings > Relay and the Discord board UI in the real Electron window, a real Discord webhook test, E2E encryption (phase 2), static-asset cache at the relay (not done), docs/TESTING-CHECKLIST.md entries for relay + board (not added).

## What exists today (verified)
- The Electron app hosts the web UI via `src/server/headless.js` (`startServer`), started by `applyWeb()` in `src/main/main.js:72` when `settings.web.enabled`. Default is off, bound to 127.0.0.1:8730. Accounts, 2FA, passkeys, roles and per-server scopes are in `src/server/webAccess.js`, `users.js`, `scope.js`.
- Headless/Docker: `node src/server/headless.js` (env `NODEGSM_*`).
- There is NO mobile app, APK, relay, tunnel or outbound connection. `.env.example` and `docs/GUIDELINES.md` and `CHANGELOG.md` are missing (CLAUDE.md wants them). `docker-compose.example.yml` is not named `docker-compose.yaml`.
- Settings: `src/main/settings.js` (`DEFAULTS` line 9, `sanitize` line 215: unknown keys are dropped), saved by `ServerManager.saveSettings` (`src/main/serverManager.js:59`, nested groups merged key-wise for `ui, headerStats, discord, logging`), `api.js` `publicSettings` / `saveSettings` (~line 159). UI for web access: `src/renderer/webAccessView.js` (`waPaint`, `waWire`).
- Tests: single `test/smoke.js` (plain assert, `npm test`). Plugins come from sibling `..\Node.NodeGSM.Catalogue\plugins`.

## Goal 1: Relay (approved design)
User objectives: (1) Electron can still host the web version; (2) Electron can choose to connect to a relay or not (independent toggle); (3) APK can connect directly to Electron when the port is forwarded; (4) APK can connect through the relay; (5) browser can connect directly; (6) browser can connect through the relay. The relay runs on the user's own server for personal use, and can also be offered to other users as a shared service (multi-tenant, `RELAY_MODE=public`).

Decisions: dumb pipe (relay authenticates agents and routes only; the app keeps login/2FA/roles/scopes); outbound-only from the app; code in this repo under `src/relay`; self-hosted Node relay (not GitHub Pages: it cannot run WebSockets or server code). Passkeys and 2FA keep working because the browser talks to the app's own auth through the tunnel.

### Tunnel protocol (WebSocket `/agent` on the relay)
- Agent hello: `{t:'hello', id, ts, nonce, sig}` where `sig = HMAC-SHA256(key, id:ts:nonce)` and `key = sha256(secret)` (hex). The relay stores only `key`, never the secret. Accept ts within +/-60 s, reject reused nonces. Bad auth closes with 4401. A new connection for the same id replaces the old (4409).
- Relay -> agent: `{t:'req', rid, method, path, headers, body(b64)}`, `{t:'wsopen', sid, path, headers}`, `{t:'wsmsg', sid, data(b64), bin}`, `{t:'wsclose', sid, code}`.
- Agent -> relay: `{t:'res', rid, status, headers, body(b64)}`, `{t:'err', rid, status, message}`, `{t:'wsopened', sid}`, `{t:'wsfail', sid, status}`, `wsmsg`, `wsclose`.
- Request timeout 60 s -> 504; response cap ~16 MB; request body cap 4 MB; ws frame cap 24 MB on the agent socket; relay pings every 30 s.
- Agent forwards to its own local server (`127.0.0.1:<port>`, or the configured bind host when it is a specific non-loopback IP).

### Routing and header rules (decided)
- Public URL: `https://relay/r/<id>/...`; `/r/<id>` redirects to `/r/<id>/`. Unknown or offline agent returns the same 502 page (no id enumeration).
- Relay does NOT rewrite `Host` or `Origin`: forward the client's `Host` and `Origin` unchanged so the app's `sameOrigin` check (headless.js:129) and CSP pass. When the relay sits behind nginx it must keep `proxy_set_header Host $host`. Set `X-Forwarded-For` (real client IP; only trust an incoming XFF when `RELAY_TRUST_PROXY=1`) and `X-Forwarded-Proto`.
- Header allow-list both ways. Never forward `Authorization` (the app rejects the shared bearer token over a proxy anyway: `bearerAllowed`, headless.js:112, requires no proxy headers).
- Relay rewrites response `Set-Cookie ... Path=/` to `Path=/r/<id>/` so tenants sharing one relay hostname do not overwrite each other's `nodegsm_session` cookie. Defensively prefix any absolute `Location`.
- App needs a new `startServer` option (e.g. `relayLoopback: true`): trust `X-Forwarded-For` only when the socket is loopback, so relay clients get separate rate-limit buckets and nobody on the LAN can spoof XFF.
- Prefix-aware UI: use RELATIVE URLs (pages are all at the root, so relative works both directly and under `/r/<id>/`): `fetch('api/' + name)`, `login`, `setup`, `logout`, `auth/status`, redirects `Location: login.html` / `account.html`, `assets/logo.svg`, `account.html` link, WebSocket URL = host + dirname(pathname) + `ws`. Files: `src/renderer/transport-web.js`, `login.js`, `account.js`, `login.html`, `account.html`, `webAccessView.js:53`, `src/server/headless.js` redirects (lines ~219, 223) and `/auth/status`. `index.html:7` favicon uses `../../assets/...` (minor; fix or ignore).

### Relay server layout (`src/relay/`)
`index.js` (tiny entry + CLI: `add-agent <name>`, `invite`, `suspend <id>`, `revoke <id>`, `list`), `config.js` (env: `RELAY_PORT`, `RELAY_DATA`, `RELAY_MODE=private|public`, `RELAY_TRUST_PROXY`, limits), `agents.js` (store `<data>/agents.json`, invites `<data>/invites.json`), `tunnel.js` (per-agent connection, pending requests, ws sessions), `proxy.js` (HTTP + upgrade handlers; `/healthz`; `POST /enroll {code,name}` -> `{id,secret}`, only in public mode or when an invite exists). Reuse `RateLimiter` from `src/server/auth.js:90`. Per-agent limits (configurable): concurrent clients, requests/min, bytes/day, max body, `/download/backup` blocked over the relay by default. Request logging without bodies/headers. TLS via nginx/Caddy (like `deploy/nginx.conf.example`).

### App side
- `src/main/relayAgent.js`: outbound client with reconnect/backoff (1 s -> 60 s), watchdog on missed pings, `status()` -> `{state:'off|connecting|online|error', error, url}`; also `enroll(url, code, name)` helper.
- Settings `relay: {enabled:false, url:'', id:'', secret:''}`: add to `DEFAULTS`, `sanitizeRelay` (https/wss only, http/ws allowed for localhost/127.0.0.1 for tests; id hex 16-64; secret `[A-Za-z0-9_-]{16,128}`), a `sanitize` branch, and add `relay` to the key-wise merge list in `saveSettings` so an unchanged secret is kept. `publicSettings` must hide `secret` (send `hasSecret`). Web `saveSettings` must strip `relay` (like `web`, headless.js:195).
- `main.js applyWeb()`: start the local server when `web.enabled || relay.enabled`. Relay-only: bind 127.0.0.1 on an ephemeral port; `webState.running` still reflects only `web.enabled`. Do not connect the relay until an owner account exists. Re-run `applyWeb()` when `settings.relay` changes (the `saveSettings` handler at main.js:137 currently compares only `web`). Add IPC handlers `relayStatus` and `relayEnroll` (desktop only, NOT in the web API table); extend `webServerStatus` with relay status.
- Headless: env `NODEGSM_RELAY_URL`, `NODEGSM_RELAY_ID`, `NODEGSM_RELAY_SECRET` (and flags) start the agent so a dev server / Docker instance can join.
- UI: a "Relay" block in `webAccessView.js` independent of the "Allow access from a web browser" switch: toggle, relay URL, invite code / enroll button, id, secret, live status (poll `relayStatus` while Settings is open), copy the public `https://relay/r/<id>/` link, plain-language privacy note (the relay operator terminates TLS and can technically see traffic; passkeys/2FA still protect accounts; end-to-end encryption is phase 2).

### Mobile
- Phase 1: viewport meta in `index.html` (only `login.html` and `account.html` have it today), responsive CSS in `src/renderer/styles.css` (few `@media` rules), PWA `manifest.webmanifest` + minimal service worker + icons (add to the static whitelist in headless.js `resolveStatic`/`MIME` and `PUBLIC_FILES`; the manifest and SW must be public).
- Phase 2: `mobile/` Capacitor Android shell. First screen = saved connections (Direct `https://host:port`, or Relay `https://relay/r/<id>/`, https only), then load that URL in the WebView so login/2FA/sessions behave as in a browser. Add `npm run mobile:sync`, a GitHub Actions debug-APK job, `docs/GUIDE-mobile.md`. The Android SDK may not exist on this machine: say so honestly if an APK cannot be built.

### Tests to add (`test/smoke.js`)
Relay + agent + local server on port 0: login through `/r/<id>/` (cookie + CSRF), `POST api/list`, WS push through the tunnel, wrong secret rejected (4401), offline agent 502, bearer rejected via relay, rate limit, cookie Path rewritten, invite enroll flow, suspended agent refused, `relay.secret` absent from `publicSettings`, `relay` stripped from web `saveSettings`, direct access still works with relay off and with web off + relay on.

### Housekeeping (CLAUDE.md)
Create `.env.example`, `docs/GUIDELINES.md`, `CHANGELOG.md`, `deploy/relay/Dockerfile` + `docker-compose.yaml`, `npm run relay`. Update `FEATURES.md` (changelog newest-first + tables), `README.md`, `docs/TECH-api.md`, `docs/TECH-architecture.md`, new `docs/GUIDE-relay.md`, `docs/GUIDE-web-linux.md`. Keep internal names (`window.wgsm`, `wgsm.json`); no new user-visible "WGSM". Run `npm test` before committing. Commit only when asked; author `ohmcodes <ohmcodes@gmail.com>`; trailer `Co-Authored-By: Mark-Oasan <markoasan@gmail.com>`, never Claude/Anthropic. Do not stop the user's running electron/steamcmd processes.

## Goal 2: Discord live status board (IMPLEMENTED; the notes below are the design it follows)
One embed per game server in a Discord channel, edited in place (no spam). It shows live status and metrics (status, players, CPU/RAM, FPS/tick, latency, uptime). "Ping" means live server/system metrics, not an @mention. Each embed identifies its server and channel.
- New service `src/main/services/discordStatus.js`, registered with the other services in `src/main/core.js` (like `Discord`, `DiscordBot`). Data source: `MetricsCollector` `metrics` event every 5 s (`src/main/metrics.js:167`: per-server status, players, cpu, mem, `tick`, `metrics.latency`, uptime; `system` cpu/mem) plus `mgr.events` (`server:started|stopped|crashed|restarted|updated`).
- Webhooks: create with `POST <webhook>?wait=true` (returns message id), edit with `PATCH <webhook>/messages/<id>`, delete with `DELETE`. Generalise `Discord.deliver/post` in `src/main/services/discord.js:241-276` to take a method and return the body. Always `allowed_mentions: {parse: []}`.
- Update policy: edit on status change (debounced ~2 s), else refresh every `intervalSec` (default 60, min 30); skip the PATCH when the embed is unchanged. Persist ids in `<data>/discord-status.json`; PATCH 404 -> repost; removing a server deletes its message. Channel = the webhook's channel; resolve `channel_id` once via `GET /webhooks/{id}/{token}` and show `<#channel_id>` in the embed. Per-server `discordStatusWebhook` overrides the global status webhook (fallback `discord.webhookUrl`).
- Settings: `discord.status = {enabled, webhookUrl, intervalSec}` in `DEFAULTS` + `sanitizeDiscord` (settings.js:205); per-server `discordStatus` / `discordStatusWebhook` in `sanitizeServerDiscord` (settings.js:95). UI in `src/renderer/discordView.js`; new api channel `discordStatusRefresh` (owner/admin only via `OWNER_ONLY` in webAccess.js). Docs: `docs/GUIDE-discord.md`. Tests with a local fake Discord http server (`allowAnyUrl` option): POST then PATCH on change, no PATCH when unchanged, 404 -> repost, restart reuses id, delete on removal, 429 retry.

## Suggested order for a new session
1. Relative-URL change in the web UI + `relayLoopback` option + tests that direct access still works.
2. `src/relay` + tunnel + tests.
3. `relayAgent.js`, settings, `applyWeb`, Settings UI.
4. PWA/responsive, then `mobile/`.
5. Docs/Docker/housekeeping, then the Discord status board.
