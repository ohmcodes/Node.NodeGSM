# How everything works, and how to run it

This is the full picture of how you reach NodeGSM from the desktop app, a browser and a phone, with or without the relay, followed by a step-by-step guide you can follow in order. Reference docs: [TECH-architecture.md](TECH-architecture.md), [TECH-api.md](TECH-api.md), [GUIDE-relay.md](GUIDE-relay.md), [GUIDE-web-linux.md](GUIDE-web-linux.md). Open items: [TECH-DEBT.md](TECH-DEBT.md).

## 1. The pieces
| Piece | Code | What it is | Runs where |
|---|---|---|---|
| **NodeGSM app** | `src/main` (+ `src/renderer`) | The Electron desktop app. Manages the game servers (the "core"). | Your Windows PC |
| **Web server** | `src/server/headless.js`, `webAccess.js`, `auth.js` | The same core and UI over HTTP + WebSocket. Accounts, 2FA, passkeys, roles, per-server permissions. Started by the app (Settings > Web access) or alone (`npm run serve`, Docker, systemd). | Same PC, or a Linux/dev server |
| **Relay** | `src/relay` (self-contained: needs only `ws`) | A small public server. The app connects **out** to it, so no port forward. It forwards browser requests to the app. | A server you host (VPS) |
| **Relay agent** | `src/main/relayAgent.js` | The part of the app that holds the outbound connection to the relay. | Inside the app / web server |
| **Hosted web build** | `scripts/build-web.js` -> `dist-web/` | The web UI as static files for any static host. Asks which relay or server to control. | GitHub Pages, Netlify, nginx ... |
| **Android app** | `mobile/` | Capacitor shell: a connection list that opens the web UI of a server or relay address. | Phone (APK) |

The UI code is shared: `src/renderer` is used by Electron, by the web server, by the relay's `/r/<id>/` pages (they are the app's pages) and by the hosted build.

## Where to change what (one repo, separate folders)
| I want to change ... | Folder / file | Also touch |
|---|---|---|
| The desktop app (windows, tray, IPC, server management) | `src/main/` | `docs/TECH-api.md` if a channel changes |
| Anything users see (screens, styles, login, connect page) | `src/renderer/` (shared by the app, the web server, the relay pages and the hosted build) | use relative URLs and `window.ngsmRemote.fetch` only |
| Web hosting: accounts, 2FA, passkeys, CORS, sessions, headless/Docker run | `src/server/` | `docs/GUIDE-web-linux.md` |
| The relay server (agents, tunnel, front page, limits) | `src/relay/` (self-contained) and `deploy/relay/` | `docs/GUIDE-relay.md` |
| The relay client inside the app (outbound connection) | `src/main/relayAgent.js` | `src/relay/protocol.js` is shared with the relay |
| The tunnel frames | `src/relay/protocol.js` | `src/relay/tunnel.js`, `src/main/relayAgent.js`, `docs/TECH-api.md` |
| The hosted (static) web build | `scripts/build-web.js`, `src/renderer/remote.js`, `connect.html`, `connect.js`; output `dist-web/` (generated, git-ignored) | server side: CORS in `src/server/headless.js` |
| The Android / iOS shell | `mobile/` | `mobile/README.md` |
| Discord alerts, bot, live status board | `src/main/services/discord*.js` | `docs/GUIDE-discord.md` |

Nothing was moved into per-product folders on purpose: the UI is one shared codebase, and splitting it would mean copies to keep in sync.

## 2. Paths from a client to your game servers
```
Direct:      browser / APK ──https──▶ your NodeGSM web server (port forwarded)          ──▶ core ──▶ game servers
Relay:       browser / APK ──https──▶ relay /r/<id>/ ◀──outbound websocket── NodeGSM     ──▶ core ──▶ game servers
Hosted web:  browser (page from any static host) ──CORS──▶ either of the two above
Desktop:     Electron window ──IPC──▶ core  (no network at all)
```
- **Direct** needs a forwarded port and HTTPS (a reverse proxy; passkeys and the APK require https).
- **Relay** needs only the relay to be reachable; your PC makes an outbound connection. The relay keeps no passwords and no game data. It checks only "which agent is this" and passes bytes. Login, 2FA, roles and permissions are all enforced by NodeGSM itself.
- The relay operator can read traffic (TLS ends at the relay). Trust the operator or run your own. See [TECH-DEBT.md](TECH-DEBT.md) D1.

