# NodeGSM mobile (Android)

A thin [Capacitor](https://capacitorjs.com/) shell. It keeps a list of connections on the phone and opens the chosen NodeGSM full screen. Everything else (sign-in, two-factor, passkeys, permissions) is the normal NodeGSM web UI, so the app never stores your password.

- **Relay** connection: `https://<relay>/r/<agent id>/` (no open port at home; see `docs/GUIDE-relay.md`).
- **Direct** connection: `https://<your address>/` (port forwarded or behind your own reverse proxy; see `docs/GUIDE-web-linux.md`).

Only `https://` addresses are accepted. The APK never talks to the desktop app directly: it needs a relay or a forwarded port + HTTPS (comparison, free-hosting notes and tunnels in [docs/GUIDE-relay.md](../docs/GUIDE-relay.md#how-the-phone-app-apk-connects-relay-or-port-forwarding)). Inside the app the web UI shows a small **Connections** button (the user agent contains `NodeGSMApp`) that returns to the list.

## Build the APK
Needs Node 20+, the Android SDK (Android Studio) and **JDK 17 or 21** (Gradle 8.2 in the Capacitor 6 project cannot run on JDK 22+; Android Studio 2026 bundles JDK 25, so point `JAVA_HOME` at a 17 / 21 JDK, for example `C:\Java\jdk-17.0.21+9`).

```powershell
cd mobile
npm install
npx cap add android     # once; creates mobile/android
npm run apk             # mobile/android/app/build/outputs/apk/debug/app-debug.apk
```

`npm run apk` finds JDK 17/21 and the Android SDK itself (`build-apk.ps1`), so `JAVA_HOME` need not be set.

### Shipping (release) APK
```powershell
npm run keystore        # once: asks for a password, creates nodegsm-release.jks + keystore.properties (both gitignored)
npm run apk:release     # mobile/android/app/build/outputs/apk/release/app-release.apk (signed)
```
Back up `nodegsm-release.jks` and its password: app updates must be signed with the same key. Without `keystore.properties` (or the `NODEGSM_KEYSTORE*` env vars) the release APK comes out unsigned and cannot be installed. Raise `versionCode` in `android/app/build.gradle` for every release you publish. The APK is built locally (no CI).

## Status
The debug APK builds (`BUILD SUCCESSFUL`, about 3.7 MB, 2026-12-03). It has **not been installed on a phone and has no automated tests yet**, so the connection screen and the in-app *Connections* button are unchecked on a device. The relay and web parts it connects to are tested (`npm test`).
