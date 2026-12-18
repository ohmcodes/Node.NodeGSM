# NodeGSM - API reference (IPC channels and push events)

Every function of the app backend is one entry of the table returned by `buildApi(ctx)` in [`src/main/api.js`](../src/main/api.js). `main.js` mounts the table on Electron's `ipcMain` (one channel per name); the headless server (`src/server/headless.js`, web mode) mounts the same table on `POST /api/<channel>` (see [HTTP and WebSocket transport](#http-and-websocket-transport-web-mode)). The channel names below are the exact keys of that table (82 channels). `test/smoke.js` checks that every channel of the table is listed in this file.

## Calling convention
- **Renderer:** `await window.wgsm.call(name, ...args)` (see `src/main/preload.js`). It resolves with the `data` of the reply or throws `Error(message)`.
- **Wire format:** the main process answers every invoke with `{ ok: true, data }` or `{ ok: false, error: "<message>" }`. API functions return plain data or throw; they never return `{ ok }` themselves.
- **IDs:** a server id is the numeric id as a string (`"3"`); ids are reused after a server is deleted. A *folder* argument of the backup channels is the server id or `<id>.deleted-<ms>` for deleted servers.
- **Paths** arguments are relative to the server files folder and are confined by the backend (`..`, absolute paths and links are refused).
- **Secrets:** the Discord bot token, RCON passwords and plugin `rcon:` sources never leave the main process. `settings` / `saveSettings` return `discord.botTokenSet` instead of the token.
- **Push events** go the other way: `const off = window.wgsm.on(channel, cb)` returns an unsubscribe function. They are listed at the end.

`server view` below means the object returned by `mgr.view(id)`: the saved config (`id, name, game, port, queryPort, map, maxPlayers, ip, param, ...`) plus `gameName, icon, status, pid, startedAt, players, maxPlayersLive, liveMap, restarts, pending, progress, ip_display`.

## Servers
| Channel | Args | Returns | Notes |
|---|---|---|---|
| `games` | - | public game list | Id, name, icon, description, tags, ports, default map / players, `appId`, `query`, `gslt`, `source`, `author`, `version`, `overrides`, `platforms[]` and `supported` (false = the plugin does not declare the current OS; `create` / `import` refuse it) of every plugin (no secrets, no code) |
| `list` | - | server view[] | All servers with live status |
| `get` | `id` | config object | The saved `wgsm.json` of the server (not the live view) |
| `create` | `game, name` | server view | Creates the server record (ports picked free); does not install |
| `import` | `game, name, dir` | server view | Points a server at an existing folder (no copy; delete never removes imported files) |
| `install` | `id` | - | Runs the plugin install steps; progress arrives as `status` events (`pending`, `progress`) |
| `save` | `id, patch` | server view | Validates and merges the patch into `wgsm.json` (name, ports, param, flags, per-server Discord webhook / overrides, `backupKeep`, ...). Throws on an invalid value |
| `start` / `stop` / `restart` | `id` | - | Stop = console command, then `taskkill` (Windows) or SIGTERM to the process group (Linux), then force-kill after 15 s |
| `kill` | `id` | - | Force-kills the whole process tree (no save) |
| `remove` | `id, files` | - | Deletes the server; `files` (default true) also deletes the files folder (imported folders are never deleted). Emits `removed` |
| `console` | `id` | string[] | Buffered game-console lines (the live ones arrive as `console` events) |
| `command` | `id, text` | - | Writes a line to the game console (logged as `server:command`) |
| `checkUpdate` | `id` | `{ local, remote, available }` | Steam build id or the plugin's `latest` / `local` hooks; `available: false` when the game has neither |
| `update` | `id, validate` | - | Updates (or validates when `validate` is true) through the game's installer; busy text `Updating` / `Validating` |
| `bulk` | `action, ids[]` | per-server results | `action`: `start`, `stop`, `restart`, `kill`, `update`, `validate`, `backup`. Not-applicable servers are reported as `skipped`; Stop / Restart / Kill run in parallel, the rest one after another |
| `firewall` | `id, on` | - | Adds / removes the `NodeGSM #...` netsh rules (needs Administrator) |
| `openFolder` | `id` | - | Opens the server files folder in Explorer |
| `listDir` | `id, rel` | `[{ name, dir }]` | File browser (one folder level) |
| `readFile` | `id, rel` | `{ text, ... }` | Text file up to 2 MB |
| `writeFile` | `id, rel, text` | - | Writes a text file in the server folder |
| `metrics` | - | `{ cpuCount, load, mem, uptime }` | Basic host numbers (the header bar uses `metricsState` instead) |
| `metricsState` | - | `{ snapshot, history }` | Last collector snapshot (system, game totals, `defs`, per-server `servers[]` rows incl. `tick`, `metrics`) and the last 30 minutes of history points |