## 3. The relay in detail
1. **Agent identity.** `node src/relay/index.js add-agent <name>` prints an `id` and a `secret` once. The relay stores only `sha256(secret)`.
2. **Connect.** The app opens `wss://relay/agent` and sends a signed hello: `HMAC-SHA256(sha256(secret), "id:ts:nonce")`. The relay accepts if the time is within 60 s, the nonce is new and the signature matches; otherwise it closes with 4401. One live connection per id.
3. **Client request.** `https://relay/r/<id>/api/list` -> the relay strips the prefix and sends a `req` frame (method, path, allow-listed headers, base64 body) to that agent; the agent calls its own local web server on `127.0.0.1` and returns a `res` frame.
4. **WebSockets** work the same way with `wsopen / wsmsg / wsclose` frames, so live status and consoles work through the relay.
5. **Cookies and URLs.** The UI uses relative URLs, so it works at `/` and at `/r/<id>/`. The relay rewrites `Set-Cookie Path=/` to `Path=/r/<id>/`, so two agents on one relay never share a cookie.
6. **Host and Origin are forwarded unchanged**, so the app's CSRF check and passkeys see the real address the browser used.
7. **Same 502** for unknown, offline and suspended agents (no id enumeration). Per-agent limits (clients, requests/min, bytes/day, downloads off), per-IP flood limit, enrol and agent-login limiters.
8. **Modes.** `RELAY_MODE=private` (you only) or `public` (invite codes: `node src/relay/index.js invite`, redeemed from Settings > Relay > Enrol). `RELAY_WEB=1` adds a front page at `/` to type an agent id.

## 4. Sign-in, cookies and the hosted build
- **Same origin (Electron web, relay pages, direct):** the session is an `HttpOnly` cookie. CSRF is blocked by requiring `Origin == Host`.
- **Hosted build (other origin):** the cookie cannot travel cross-site. If the page's origin is listed in *Allowed web pages*, the server answers CORS, and `/login` also returns `token`. The page sends `Authorization: Session <token>` on every call and `nodegsm.s.<token>` as the WebSocket sub-protocol. The token is kept in `sessionStorage` (closing the tab signs out). The app's own pages never receive a token.
- **Relay and hosted build:** the relay passes the CORS headers, the `OPTIONS` preflight, `Sec-WebSocket-Protocol` and a `Session` authorization (never `Bearer`).
- **Second factor:** authenticator code, recovery code, or passkey (WebAuthn). For a hosted page the passkey rpId is that page's host.

## 5. Settings and data
- `settings.web` {enabled, host, port, https, trustProxy, require2fa, sessionHours, **allowedOrigins**}
- `settings.relay` {enabled, url, id, secret}; the secret is never sent back to the UI (`secretSet` only) and cannot be changed over the web.
- Relay-only (web hosting off) binds the local server to loopback, so nothing is exposed on your LAN.
- Env for headless/Docker: `NODEGSM_RELAY_URL/ID/SECRET`, `NODEGSM_ALLOWED_ORIGINS` (see `.env.example`).

## Step by step: run everything yourself
Do the steps in order. Each ends with a check. Stop at the step you need.

### Step 1. Run the tests and the app locally
1. `npm install`
2. `npm test` -> must print `smoke test passed`.
3. `npm start` -> the desktop app opens. **Check:** you see your servers.

### Step 2. Web access from the app (stand-alone, no relay)
1. Settings > Web access > tick **Host web access**, port 8730, address *This computer only* for a first try. Create the **owner account** (the token is in the data folder `web-token`).
2. Open `http://127.0.0.1:8730` in a browser. **Check:** login works, the same servers show, a start/stop in the browser updates the app.
3. To use it from outside: set address *All interfaces*, forward the port on your router, and put TLS in front (see [GUIDE-web-linux.md](GUIDE-web-linux.md), `deploy/nginx.conf.example`). Tick **Require two-factor** and set up 2FA or a passkey. **Check:** `https://your.domain` works from your phone on mobile data.

