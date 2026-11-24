# FaceLedger

FaceLedger is face-recognition credit tracking ("baki khata") for shops. When a registered customer walks in, the shop's camera recognises them. The screen then shows **how much they owe** and **what they usually buy**. Staff record sales, payments and SMS reminders from the same screen.

It is **HTML software**, sold as a service, in two editions:

### Offline edition: one .htm file, no server (start here)
- **One file:** you give each shop `FaceLedger.htm` (one 11 MB file) to open in Chrome or Edge on a Windows or Linux PC.
- **30-day keys:** you sell keys from your private `FaceLedger-KeyGenerator.htm`. Keys are signed, tied to the shop's Install ID, and protected against date tricks.
- **No server:** everything runs and is stored offline on the shop PC.
- **Guides:** **[docs/OFFLINE-GUIDE.md](docs/OFFLINE-GUIDE.md)** (for you) and **[docs/OFFLINE-SHOP-GUIDE-bn.md](docs/OFFLINE-SHOP-GUIDE-bn.md)** (for shops).
- **Build:** `cd offline && npm ci && npm run build` produces `dist/FaceLedger-template.htm` and `dist/FaceLedger-KeyGenerator.htm`.

### Server edition: when you're ready to run a server
Adds multi-device sync, Android phones and tablets, automatic SMS, cloud backup and CCTV over the network. The same app runs:

| Where | How the shop gets it | Cameras |
|---|---|---|
| **Android** phone or tablet | Open `https://your-domain/app/` in Chrome, then tap **Install app** | Phone/tablet camera, or CCTV through a camera bridge |
| **Windows / Linux** in a browser | Same link in Chrome or Edge, then **Install app** | USB webcam, or CCTV through a camera bridge |
| **Windows / Linux** desktop program (optional) | Installer (`.exe`, `.AppImage`, `.deb`) | USB webcam and CCTV read directly. The PC can also act as the camera bridge for the shop's phones. |

All three use the same screens, business rules and data. A shop can mix them, for example a desktop at the counter and the owner's phone. Everything syncs.

```
                 ┌────────────────────── Shop's network ──────────────────────┐
 CCTV / DVR ───▶ │ Camera bridge (any PC)  ══ WebRTC, direct & encrypted ══▶  │ Phone / tablet / PC
 (RTSP)          │   reads cameras with ffmpeg                                  │ web app or desktop app
                 └──────────────┬───────────────────────────────────┬─────────┘   • face recognition on device
                                │ only says "hello" (signaling)      │ sync       • works offline
                                ▼                                    ▼
                     ┌──────────────────────────────────────────────────────────┐
                     │ Your FaceLedger server: hosts the web app, licences, sync,│
                     │ encrypted cloud copy, SMS reminders, admin panel          │
                     └──────────────────────────────────────────────────────────┘
```

## Folders

| Folder | What it is |
|---|---|
| `server/` | Central server: web app hosting, activation, signed licences, sync, SMS, camera-bridge signaling, admin panel, Docker deployment |
| `offline/` | Builds the **offline edition**: the single-file shop app (SQLite in the browser, face models inside) and the seller's Key Generator |
| `web/` | Builds the installable web app (PWA) from the shared app code. Data lives in SQLite running inside the browser. |
| `desktop/` | Desktop program (Electron, Windows and Linux). `desktop/src` is also **the shared app code**: screens (`renderer/`) and business logic (`main/`). |
| `bridge/` | Camera bridge: a small program that streams CCTV cameras to phones and browsers |
| `shared/` | Logic used everywhere: money, data rules, face matching, phone/SMS helpers, licences. Edit here, then run `node scripts/sync-shared.js`. |
| `docs/` | Provider guide, Bangla shop guide, privacy notice |

## Features

**For shops**
- **Recognition:** customers are recognised from a phone, tablet or webcam camera, or from CCTV through a camera bridge (up to 4 cameras).
- **Registration:** a new face shows a "Register" prompt. The app collects 5 good-quality face samples automatically and requires the customer's consent.
- **Customer screen:** amount due, the items they usually buy (tap one to sell it again), and full history.
- **Recording money:** sales with several items, partial payment and method (cash, bKash, Nagad, card). Payments, due adjustments and cancellations (which need a reason) are also recorded.
- **Receipts and statements:** printed on 58 mm, 80 mm or A4.
- **SMS reminders:** in Bangla or English, to one customer or to everyone who owes money.
- **Reports:** sales, cash collected, credit given, dues collected, outstanding total, top items, per-staff and day-by-day. Export to CSV or print.
- **Staff logins:** PIN per person. Roles are owner, manager and cashier, with an activity log.
- **Language:** full Bangla interface with an English toggle.
- **Offline:** works without internet and syncs when the connection returns.

