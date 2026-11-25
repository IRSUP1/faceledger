# FaceLedger for Android

A native Android app (`.apk`) that wraps the **offline edition** — the same
self-contained build shops run today (all screens, rules, the SQLite engine and
the face-recognition models in one file, stored on the device in IndexedDB).
It keeps the 30-day key model, the plan tiers and the optional at-rest
encryption. Nothing is hosted; the whole app lives inside the APK and runs with
no internet.

It is a [Capacitor](https://capacitorjs.com) wrapper: the app runs in a system
WebView served from a secure local origin (`https://localhost`), which is what
lets the camera (`getUserMedia`), IndexedDB storage and the service worker all
work. Camera permission is requested the first time face recognition starts.

## What you get

- One installable `.apk` you hand to a shop like you hand them the `.htm` today.
- Fully offline. The phone's own camera is the recogniser's input (rear camera
  by default; the camera settings let you pick another).
- The shop enters a 30-day key in **Settings → About**, exactly as on the PC.

## Build the APK

You need the Android SDK, which is **not** in the Claude sandbox and whose
servers are firewalled there — so the APK is built either in CI or on your own
machine. The easy path is CI.

### Option A — GitHub Actions (no Android Studio needed)

1. Push this repo to GitHub.
2. For a build that accepts the keys you sell, add the repository **secret**
   `FL_SELLER_PUBKEY` = your Key Generator vault's public key (base64), and
   optionally the repository **variables** `FL_SELLER_NAME` / `FL_SELLER_PHONE`
   (shown to shops as who to contact for a new key).
   - To get your public key: open your `FaceLedger-KeyGenerator.htm`, your vault
     go to **Backup** and click **Copy public key**.
   - With no secret set, CI still builds, but in **demo/trial-only** mode — the
     app runs on the free trial and will not accept real keys.
3. Run the **Build Android APK** workflow (Actions tab → Run workflow), or just
   push. Download the `faceledger-debug-apk` artifact when it finishes.

The debug APK is installable by sideloading (see below). For a Play Store /
production release, sign it — see "Signing" at the bottom.

### Option B — Local build

```bash
# prerequisites: Node 20+, JDK 21, Android SDK (ANDROID_HOME set)

# 1. install deps (once)
npm --prefix ../offline install
npm install

# 2. build + personalise the offline template into www/, then sync the native project
#    production build: export your Key Generator public key first
export FL_SELLER_PUBKEY="<base64 public key>"   # omit for a demo/trial build
export FL_SELLER_NAME="Your Name" FL_SELLER_PHONE="01XXXXXXXXX" FL_TRIAL_DAYS=30
npm run sync

# 3. build the APK
cd android && ./gradlew assembleDebug
# -> android/app/build/outputs/apk/debug/app-debug.apk
```

Or open it in Android Studio: `npm run open`, then Run.

## Install on a phone (sideload)

1. Copy `app-debug.apk` to the phone (USB, a chat app, a download link).
2. On the phone, allow "Install unknown apps" for the file manager / browser.
3. Tap the APK to install. Launch **FaceLedger**, allow the camera when asked.

## Configuration

`scripts/prep-www.js` reads these environment variables when preparing the app:

| Variable | Meaning | Default |
|----------|---------|---------|
| `FL_SELLER_PUBKEY` | base64 ed25519 public key from your Key Generator vault. Required for a build that accepts keys you issue. | (demo key) |
| `FL_SELLER_NAME` / `FL_SELLER_PHONE` | contact shown to shops for buying a key | empty |
| `FL_TRIAL_DAYS` | free trial length before a key is needed | 30 |

## Notes & trade-offs

- **Why the offline edition, not the web PWA?** The web edition's licensing is
  server-based; the offline edition carries the 30-day key model, so it matches
  how you sell. It also uses IndexedDB (no cross-origin-isolation headers
  needed), which is robust across WebView versions.
- **Performance.** Face detection uses TF.js on the WebGL backend inside the
  WebView; it runs best on a phone with an up-to-date Android System WebView
  (updatable from the Play Store). Detection pauses automatically when the app
  is in the background to save battery.
- **Launch time.** The offline edition is one ~12 MB HTML file parsed at launch
  (~1–2 s on a modern phone); it is bundled in the APK, not downloaded.

## Signing key (keep it)

Every build is signed with `android/app/faceledger-debug.keystore`, which is kept
in the repo. Android only installs an update over an app signed with the same key,
so this is what lets a newer APK (for example, the one with your seller key added
later) install over the old one **without the shop losing its data**. Don't delete
or replace this file. Keep the repository private.

## Signing a release APK

The CI build produces a *debug* APK (sideload-ready, not Play-Store-ready). For
a signed release:

```bash
cd android
./gradlew assembleRelease   # then zipalign + apksigner with your keystore
```

Create a keystore once (`keytool -genkey -v -keystore faceledger.jks ...`) and
wire it into `android/app/build.gradle` `signingConfigs`, keeping the keystore
and passwords out of git (use CI secrets). Never commit `*.jks` / `*.keystore`.