### Step 3. Run your own relay
1. On your server: `git clone` this repo, `npm ci --omit=dev`.
2. Create an agent: `node src/relay/index.js add-agent home` -> save the `id` and `secret` (shown once).
3. Start it: `RELAY_HOST=127.0.0.1 RELAY_PORT=8740 RELAY_TRUST_PROXY=1 RELAY_WEB=1 node src/relay/index.js` (or `docker compose` in `deploy/relay`).
4. Put TLS in front with `deploy/relay/nginx.conf.example` (keep the `Host` header and the WebSocket upgrade headers), domain e.g. `relay.example.com`.
5. **Check:** `https://relay.example.com/healthz` answers, and the front page opens.

### Step 4. Connect the app to the relay
1. In the app: Settings > Web access > **Relay**: tick it on, enter `https://relay.example.com`, the agent id and secret, Save. (You may leave *Host web access* off.)
2. Make sure an **owner account** exists (the relay connects after that).
3. **Check:** the status shows **online** and a link `https://relay.example.com/r/<id>/`.
4. Open that link from your phone browser on mobile data, sign in. **Check:** same servers, live updates. Stop NodeGSM -> the link answers 502.

### Step 5. Host the web UI separately (optional)
1. `npm run build:web` -> upload `dist-web/` to GitHub Pages / any static host (e.g. `https://nodegsm.example.com`).
2. In the app: Settings > Web access > **Allowed web pages**: add `https://nodegsm.example.com`, Save.
3. Open the site, choose *Through a relay* (`https://relay.example.com` + agent id) or *Directly*, then sign in. **Check:** servers load; close the tab and you are signed out.
4. If it says it cannot reach NodeGSM: the origin is not listed exactly (scheme and port matter), or the server/relay is offline.

### Step 6. Android app
1. Java 17 or 21 (`C:\Java\jdk-17.0.21+9`), Android SDK; `cd mobile`, `npm install`, `npx cap sync android`, then build the debug APK per [mobile/README.md](../mobile/README.md).
2. Install the APK, add a connection: *Relay* (`https://relay.example.com/r/<id>/`) or *Direct* (`https://host:port`). **Check:** sign in, control a server.
3. Known gap: never tried on a phone yet ([TECH-DEBT.md](TECH-DEBT.md) V3).

### Step 7. iOS (not built yet)
1. Easiest now: open the relay/direct/hosted address in Safari > Share > **Add to Home Screen** (installable web app, needs https).
2. Native later: on a Mac with Xcode and an Apple developer account, `cd mobile && npx cap add ios && npx cap open ios`. It reuses the same connection list; nothing new in the web code.

### Step 8. Offer a relay to other people (optional)
1. `RELAY_MODE=public`, set limits (`RELAY_MAX_CLIENTS`, `RELAY_REQ_PER_MIN`, `RELAY_BYTES_PER_DAY`).
2. Per user: `node src/relay/index.js invite 24` -> send the code. They paste it in Settings > Relay > **Enrol**; the app gets its own id and secret.
3. Manage: `list`, `suspend <id>`, `resume <id>`, `revoke <id>`. Tell users plainly that the operator can read traffic.

### Step 9. Docker / headless server (no desktop app)
1. Copy `.env.example` to `.env` and fill it (`NODEGSM_RELAY_URL/ID/SECRET`, `NODEGSM_ALLOWED_ORIGINS` if you use the hosted build).
2. `docker compose up -d` (file `docker-compose.yaml`). Create the owner account with the first-start token shown in the log.

## Developer how-to
- **Add an API channel:** implement it in `src/main/api.js`, add the name to `docs/TECH-api.md` (a test checks every channel is listed), decide in `src/server/webAccess.js` whether it is owner-only or needs a server scope.
- **Change the tunnel protocol:** edit `src/relay/protocol.js`, then both `src/relay/tunnel.js` and `src/main/relayAgent.js`; update `docs/TECH-api.md`; extend the relay section in `test/smoke.js`.
- **Add a page to the web UI:** use only relative URLs and `window.ngsmRemote.fetch` (never `fetch('/...')` or absolute paths), or it breaks behind the relay and in the hosted build. Add the file to `PUBLIC_FILES` only if it must work before login.
- **Edit files here:** most files are CRLF; scripted `\n` replacements fail silently. Use the Edit tool, or normalise line endings in your script.
- **Before committing:** `npm test`, update `FEATURES.md` (changelog + tables), `CHANGELOG.md`, the affected docs, and this file / [TECH-DEBT.md](TECH-DEBT.md).
