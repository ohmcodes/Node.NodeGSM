# Releasing NodeGSM

Everything that ships, how it is built, and where it ends up. Run `npm test` before any release.

| Artifact | Built by | Where it goes | Automatic? |
|---|---|---|---|
| Windows installer + portable exe | `.github/workflows/release.yml` (or `npm run dist`) | GitHub Release assets | yes, on a `v*` tag |
| Docker image (web / Linux) | `.github/workflows/docker.yml` | `ghcr.io/ohmcodes/node.nodegsm` | yes, on push to `main` and on `v*` tags |
| Android APK | `mobile/build-apk.ps1` (`npm run apk`, `npm run apk:release`) | attach to the GitHub Release by hand | no, built locally |
| Relay image | `relay/Dockerfile` | your own server (or a registry you choose) | no |
| Hosted web site (`web/`) | `npm run build:web`; `nodegsm-web.zip` is attached to every GitHub Release | any static host, or `web/docker-compose.yaml` (Caddy, HTTPS) | zip: yes, on a `v*` tag |
| Games (plugins) | Catalogue repo `.github/workflows/catalogue.yml` | the catalogue the app downloads | yes, in that repo |
| Website | Website repo | your host | see that repo |

All GitHub workflows have been written but **not yet run on GitHub**. Expect a small fix on the first run and watch the Actions tab.

## 0. Checklist before every release
1. `npm test` passes (needs `..\Node.NodeGSM.Catalogue\plugins`, or set `NODEGSM_BUNDLED_PLUGINS`).
2. `FEATURES.md` changelog, `CHANGELOG.md`, `README.md` and any affected docs are updated (project rule).
3. The Catalogue repository is **public** (the release workflow checks it out to run the tests).
4. Working tree is clean and pushed: `git status -sb`.
5. Pick the version (see below) and bump it in **one place**: `package.json`.

## 1. Version numbers
- App version = `package.json` `version`. Tag = `v<version>`; the release workflow fails if they differ.
- Bump with `npm version patch|minor|major` (creates the commit and the tag), or edit `package.json` yourself and tag by hand.
- A tag with a dash (`v0.2.0-beta.1`) is published as a **pre-release**.
- Android has its own `versionCode` (integer, `mobile/android/app/build.gradle`): raise it by 1 for every APK you publish.

## 2. Windows installer and portable exe
**Normal way (CI):**
```powershell
npm version patch          # or minor / major; commits and creates the tag vX.Y.Z
git push origin main --follow-tags
```
The `Release` workflow runs the tests, builds `NodeGSM Setup X.Y.Z.exe`, `NodeGSM X.Y.Z.exe` (portable), the `.blockmap` and `latest.yml`, and creates the GitHub Release with generated notes. To rebuild an existing tag: Actions > Release > Run workflow > enter the tag.

**Local build** (to test the installer first):
```powershell
npm ci
npm run dist               # output in dist\ (about 84 MB each)
```
Builds are **unsigned**, so Windows SmartScreen warns users. Code signing needs a certificate: set `CSC_LINK` and `CSC_KEY_PASSWORD` (and remove `signAndEditExecutable: false` in `package.json`).

## 3. Docker image (GitHub Packages)
The `Docker image` workflow builds the headless web-mode image (`linux/amd64`) and pushes:
- `ghcr.io/ohmcodes/node.nodegsm:latest` on every push to `main`
- `ghcr.io/ohmcodes/node.nodegsm:X.Y.Z` on every `v*` tag

After each push a `cleanup` job **deletes all older package versions and keeps only the newest one**. So an old version tag disappears when a newer image is pushed: tell users to use `latest`, or pin the digest.

First-time setup: the package starts **private**. After the first successful run open GitHub > your profile > Packages > `node.nodegsm` > Package settings and make it public (and link it to the repository). Users then run:
```powershell
docker pull ghcr.io/ohmcodes/node.nodegsm:latest
```
Local test: `docker build -t nodegsm .` then `docker compose up -d --build`.