## Config files, logs and consoles
| Channel | Args | Returns | Notes |
|---|---|---|---|
| `configList` | `id` | `[{ id, name, path, format, description, exists, size, hasTemplate }]` | The plugin's `configs[]` for this server |
| `configRead` | `id, configId` | `{ id, name, format, path, exists, text }` | BOM removed; refuses files over 2 MB |
| `configWrite` | `id, configId, text` | - | Validates JSON, keeps `.bak`, emits `server:config` |
| `configCreate` | `id, configId` | - | Creates a missing file from the plugin template (or empty) |
| `configParse` | `format, text` | `{ ok, reason?, entries[] }` | Pure structured parse for the editor (`ini properties cfg json yaml`); `ok: false` = raw only, with the reason |
| `configEdit` | `format, text, ops[]` | `{ ok, text, entries }` | Pure: applies `set` / `remove` (by entry id) and `add` (by path) operations, keeping comments, CRLF, BOM |
| `logsList` | `id` | `[{ id, name, path, exists, ... }]` | The plugin's `logs[]` |
| `logStart` / `logStop` | `id, logId` | - | Starts / stops the live tail of a log; lines arrive as `logLines` |
| `steamStatus` | - | admin | `{ username }` of the Steam account signed in for games that need one (no password is ever stored) |
| `steamLogin` | `user, pass, code?` | owner | `{ ok, needGuard, error, username }`: one-time SteamCMD sign-in that caches the login; `code` = Steam Guard code. The password only goes to SteamCMD's command line |
| `steamLogout` | - | owner | `{ username: '' }`: asks SteamCMD to forget the login and clears the saved name |
| `consolesList` | `id` | `[{ id, name, type, readOnly, commands? }]` | `main` (game console) plus `consoles[]`; `commands` = the plugin's quick-command buttons `[{ label, command, confirm }]` of an rcon console; sources / passwords are never returned. Scheduled commands are saved with `save(id, { rconSchedule })` |
| `consoleCommand` | `id, consoleId, text` | `{ output }` | `main` -> game stdin, `rcon` -> RCON (loopback only); `log` consoles refuse commands |
| `consoleStart` / `consoleStop` | `id, consoleId` | - | Start / stop a `log` console tail; output arrives as `consoleOut` |
| `autoClearList` | `id` | rule[] | `{ path, pattern, olderThanDays, intervalMin, enabled, recursive, onlyWhenStopped, lastRun, index, fromPlugin, nextRun }` |
| `autoClearSave` | `id, rules[]` | rule[] | Replaces the rule list with strict validation (relative folders, 0..3650 days, 1..525600 min, at most 50 rules) |
| `autoClearRun` | `id, ruleIndex?, dryRun?` | `{ id, dryRun, results[], matched, deleted, freed, ... }` | No `ruleIndex` = all enabled rules; `dryRun` lists without deleting |

