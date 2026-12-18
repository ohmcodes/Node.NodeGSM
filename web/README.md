# NodeGSM web (publishable site)

The NodeGSM web UI as plain static files. It holds **no data and no secrets**: it only asks for a relay address + your agent id (or a direct server address), then talks to *your* NodeGSM through the relay. Sign-in, 2FA, passkeys and permissions are done by your NodeGSM, not by this site.

```
browser / phone ──► this site (static files) ──https──► relay ◄──outbound── your NodeGSM
```

This folder is self-contained: the Caddy config, compose file and `.env.example` are here, and the site itself is generated into `web/site/` (gitignored).

## 1. Get the site files
From the repository root:
```powershell
npm run build:web                                         # -> web/site/
# For a service you run, pre-fill your relay address on the connect page:
$env:WEB_RELAY_URL = "https://relay.example.com"; npm run build:web
```
Or download `nodegsm-web.zip` from a GitHub Release and unzip it to `web/site/`.

## 2. Publish it (pick one)
- **Docker + automatic HTTPS (this folder):** `cp .env.example .env` (set `WEB_DOMAIN`), then `docker compose up -d`. Ports 80 + 443.
- **Any static host:** upload the contents of `web/site/` to GitHub Pages, Netlify, Cloudflare Pages, nginx, S3 ...

It must be served over **HTTPS**.

## 3. Let your NodeGSM accept this site (once per NodeGSM)
In NodeGSM > Settings > Web access > **Allowed web pages**, add the exact address of this site (for example `https://nodegsm.example.com`). Without it the browser's cross-site check refuses the connection. A headless server uses `--allow-origin` or `NODEGSM_ALLOWED_ORIGINS`.

> If you run a service for other people, every user has to do this step in their own NodeGSM. If you would rather avoid it, use the relay's own front page (`RELAY_WEB=1` in `relay/`): it is served from the same address as the relay, so no allow-list entry is needed.

## Security notes
- 2FA is set up in the user's own NodeGSM (account page); turn on *Require two-factor* there so every account must have it.
- Whoever runs the relay terminates TLS and can technically see traffic passing through it, including a login, until end-to-end encryption exists. Say so in your terms if you offer it to others.
- Passkeys (fingerprint / face on a phone) are tied to the address the page is opened at. Behind a separately hosted site this combination is **not tested yet**; use the authenticator app, or the relay's own front page.

More: [../docs/GUIDE-relay.md](../docs/GUIDE-relay.md), [../relay/README.md](../relay/README.md).
