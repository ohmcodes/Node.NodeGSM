# Relay: reach NodeGSM from anywhere without opening a port

The relay is a small server you host somewhere (a VPS, a home server, Docker). NodeGSM **dials out** to it, and your browser, another computer or the phone app open an address on the relay that is tunnelled to your NodeGSM. Nothing has to be opened or forwarded at the place where the game servers run.

```
 browser / phone app / other PC  ──https──►  relay  ◄──outbound WebSocket──  NodeGSM (desktop app or headless server)
        https://relay/r/<id>/                                                   still does login, 2FA and permissions
```

You can reach NodeGSM three ways, and they work at the same time:

| Way | Needs | Notes |
|---|---|---|
| Direct, browser or phone app | Port forwarded / reverse proxy on the NodeGSM side | Settings > Web access (unchanged) |
| Through the relay, browser or phone app | A relay + Settings > Relay | No open port; recommended |
| The desktop app itself | Nothing | Always works |

The two switches are independent: **Allow access from a web browser** (hosts the page on this PC) and **Connect to a relay** (outbound only). With only the relay on, the local web server listens on this computer only (nobody on the LAN can reach it).

## What the relay can and cannot see
- The relay only authenticates **agents** (NodeGSM installs) and passes requests through. Your accounts, passwords, two-factor, passkeys and per-server permissions are checked by NodeGSM, not by the relay. The shared access token never works through a relay.
- With TLS ending at the relay, **whoever runs the relay can technically read the traffic**, including a web login. Host your own, or only use one run by someone you trust. Passkeys and two-factor still protect an account against password theft. End-to-end encryption is not part of this version.
- The relay stores only `sha256(secret)` per agent, never the secret itself.

## Run your own relay (personal use)
```powershell
npm run relay                              # or: node src/relay/index.js   (default 127.0.0.1:8740)
node src/relay/index.js add-agent my-pc    # prints the id and the secret once
```
Docker: `docker compose -f deploy/relay/docker-compose.yaml up -d --build`, then
`docker compose -f deploy/relay/docker-compose.yaml exec relay node src/relay/index.js add-agent my-pc`.

Put nginx or Caddy with TLS in front ([deploy/relay/nginx.conf.example](../deploy/relay/nginx.conf.example)). It **must keep the `Host` header** and pass WebSocket upgrades, and you start the relay with `RELAY_TRUST_PROXY=1` so rate limits use the real client address.

Then in the NodeGSM desktop app: Settings > Web access > **Relay**: tick *Connect to a relay*, enter the relay address, the id and the secret, Save. The status line shows *Connected* and the address to use: `https://relay.example.com/r/<id>/`. The relay connection waits until an owner account exists (Web access > Accounts).

A headless / Docker NodeGSM joins with `NODEGSM_RELAY_URL`, `NODEGSM_RELAY_ID`, `NODEGSM_RELAY_SECRET` (see [.env.example](../.env.example)).

## Relay front page (optional)
The NodeGSM web UI itself is always available at `https://<relay>/r/<id>/`. With `RELAY_WEB=1` the relay also shows a small front page at `https://<relay>/` where you enter an agent id (or pick a remembered one) and are taken there, so nothing has to be hosted separately. Remembered ids stay in the browser. The page never lists agents and does not check whether one exists. Default is off (the root answers with a plain text line).

## Offer a relay to other people
Set `RELAY_MODE=public`. Each NodeGSM install is its own tenant (own id and secret, own `/r/<id>/` address, nothing shared).

1. Create a one-time invite: `node src/relay/index.js invite 24` (valid 24 hours).
2. The user enters your relay address and the code in Settings > Web access > Relay and clicks **Get id and secret**; NodeGSM redeems it at `POST /enroll` and stores the id and secret.
3. Manage tenants: `list`, `suspend <id>`, `resume <id>`, `revoke <id>`.

Limits per agent (defaults in `RELAY_*`, overridable per agent in `agents.json` under `limits`): concurrent browser sockets (20), requests per minute (600), traffic per day (2 GB), and **backup downloads over the relay are blocked** unless `RELAY_ALLOW_DOWNLOADS=1`. There is also a per-IP flood limit, an attempt limiter on enrol and agent logins, and an unknown agent id looks exactly like an offline one (no id enumeration). Be clear with your users that you can technically see their traffic (see above).

## Host the web UI separately (static host)
Instead of using the relay's own pages you can put the web UI on any static host (GitHub Pages, Netlify, nginx):
1. `npm run build:web` and upload the `dist-web/` folder.
2. In NodeGSM > Settings > Web access > **Allowed web pages** add the address of that site (e.g. `https://nodegsm.example.com`). A headless server uses `--allow-origin` or `NODEGSM_ALLOWED_ORIGINS`. Without this nobody can use the site against your NodeGSM.
3. Open the site, choose *Through a relay* (relay address + agent id) or *Directly* (a server address with a forwarded port), then sign in as usual.
The relay needs no setting for this; it passes the cross-site headers through. Backup downloads are not available this way. Because the page and the server are different sites, the sign-in is a session token kept in the tab (closing the tab signs out).

## Phone app
- **Installable web app (PWA):** open the relay or direct address in the phone browser over HTTPS and choose *Add to Home screen* / *Install app*.
- **Android app (APK):** `mobile/` is a Capacitor shell with a connection list (relay or direct, https only); see [mobile/README.md](../mobile/README.md). The debug APK builds locally; it has not been tested on a phone yet.

## Troubleshooting
| Symptom | Cause |
|---|---|
| Status *Create an owner account first* | The relay waits for an owner account (Web access > Accounts). |
| *The relay refused the id / secret* | Wrong, revoked or suspended agent. |
| *Another NodeGSM is using the same relay id* | Two installs share one id; give each its own. |
| 502 on the relay address | The agent is not connected (PC off, relay toggle off, no internet). |
| Login works but the page loops back to login | The proxy in front of the relay changes `Host`; keep `proxy_set_header Host $host`. |
| 429 | A per-agent or per-IP limit was reached; wait a minute or raise the `RELAY_*` limits. |