## Backups
| Channel | Args | Returns | Notes |
|---|---|---|---|
| `backups` | `folder?` | backup[] | No argument = every backup of every server (with `serverName`, `game`, `deleted`, `legacy`, manifest); a folder = that server's |
| `backup` | `id, opts` | backup entry | `opts`: `{ mode: "full" or "neatpick", presets[], paths[], exclude[], includeServerSettings }`; streamed zip + manifest, retention applied |
| `backupInfo` | `id` | `{ presets, excludes, keep, ... }` | What the Backups tab offers: plugin presets, plugin excludes, retention |
| `backupPreview` | `id, opts` | `{ fileCount, bytes, ... }` | Size estimate without writing |
| `restore` | `id, file, opts` | - | `opts.restoreSettings` re-applies the saved `wgsm.json`; the server is stopped first; every entry name is validated (zip-slip) |
| `restoreNew` | `folder, file, opts` | `{ id, ..., server }` | Restore as new server; `opts`: `{ game?, name?, restoreSettings }` (`game` only for old backups without a manifest) |
| `deleteBackup` | `id, file` | - | Deletes zip and manifest |
| `backupDownload` | `folder, file` | - | Reveals the zip in Explorer |
| `backupOpenFolder` | `folder` | - | Opens the backup folder |

## Clusters
`opts` of the cluster calls are all optional objects. Only one operation per cluster runs at a time.

| Channel | Args | Returns | Notes |
|---|---|---|---|
| `clusters` | - | cluster[] | `{ id, name, game, parentId, memberIds[], createdAt, options }` plus resolved member names / status |
| `clusterCreate` | `{ name, memberIds[], parentId, options }` | cluster | At least 2 servers, all the same game, parent must be a member, one cluster per server |
| `clusterSave` | `id, patch` | cluster | Rename, change parent, add / remove members, options (`protect`, `preserve`, `clearFolders`, `onlyChanged`, ...) |
| `clusterDelete` | `id` | - | Removes the cluster only, never the servers |
| `clusterUpdatePlan` | `id, { onlyChanged, memberIds }` | plan | Dry run: counts, sizes and the preserved paths per member |
| `clusterUpdate` | `id, { validate, onlyChanged, skipParentUpdate, memberIds }` | per-member report | Updates the parent, then copies its files to the members; progress as `cluster:progress` |
| `clusterConfigPlan` | `id, { configIds, memberIds }` | diffs + warnings | Nothing is written |
| `clusterConfigApply` | `id, { configIds, memberIds }` | `{ written, errors }` | Writes with `.bak`; logged as `cluster:config-sync` |
| `clusterClearPlan` | `id, { memberIds }` | files + bytes per member | Dry run of the clear-folder rules |
| `clusterClear` | `id, { memberIds }` | `{ files, bytes, locked }` | Deletes matching old files (never folders) |

## Event log and Discord
| Channel | Args | Returns | Notes |
|---|---|---|---|
| `eventLogQuery` | `{ serverId, level, event, text, since, limit }` | entry[] | Newest first, limit 1..5000 (default 500). Entry: `{ ts, level, event, serverId, serverName, message, detail }` |
| `eventLogExport` | `{ ..filters, format: "text" or "jsonl" }` | string | Up to 5000 rows, oldest first |
| `eventLogClear` | - | number | Deletes every `ngsm-*.log` file, returns how many |
| `discordInfo` | - | `{ events[], defaults, templates, variables, sample }` | Everything the Discord view needs (event catalogue incl. plugin events) |
| `discordTest` | `kind, template?` | `{ ok, status, error? }` | Sends a test message to the **saved** global webhook (`kind` `"plain"` or an event key renders that template) |
| `discordPreview` | `template, sampleVars, event` | embed JSON | Rendered webhook body for the live preview; sends nothing |
| `discordBotStatus` | - | `{ state, user, error, guilds, registered }` | `state`: `off`, `connecting`, `online`, `error` |
| `discordStatusInfo` | - | `{ enabled, boards: [{ id, channel }], error }` | live status board: servers that currently have a board message and their channel id |
| `discordStatusRefresh` | - | `{ ok, updated, error, enabled, boards }` | owner only; creates or edits every board message now |
| `discordBotRestart` | - | status | Disconnects and reconnects (re-registers commands) |
| `discordBotTest` | `candidate?` | `{ ok, error? }` | Token **format** check only (no network); without an argument checks the saved token |
| `discordBotCommands` | - | command JSON[] | The slash-command definitions in Discord's API shape (for the preview list) |
| `discordPermParse` | `text` | `{ rules[], errors[], warnings[], servers[], actions[] }` | Parses the permission editor text (`<userId> <serverId> <action,...>` per line); pure, saves nothing. `errors` / `warnings` are `{ line, text, message }` (unknown server ids are warnings); `servers` is `{ id, name }[]` for the preview |
| `discordPermFormat` | `rules` | text | Rules -> editor text (`all` / `read` shortcuts, one rule per line) |