**For you (the provider)**
- **Shop accounts:** activation keys, paid months, number of devices and monthly SMS quota per shop.
- **Shop management:** extend, suspend or resume a shop, remove lost devices, see each shop's last sync and SMS use.
- **Licences:** signed (Ed25519). Expired shops get a 7-day grace period, then read-only mode (view accounts and take payments only).
- **One deployment:** `docker compose up -d` serves the web app, the API and the admin panel together.

## Camera bridge in short

A browser can't read a CCTV/RTSP stream directly, and a secure web page isn't allowed to fetch from a plain local-network address. The bridge solves both:
1. **Pairing:** run the bridge on any PC in the shop and type the 8-digit code shown in the app (**Settings → Cameras → Pair a camera bridge**).
2. **Connecting:** phones, tablets and browsers then connect to it **directly over WebRTC**, which is encrypted and works over the shop's Wi-Fi. Your server only introduces the two sides, so **video never goes through your server** and costs you no bandwidth.
3. **Built into the desktop app:** a PC running the FaceLedger desktop app can be the bridge too. Tick *Share this PC's CCTV cameras*.
4. **Limits on what it opens:** the bridge only opens `rtsp://` or `http(s)://` camera addresses requested by devices of its own shop.

## Robustness

| Risk | How it's handled |
|---|---|
| Internet down | Data is saved on the device first and synced later. The app shell and face models are cached by a service worker, so the app opens offline. |
| Two devices change data | Sales and payments are append-only and never overwritten. Profile edits use last-write-wins. Tests cover two devices editing offline. |
| Wrong customer shown | A match must be clearly better than the next customer (guards against look-alikes) and must hold over 3 of 5 frames. Small faces are ignored. |
| Bad enrolment photos | Quality checks on size, confidence, facing the camera, tilt and sample variety. |
| Money rounding | All amounts are integer paisa. The server rechecks every sale total. |
| Phone clears its storage | The app asks for persistent storage, and the cloud copy restores everything when the device is activated again. |
| Tampering | The server validates every change and keeps shops isolated. Only the server sets SMS status. Licences are signed. |
| Camera, network or bridge drops | Automatic reconnects with backoff, a watchdog on streams, frames dropped for slow devices instead of queuing, and bridges re-announced to devices. |
| Server data loss | Data encrypted at rest (AES-256-GCM), 14 days of daily snapshots. |

## Tests

```bash
cd server  && npm ci && npm test   # 14 tests: licences, sync conflicts, encryption, SMS, bridge pairing, signaling isolation
cd desktop && npm ci && npm test   # 8 tests: business rules, two devices syncing, RTSP reader, offline keys/expiry/clock
cd offline && npm ci && npm run build && npm test <face.y4m>   # real Chrome opening the .htm from disk: keys, renewal, clock, backup/restore, tampered copy
cd offline && node test/powercut.js                              # Chrome force-killed mid-sales, damaged/garbage saves: data intact, dues add up
cd offline && xvfb-run -a node test/autobackup.js                # real folder dialog + permission prompt (needs xdotool), restart, resume
cd bridge  && npm ci
cd web     && npm ci && npm run build && npm test   # real Chrome: webcam, CCTV via bridge, reload, phone layout, 2nd device
cd desktop && xvfb-run -a node test/smoke/run.js <face.mp4> <other.mp4>   # real desktop app end to end
```

`web/test/make-test-videos.js` creates the test camera videos from the face library's own demo photo. GitHub Actions (`.github/workflows/build.yml`) runs everything and builds:
- the Windows installer
- the Linux AppImage and `.deb`
- the camera bridge for Windows and Linux

## Start here

See **[docs/PROVIDER-GUIDE.md](docs/PROVIDER-GUIDE.md)**. For shop owners: **[docs/SHOP-GUIDE-bn.md](docs/SHOP-GUIDE-bn.md)**. For the shop wall: **[docs/PRIVACY-NOTICE-bn.md](docs/PRIVACY-NOTICE-bn.md)**.

## Limits to be honest about

- **Camera position matters most.** Use face height, facing the door or counter. Overhead dome cameras recognise poorly. Staff should glance at the photo before taking money.
- **Phones are slower** than PCs at recognition (about 1–3 checks per second on a mid-range Android). That's fine at the counter, but use a PC or bridge setup for busy doors.
- **Web app printing** uses the browser's print window, which asks each time. The desktop program can print silently to a thermal printer.
- **Face data is sensitive personal data.** Bangladesh's Personal Data Protection Ordinance 2025 treats biometric data as sensitive and requires consent, and transfers abroad need government approval. **Host the server in Bangladesh** and get legal advice for your service terms.
