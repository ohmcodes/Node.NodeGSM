# Changelog

The full, detailed changelog lives in [FEATURES.md](FEATURES.md#changelog) (newest first; the website parses that format). Summary of recent changes:

- **2026-12-17** - `web/` folder: the hosted web site is built into `web/site/` and can be published with Docker + Caddy or any static host; `nodegsm-web.zip` is attached to releases.
- **2026-12-17** - The relay now lives in its own self-contained `relay/` folder with a Docker + Caddy setup (automatic HTTPS); `deploy/relay` removed.
- **2026-12-17** - Docs: how the phone app connects (relay vs port forwarding) and hosting the relay on free hosting.
- **2026-12-17** - Docker image on GitHub Packages (`ghcr.io/ohmcodes/node.nodegsm`), built by a workflow that deletes all older versions and keeps only the newest.
- **2026-12-03** - Hosted web build (`npm run build:web`): the web UI on any static host, connecting to a relay or a forwarded NodeGSM; opt-in allowed pages and a session token for cross-site use.
- **2026-12-02** - Discord live status board: one self-editing embed per server (status, players, CPU / RAM, FPS / tick, latency).
- **2026-12-02** - Relay: NodeGSM can connect out to a relay you host so the browser, another PC or the phone reach it without an open port; mobile layout, installable web app and an Android shell (`mobile/`).
- **2026-11-27** - Passkeys (WebAuthn); Steam login, operator role, per-server permissions, background start, mcrcon-style RCON; version 0.0.1.
- **2026-11-25** - Install plugins from the website (`nodegsm://` links).