## Plugins and settings
| Channel | Args | Returns | Notes |
|---|---|---|---|
| `pluginDetail` | `id` | detail object | Listing data, README text, base64 icon / banner / screenshots, `docs` links, ports / defaults, and a trimmed `configs` / `logs` / `metrics` list |
| `pluginsInfo` | - | `{ loaded, errors[] }` | Result of the last plugin load |
| `pluginsReload` | - | plugin info | Re-reads bundled and user plugins; emits `plugins:reloaded` on the bus |
| `catalogueState` | - | `{ url, valid, fetchedAt, count, stale, tags, plugins:[{ id, name, summary, maker, contributors, version, tags, platforms, install, sha256, size, zip, icon, banner, detail, installed, installedVersion, update }] }` | The cached catalogue list (no network). See `src/main/catalogue.js` |
| `catalogueRefresh` | `force?` | same as `catalogueState` | Downloads the list only when there is no cache, it is older than 24 h or `force` is true; first asks the tiny `catalogue.json` and fetches `index.json` only if its hash changed |
| `catalogueDetail` | `id` | `{ ...entry, description, docs, ports, configs, logs, screenshots, readme, source }` | Full detail of one catalogue plugin, cached on disk after the first view |
| `catalogueInstall` | `id` | `{ id, state }` | Downloads the plugin zip, verifies its sha256, installs it into the data folder's `plugins/` and reloads plugins |
| `pluginsInstallZip` / `pluginsInstallFolder` | - | plugin id or `null` | Opens a file / folder dialog; `null` = cancelled |
| `pluginsFolder` | - | - | Opens the user plugins folder |
| `settings` | - | settings | Sanitised settings (bot token masked: `discord.botTokenSet`) |
| `saveSettings` | `patch` | settings | Validates, merges (nested objects merge key-wise; `discord.permissions` is replaced as a whole list and sanitised), applies theme / login item / bot. A blank `botToken` keeps the saved token, `discord.clearBotToken: true` removes it |
| `settingsDefaults` | - | settings | `DEFAULTS` of `settings.js` (reset buttons) |
| `openExternal` | `url` | - | Opens an `http(s)` link in the default browser; anything else throws |
| `pickFolder` | - | path or `null` | Folder dialog. Web mode: throws ("not available in web mode"); the UI hides the button and lets the user type the path |
| `relaunch` | - | - | Stops the servers gracefully and relaunches the app. Web mode: throws a hint to restart the service yourself |
| `dataLocation` | - | `{ current, standard, pointer, envOverride, oldFolder }` | Where the data folder is: `current` (in use), `standard` (`%APPDATA%\NodeGSM`), `pointer` (folder in `data-location.txt`, or `null`), `envOverride` (set by `NODEGSM_DATA`), `oldFolder` (the pre-NodeGSM folder). Desktop only |
| `dataLocationPlan` | `to, mode` | `{ ok, error?, files, bytes, skipped, free }` | Dry run for a new data folder. `mode` = `copy` (target must be empty) or `use` (target already holds NodeGSM data). Refused while any server is not `Stopped` |
| `dataLocationMove` | `to, mode` | `{ from, to, files, bytes, skipped }` | Copies (or just points at) the new folder, writes `data-location.txt`, keeps the old folder. The UI then calls `relaunch`. Progress as `dataLocation:progress`. Desktop only |
| `dataLocationOpenOld` | `dir?` | - | Opens the data folder (or `dir`) in Explorer |
| `platformInfo` | - | `{ mode, platform, features }` | `mode` = `desktop` or `web`; `platform` = `windows`, `linux` or `macos`; `features` = booleans the UI uses to hide what cannot work: `pickFolder`, `openFolder`, `revealBackup`, `backupDownload` (web only), `relaunch`, `tray`, `startOnLogin`, `hardwareAcceleration`, `installPluginFile`, `pluginsFolder`, `firewall` (Windows only) |

