# NodeGSM relay

A small public server. **NodeGSM connects out to it**, so the web UI and the phone app reach your NodeGSM from anywhere without opening a port at home. Login, 2FA, passkeys and permissions stay in NodeGSM: the relay only passes traffic through.

```
phone APK / browser ──https──► relay + Caddy ◄──outbound WebSocket── NodeGSM (desktop app or headless)
                         https://<domain>/r/<id>/
```

This folder is **self-contained**: copy just `relay/` to the machine that has the public IP. It needs only Node 20+ (or Docker) and the `ws` package. (The tunnel protocol, `src/protocol.js`, is also used by the app in `../src/main/relayAgent.js`; if you change it, change both.)

## Run it with Docker + automatic HTTPS (recommended)
1. A DNS name pointing at the machine's public IP (`relay.example.com`; a free DuckDNS name works). Open ports **80 and 443** to this machine (80 is needed for the certificate). Nothing else.
2. In this folder:
   ```bash
   cp .env.example .env        # set RELAY_DOMAIN=relay.example.com
   docker compose up -d --build
   ```
   Caddy fetches and renews a Let's Encrypt certificate and forwards to the relay (Host header and WebSockets are handled).
3. Create an agent for your NodeGSM (prints the id and secret **once**):
   ```bash
   docker compose exec relay node src/index.js add-agent my-pc
   ```
4. In the NodeGSM desktop app: Settings > Web access > create the owner account, then **Relay**: tick *Connect to a relay*, enter `https://relay.example.com`, the id and the secret, Save. The status should say *Connected*.
5. Use `https://relay.example.com/r/<id>/` in the phone app (**Connections > add**) or any browser. With `RELAY_WEB=1` (default in the compose file) `https://relay.example.com/` also has a page where you type the id.

Check: `https://relay.example.com/healthz`. Logs: `docker compose logs -f relay caddy`.

## Run it without Docker
```bash
cd relay
npm ci --omit=dev
RELAY_HOST=127.0.0.1 RELAY_TRUST_PROXY=1 RELAY_WEB=1 node src/index.js
node src/index.js add-agent my-pc
```
Then put TLS in front: Caddy (`Caddyfile`) or nginx (`nginx.conf.example`; it **must keep the `Host` header** and pass the WebSocket upgrade headers). From the repository root `npm run relay` does the same.

## Commands
| Command | What it does |
|---|---|
| `node src/index.js add-agent <name>` | create an agent, prints id + secret once |
| `node src/index.js invite [hours]` | one-time enrol code (`RELAY_MODE=public`) |
| `node src/index.js list` / `suspend <id>` / `resume <id>` / `revoke <id>` | manage agents |

## Settings (`.env`)
`RELAY_DOMAIN`, `RELAY_MODE` (`private` / `public`), `RELAY_WEB`, `RELAY_MAX_CLIENTS`, `RELAY_REQ_PER_MIN`, `RELAY_BYTES_PER_DAY`, `RELAY_ALLOW_DOWNLOADS`. Data (agents, invites) lives in the `relay-data` volume (`RELAY_DATA`): **back it up**, or you must enrol the agent again.

## Security notes
- Whoever runs the relay terminates TLS and can technically read the traffic. Run your own.
- Use 2FA on the owner account: the relay address is public.
- Backup downloads are blocked through the relay by default (`RELAY_ALLOW_DOWNLOADS=1` to allow).

More: [../docs/GUIDE-relay.md](../docs/GUIDE-relay.md).