## 4. Android APK
Needs Node 20+, the Android SDK and JDK 17 or 21 (`build-apk.ps1` finds them itself; JDK 22+ does not work with Gradle 8.2).
```powershell
cd mobile
npm install
npm run apk                # debug APK, for testing (installable, not for the store)
```
**Shipping (signed) APK:**
```powershell
npm run keystore           # ONCE: asks for a password, creates nodegsm-release.jks + keystore.properties
npm run apk:release        # mobile\android\app\build\outputs\apk\release\app-release.apk
```
- **Back up `nodegsm-release.jks` and its passwords.** Updates must be signed with the same key; if it is lost, users must uninstall and reinstall. Both files are gitignored: never commit them.
- Without the key, the release APK is unsigned and Android refuses to install it.
- Attach the APK to the GitHub Release by hand (Releases > the tag > Edit > upload). Rename it, e.g. `NodeGSM-X.Y.Z.apk`.
- The APK has not been tested on a phone yet: install the debug build first.
- For Google Play you would need an `.aab` (`gradlew bundleRelease`) and a Play developer account; not set up.

## 5. Relay server image
```powershell
cd relay
docker build -t nodegsm-relay .      # the relay folder is self-contained (context = relay/)
```
Or `docker compose up -d --build` in `relay/`: relay + Caddy with automatic HTTPS ([relay/README.md](../relay/README.md)). There is no workflow for it; to publish it to GHCR, copy `docker.yml`, set `context: relay` and the package name. Guide: [GUIDE-relay.md](GUIDE-relay.md).

## 6. Hosted web build (static site)
```powershell
npm run build:web          # writes web\site\
```
Upload `web\site\` to GitHub Pages, Netlify, nginx or any static host. The server or relay it connects to must allow the site's origin (Settings > Web access > Allowed web pages, or `NODEGSM_ALLOWED_ORIGINS`).

## 7. Catalogue (games) and Website
These are separate repositories with their own flow:
- **Catalogue** (`Node.NodeGSM.Catalogue`): merging a plugin pull request publishes the list; the workflow validates it. If the plugin *format* changes here (`PLUGINS.md`, `src/main/plugins.js`), port the validator to `scripts/lib/validate.js` there and mirror `PLUGINS.md`.
- **Website** (`Node.NodeGSM.Website`): after changing `FEATURES.md` here, run `npm run sync:app` in the Website repo to refresh its Features page and changelog, then deploy it.

## 8. After publishing
1. Open the Release page and check that the installer, portable exe, `latest.yml` (and the APK) are attached.
2. Download the installer on a clean PC (or VM) and start it once.
3. `docker pull ghcr.io/ohmcodes/node.nodegsm:latest` and start it; the log prints the access token.
4. Add known limits to the release notes: features marked 🧪 in `FEATURES.md` are not yet tested against real game servers / real Discord; the Linux version has not run on a real Linux host; the APK has not been tested on a phone.

## Troubleshooting
| Problem | Fix |
|---|---|
| Release workflow: "Tag does not match package.json version" | Bump `package.json` (`npm version`), delete the wrong tag (`git tag -d vX; git push origin :refs/tags/vX`), tag again. |
| Release workflow cannot check out the Catalogue | Make `ohmcodes/Node.NodeGSM.Catalogue` public. |
| Docker push: "permission denied" | Repo Settings > Actions > General > Workflow permissions: allow read and write; check the package is linked to the repo. |
| Docker cleanup job fails | The package must exist first (the push job creates it); the cleanup job needs `packages: write`. |
| APK build: "Please set the JAVA_HOME" | Use `npm run apk` (the script finds the JDK); `JAVA_HOME` must be the folder that contains `bin\java.exe` (for example `C:\Java\jdk-17.0.21+9`, not `C:\Java`). |
| "keystore password was incorrect" | `keystore.properties` and the `.jks` disagree. Delete both and run `npm run keystore` again (it writes both with the same password). Only safe before you have published a signed APK. |
| Release APK will not install | It is unsigned: create the keystore (`npm run keystore`) and rebuild. |
| SmartScreen warning on the exe | Expected without code signing; see section 2. |