## Push events (main -> renderer)
Subscribe with `window.wgsm.on(channel, cb)`.

| Channel | Payload | When |
|---|---|---|
| `status` | server view | Any change of a server: status, PID, players, progress, busy text, settings saved |
| `console` | `{ id, line }` | A line of the game console (stdout / stderr, or an echoed command) |
| `consoleOut` | `{ id, consoleId, lines[], reset?, file? }` | Output of an injected console: a `log` console tail, or the answer of an RCON command. `reset: true` = replace the buffer (the tail restarted) |
| `logLines` | `{ id, logId, lines[], reset?, file? }` | New lines of a followed log (Logs tab); `reset` after rotation / (re)start, `file` = the file actually followed |
| `removed` | `id` (string) | A server was deleted |
| `metrics` | `{ snapshot, point }` | Every 5 s while the collector runs: the full snapshot (`system`, `game`, `defs`, `servers[]`) and the new history point (`players`, `cpu`, `mem`, `k` tick, `l` latency) |
| `cluster:progress` | `{ phase, percent, memberId, memberName, memberIndex, memberCount, message }` | During a cluster update (parent update, then each member) |
| `dataLocation:progress` | `{ files, totalFiles, bytes, totalBytes, done? }` | While `dataLocationMove` copies the data folder |
| `discordBot` | `{ state, user, error, guilds, registered }` | The bot's connection state changed (the token is redacted from `error`) |

## Server-side event bus (not IPC)
Services subscribe to `mgr.events` (`server:*`, `cluster:*`, `plugins:reloaded`, `ngsm:log`); the list with payloads is in [TECH-architecture.md](TECH-architecture.md). These events are not forwarded to the renderer; the UI sees their effect through the push events above and the Logs screen.

## HTTP and WebSocket transport (web mode)
The headless server ([`src/server/headless.js`](../src/server/headless.js), `npm run serve`) exposes the same API table and the same push events. `src/renderer/transport-web.js` implements `window.wgsm = { call, on, mode: 'web' }` on top of it, so the renderer code is identical in both modes.

| Endpoint | Auth | Description |
|---|---|---|
| `GET /healthz` | none | `{ "ok": true }` and nothing else (Docker / monitoring health check) |
| `GET /auth/status` | none | `{ ok, setup, auth }`: `setup` is true while no account exists (the login page then shows the setup form) |
| `POST /setup` | none (rate limited) | Body `{ token, username, password }`: creates the first owner (only while no account exists) and signs in. 400 weak password / bad name, 401 wrong token, 403 already set up, 429 locked |
| `POST /login` | none (rate limited, per address and per account) | Body `{ username, password }` -> 200 `{ ok: true, limited }` + cookie, or 200 `{ ok: false, need2fa: true, challenge }`; then `{ challenge, code }` (authenticator or recovery code). `{ token }` alone only works while no account exists. 401 wrong credentials (same text for unknown user), 429 locked (`Retry-After`), 403 cross-origin, 415 not JSON |
| `POST /logout` | cookie | Destroys the session and clears the cookie |
| `POST /api/<channel>` | cookie or bearer | Body `{ "args": [ ... ] }` (JSON, `Content-Type: application/json`). Reply `200 { "ok": true, "data": ... }` or `200 { "ok": false, "error": "..." }` (same shape as IPC). Protocol errors use HTTP codes: 400 bad JSON / `args` not an array, 401, 403 cross-origin, 404 unknown channel, 405 not POST, 413 body too large (default 4 MiB, `NODEGSM_MAX_BODY`), 415, 429 |
| `GET /download/backup?folder=<id>&file=<name>.zip` | cookie or bearer | Streams a backup zip as an attachment. `folder` / `file` are validated by the backup service (`^\d+(\.deleted-\d+)?$` and `^[A-Za-z0-9._-]+\.zip$`), so nothing outside `<data>/backups` can be read |
| `GET /ws` (upgrade) | cookie or bearer, same-origin | Push channel. Every message is a JSON text frame `{ "ch": "<event>", "payload": ... }` for the events listed below (`status`, `console`, `consoleOut`, `logLines`, `removed`, `metrics`, `cluster:progress`, `discordBot`). Client frames are ignored. The server pings every 30 s; close code 4401 = session expired, 1001 = shutting down |
| `GET /`, `/index.html` and the other renderer files, `/assets/*` | cookie or bearer (except the login page, `styles.css`, `theme-boot.js`, the logo) | Static files with strict path confinement; unauthenticated `/` redirects to `/login.html` |

