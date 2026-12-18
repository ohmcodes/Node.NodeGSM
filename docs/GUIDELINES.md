# Developer guidelines (why the code looks the way it does)

Add to this file whenever you make a non-obvious decision. It explains reasoning, so future changes do not undo it by accident.

## Relay (relay/src, src/main/relayAgent.js)
- **Outbound only.** The app opens one WebSocket to the relay. A relay needs no inbound port on the game server machine, which is the whole point. Never add a feature where the relay connects *into* the app.
- **Dumb pipe.** The relay forwards HTTP and WebSocket traffic and checks only the agent's identity. All authentication stays in `src/server/webAccess.js`. If you move permission logic into the relay, a hacked relay would control every game server.
- **Local server, loopback.** The agent forwards to the app's own web server on `127.0.0.1`. With only the relay on, `applyWeb()` (`src/main/main.js`) binds loopback, so nothing is reachable from the LAN. Do not let the relay talk to a non-loopback bind unless the user configured that address.
- **`Host` and `Origin` are forwarded unchanged.** The app's CSRF check compares `Origin` with `Host` and WebAuthn binds to the host name. Rewriting either would break logins or silently weaken the check.
- **No `Authorization` through the tunnel.** `bearerAllowed()` already refuses the shared token when proxy headers exist; the relay also strips the header (allow-list in `relay/src/protocol.js`). Do not add headers to the allow-list without thinking about what the app would trust.
- **`X-Forwarded-For` is trusted only from loopback.** With the relay on, `ipOf()` (`src/server/headless.js`) reads it only when the TCP peer is this computer, so relay clients get separate rate-limit buckets while nobody on the network can fake the header. Without that, one attacker through the relay would lock out everybody.
- **Relative URLs in the web UI.** Pages and scripts use `api/...`, `login.html`, `ws` (no leading slash), so the same files work at `/` directly and at `/r/<id>/` on a relay. Server redirects are relative for the same reason. A leading slash in new UI code breaks the relay.
- **Cookie path.** The relay rewrites `Set-Cookie ... Path=/` to `Path=/r/<id>/`. Several tenants share one relay host name and the cookie is called the same in all of them; without scoping they would overwrite each other.
- **The relay stores `sha256(secret)`.** Agents sign a fresh hello with an HMAC keyed by that hash (`relay/src/protocol.js`), so the secret never crosses the wire and the relay file does not contain it. A stolen `agents.json` still lets someone impersonate agents, so keep it `0600`; `revoke` removes the risk for one tenant.
- **Same 502 for unknown and offline ids** so ids cannot be enumerated. Keep it.
- **Relay secrets stay in the main process.** `publicSettings` returns `secretSet` instead of the value and the web `saveSettings` strips `relay` completely, like `web`. A web session must never be able to point the app at another relay.
- **The relay front page lists nothing.** It only navigates to `/r/<id>/` and never queries agents, so it cannot be used to discover ids. Its files are served from an allow-list (`PAGES` in `relay/src/server.js`) with a strict CSP.
- **Not end-to-end encrypted.** The relay operator terminates TLS. This is documented in the UI and in `docs/GUIDE-relay.md`; if E2E is added later, passkeys (bound to the relay host name) need special care.

## Discord live status board (src/main/services/discordStatus.js)
- **Webhook edits, not a bot.** A webhook can create a message (`POST ...?wait=true` returns its id) and edit / delete it later, so the board needs no bot token. The channel is simply the webhook's channel.
- **Edit, do not post.** The whole point is a quiet channel: ids are stored in `<data>/discord-status.json` so a restart edits the same message; only a deleted message (PATCH 404) is posted again.
- **Change detection ignores the timestamp**, otherwise every refresh would be an edit and burn rate limit for nothing. Status changes are edited at once (debounced 2 s), everything else only every `intervalSec`.
- **Fresh numbers on a status change.** The periodic metrics snapshot can be 5 s old, so a status change asks the collector for a new tick first.
- **Mentions stay off** (`allowed_mentions.parse = []`). A message edit never notifies anyone anyway; the board is for looking, the alert webhooks are for pinging.
- **Same queue as the alerts.** Requests go through the `Discord` service queue so 429 / retry handling is shared (`enqueue(url, body, method)`).

## Web UI
- Every page lives at the root of the site (no sub-folders), which is what makes relative URLs safe.
- `manifest.webmanifest` and `sw.js` are public files (browsers fetch them without the session cookie). The service worker never caches: this is live data behind a login.

## Files with CRLF line endings
Most of the repository uses CRLF. Tools that match multi-line text with `\n` silently fail to replace; check `git diff` after scripted edits.

## Hosted web build: why a header token, and why opt-in
A page on another site cannot use our `SameSite=Strict` cookie, and loosening the cookie would open CSRF for every install. So cross-site use is a separate, explicit path: the origin must be listed in `web.allowedOrigins` (exact https origins), and only then does login return a token that the page sends as `Authorization: Session` (and as a WebSocket sub-protocol, because browsers cannot set headers on a WebSocket). A header cannot be forged by a cross-site form, which is why that scheme skips the Origin check; the cookie path keeps it. All page code must use relative URLs and `window.ngsmRemote.fetch` so one build works at `/`, at `/r/<id>/` and on a static host.
