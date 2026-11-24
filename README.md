# FaceLedger

FaceLedger is face-recognition credit tracking ("baki khata") for shops. When a registered customer walks in, the shop's camera recognises them. The counter screen then shows **how much they owe** and **what they usually buy**. Staff record sales, payments and SMS reminders from the same screen.

It is built to be sold **as a service**. You run one central server, and each shop installs the desktop app on its counter PC.

```
 Shop PC (Windows)                                     Your server (VPS)
┌──────────────────────────────────────┐              ┌───────────────────────────────┐
│ FaceLedger desktop app (Electron)    │   HTTPS      │ FaceLedger server (Node)      │
│ • USB webcam + CCTV/RTSP via ffmpeg  │◀───────────▶ │ • shop accounts & licences    │
│ • face recognition runs ON the PC    │  sync every  │ • encrypted cloud copy/backup │
│ • works fully offline                │  minute      │ • SMS reminders (BD gateways) │
│ • local SQLite + daily backups       │              │ • provider admin panel /admin │
└──────────────────────────────────────┘              └───────────────────────────────┘
```

## What's in this folder

| Folder | What it is |
|---|---|
| `server/` | Central server: device activation, signed licences, sync, SMS queue, admin panel, Docker deployment |
| `desktop/` | Windows desktop app for shops |
| `shared/` | Logic shared by both: money maths, data rules, face matching, phone/SMS helpers, licence signing. Edit here, then run `node scripts/sync-shared.js` |
| `docs/` | Provider setup guide, shop guide in Bangla, privacy notice template |

## Features

**For shops**
- **Recognition:** customers are recognised from a USB webcam or the shop's existing CCTV/IP camera (RTSP), with up to 4 cameras at once.
- **Registration:** a new face shows a "Register" prompt. The app collects 5 good-quality face samples automatically and requires the customer's consent.
- **Customer screen:** shows the amount due, the items they usually buy (tap one to sell it again), and their full history.
- **Recording money:** sales with several items, partial payment and payment method (cash, bKash, Nagad, card). Payments, due adjustments and cancellations (which need a reason) are also recorded.
- **Receipts:** printed receipts (58 mm, 80 mm or A4) and customer statements.
- **SMS reminders:** sent in Bangla or English, to one customer or to everyone who owes money.
- **Reports:** sales, cash collected, credit given, dues collected, outstanding total, top items, per-staff totals and day-by-day figures. Export to CSV or print.
- **Staff logins:** each staff member logs in with a PIN. Roles are owner, manager and cashier, and an activity log records who did what.
- **Language:** full Bangla interface with Bangla digits and an English toggle.

**For you (the provider)**
- **Shop accounts:** create shops, give each one an activation key, set paid months, the number of PCs and a monthly SMS quota.
- **Shop management:** extend, suspend or resume a shop. Remove a lost or stolen PC. See each shop's last sync, customer count and SMS use.
- **Licences:** licences are cryptographically signed (Ed25519), so shops can't extend their own by editing files. Expired shops get a 7-day grace period. After that they can still view accounts and take payments, but can't make new sales.
- **Updates:** the app updates itself from your server (`/updates`).

## Robustness built in

| Risk | How it's handled |
|---|---|
| Internet goes down | Everything is saved on the PC first and synced when the connection comes back. The app runs offline for up to 30 days. |
| Two PCs change data at once | Sales and payments are append-only and are never overwritten. Profile edits use last-write-wins. Tests cover two PCs editing offline and then converging. |
| Wrong customer shown | A match must be close enough, *and* clearly closer than the next customer (this guards against look-alikes). The same answer must also hold over 3 of 5 frames. Faces that are too small aren't matched. |
| Bad enrollment photos | Each sample must pass quality checks: big enough, confident, facing the camera, not tilted, and different enough from the other samples. |
| Money rounding errors | All amounts are integer paisa. The server rechecks every sale total against its items. |
| Tampering by staff or a PC | Permissions are checked in the app's background process, not only in the interface. The server validates every row, keeps shops isolated, and only the server can set SMS status. |
| Data loss on the PC | SQLite in WAL mode, a damage check at startup with an offer to restore the latest backup, daily automatic backups kept for 14 days, plus the cloud copy. |
| Data loss on the server | Customer data is encrypted at rest (AES-256-GCM). Daily database snapshots are kept for 14 days. |
| A PC's clock is wrong | The server limits future-dated edits, and the app shows a warning. |
| Camera or network drops | ffmpeg reconnects with backoff, and a watchdog restarts a stalled stream. |
| Crashes | The interface reloads itself, errors are logged to file, and only one copy of the app can run. |

## Tests

```bash
cd server  && npm install && npm test     # 12 tests: auth, licences, sync conflicts, encryption, SMS queue/quota/retry, revoke
cd desktop && npm install && npm test     # 4 tests: two PCs offline→sync, permissions, voids, read-only licence, SMS round trip, RTSP reader
cd desktop && xvfb-run -a node test/smoke/run.js face.mp4 other-face.mp4   # full end-to-end run of the real app
```

The end-to-end smoke test starts a real server and launches the real app. It activates the app, creates the owner, and connects a "CCTV" stream. It registers a customer from the live face, records a sale and a payment, and checks live recognition. It confirms a different person is **not** matched, sends an SMS through the server, and checks the cashier's permissions.

## Start here

1. **Deploy the server.** See [docs/PROVIDER-GUIDE.md](docs/PROVIDER-GUIDE.md).
2. **Build the Windows installer** with your server's address built in (same guide).
3. **For each shop:** create the shop in `/admin`, install the app, and enter the shop code and key. Then hand over [docs/SHOP-GUIDE-bn.md](docs/SHOP-GUIDE-bn.md) and the [privacy notice](docs/PRIVACY-NOTICE-bn.md).

## Limits to be honest about

- **Camera position matters most.** A camera at face height facing the door or counter works well. A ceiling dome camera looking down at the tops of heads won't recognise people reliably. Staff should treat a recognition as a suggestion and glance at the photo before taking money.
- **Face data is sensitive personal data.** Bangladesh's Personal Data Protection Ordinance 2025 treats biometric data as sensitive and requires consent. Transferring sensitive data abroad needs government approval, so **host the server in Bangladesh**. Get proper legal advice for your service terms. The app enforces consent at registration and can erase a person's face data on request.
- **No phone app yet.** Shop owners view reports on the counter PC.