- **Credentials:** the browser uses the `nodegsm_session` cookie (`HttpOnly; SameSite=Strict; Path=/`, `Secure` when `--https` or `X-Forwarded-Proto: https`). Scripts can send `Authorization: Bearer <token>` instead (no Origin header needed, no cookie).
- **Cross-site clients (hosted web build):** a page whose exact origin is in `web.allowedOrigins` gets CORS headers (`Access-Control-Allow-Origin` = that origin, `Vary: Origin`, preflight `OPTIONS` -> 204; other origins -> 403). `POST /login` and `/setup` then also return `token`; send it as `Authorization: Session <token>` (HTTP, no CSRF check, no cookie) or as WebSocket sub-protocol `nodegsm.s.<token>`. `POST /logout` accepts the same header.
- **CSRF:** for cookie (and no-auth) requests the `Origin` header must be present and equal to `Host`; otherwise 403. JSON content type only; there is no CORS (no `Access-Control-*` headers).
- **Not available in web mode** (they throw an error, the UI hides them): `pickFolder`, `openFolder`, `backupOpenFolder`, `backupDownload` (use the HTTP download above), `pluginsInstallZip`, `pluginsInstallFolder`, `pluginsFolder`, `openExternal` (the browser opens links itself), `relaunch`, `dataLocation*` (a service is configured with `--data` / `NODEGSM_DATA`).
- **Example:** `curl -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d '{"args":["1"]}' http://127.0.0.1:8730/api/start`


## Web access channels (`web*`)
Served by `WebAccess.api(actor)` (`src/server/webAccess.js`), on `POST /api/<name>` for browser sessions and as IPC channels for the desktop window (local owner). They are not part of the `buildApi` table. Roles: **owner** = owner session or the desktop window.

| Channel | Args | Who | Returns / notes |
|---|---|---|---|
| `webStatus` | - | any | `{ accounts, setupNeeded, user, role, local, require2fa, limited }` |
| `serviceStatus` | - | desktop only | `{ supported, installed, running, status, mode }` of the Windows background task (src/main/service.js) |
| `serviceInstall` | `mode` | desktop only | `logon` (at sign-in) or `boot` (at Windows start, administrator); writes the launcher and creates the task, returns the status |
| `serviceUninstall` | - | desktop only | removes the task |
| `webServerStatus` | - | desktop only | `{ running, url, host, port, error, accounts }` of the embedded web server |
| `webAccount` | - | web account | own `{ username, role, totp, recoveryLeft, require2fa, limited }` |
| `webUsers` | - | owner | list of accounts (no hashes) |
| `webUserCreate` | `username, password, role, servers?` | owner | the new account; password 10+ characters; role `owner`, `admin`, `operator` or `viewer`; `servers` (operator / viewer only) = ids the account may use, omitted / `null` = all |
| `webUserServers` | `username, servers` | owner | list; limits an operator / viewer account to the given server ids (`null` = all); signs the user's sessions out |
| `webUserTotpBegin` | `username` | owner | `{ secret, uri }`: starts two-factor enrolment of any account (the desktop window shows the key) |
| `webUserTotpConfirm` | `username, code` | owner | `{ recoveryCodes }`: the first authenticator code turns 2FA on; the 8 recovery codes are shown once |
| `webUserRole` | `username, role` | owner | list; signs the user's sessions out; the last owner cannot be demoted |
| `webUserPassword` | `username, password` | owner | `true`; signs the user's sessions out |
| `webPasskeys` | - | - | (part of `webAccount`: `passkeys: [{ id, name, createdAt, lastUsed }]`, never the keys) |
| `webPasskeyBegin` | - | web account | WebAuthn creation options (rp = the page host, random user handle, attestation none); the challenge is single use and expires in 5 minutes; refused on IP addresses |
| `webPasskeyFinish` | `attestation, name?` | web account | verifies the credential; returns `{ recoveryCodes, passkeys }` (codes only when the account had none); lifts a limited session |
| `webPasskeyRemove` | `id, password` | web account | the remaining passkeys; refused when required 2FA would be left without a factor |
| `webUserPasskeysOff` | `username` | owner | list; removes all passkeys of an account (lost device) |
| `webUserTotpOff` | `username` | owner | list; for a lost phone |
| `webUserDelete` | `username` | owner | list; the last owner cannot be deleted |
| `webSessions` | - | any | owner: all sessions, others: own. Entries have a hashed `handle`, `user`, `role`, `ip`, `ua`, `created`, `last`, `current` (never the cookie) |
| `webSessionRevoke` | `handle` | owner (any) / own | number removed |
| `webSignOutOthers` | - | web account | number of other own sessions signed out |
| `webPasswordChange` | `old, new` | web account | needs the old password; other sessions signed out |
| `webTotpBegin` / `webTotpConfirm` | - / `code` | web account | `{ secret, uri }` / 8 recovery codes (shown once) |
| `webTotpDisable` | `password` | web account | refused while two-factor is required |
| `webTokenInfo` | - | desktop only | `{ token, source, usable }` |
| `webTokenRegenerate` | - | owner | writes a new `<data>/web-token` (refused when the token comes from `NODEGSM_TOKEN`) |

Channels not listed for viewers answer `403 { ok: false, error: "Your account is read-only (viewer)." }`; owner-only ones (`relaunch`, `eventLogClear`, `discordTest`, `discordBotTest`, `discordBotRestart`, plugin install / reload, catalogue install / refresh, data location) answer 403 to admins.

## Relay tunnel protocol
Defined in `relay/src/protocol.js`. The agent opens `wss://<relay>/agent` and sends JSON text frames (bodies base64).

| Frame | Direction | Fields |
|---|---|---|
| `hello` | agent -> relay | `id, ts, nonce, sig` where `sig = HMAC-SHA256(sha256(secret), id:ts:nonce)`; `ts` within 60 s, nonce used once. Bad auth closes with 4401, a second connection for the same id closes the old one with 4409 |
| `ok` | relay -> agent | `id` (the tunnel is up) |
| `req` / `res` / `err` | relay -> agent / back | `rid, method, path, headers, body` / `rid, status, headers, body` / `rid, status, message` (60 s timeout; body caps 4 MiB request, 16 MiB response) |
| `wsopen`, `wsopened`, `wsfail` | both | `sid, path, headers` / `sid` / `sid, status`; a refused app socket closes the browser socket with 4401 (401) or 4403 (403) |
| `wsmsg`, `wsclose` | both | `sid, data, bin` / `sid, code` |

Client side: `GET|POST https://<relay>/r/<id>/<path>` (a bare `/r/<id>` redirects to `/r/<id>/`). Only an allow-list of headers crosses the tunnel (never `Authorization`); `Host` and `Origin` are forwarded unchanged; `X-Forwarded-For` / `-Proto` are set by the relay. The relay rewrites `Set-Cookie ... Path=/` to `Path=/r/<id>/`. Relay-only endpoints: `GET /healthz`, `POST /enroll {code, name}` -> `{ ok, id, secret }` (public mode only). Unknown, offline and suspended agents all answer 502.
