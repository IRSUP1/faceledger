# Provider guide: running FaceLedger as a service

This guide covers deploying the server, which also hosts the web app, and getting the apps to shops:
- **Web app** for Android, Windows and Linux browsers. Nothing to build or install yourself.
- **Camera bridge** for shops that want to use CCTV from phones or browsers.
- **Desktop program** for Windows and Linux. Optional.

It also covers onboarding shops, SMS, updates and day-to-day operations.

---

## 1. Deploy the server

**You need:**
- A small Linux VPS (1 vCPU, 1 GB RAM, 20 GB disk) **in a Bangladeshi data centre**, because biometric data shouldn't leave the country.
- A domain name, for example `faceledger.yourcompany.com`.
- Docker installed on the VPS.

**Steps:**

1. Point the domain's DNS **A record** at the VPS's IP address.
2. Copy the **whole repository** to the VPS (the Docker image builds the web app from `desktop/src` and `web/`), then create the settings file:
   ```bash
   cd server
   cp .env.example .env
   node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"   # paste the output as ADMIN_TOKEN
   nano .env                                                                       # set ADMIN_TOKEN and DOMAIN; SMS settings later
   ```
3. Start the server:
   ```bash
   docker compose up -d
   ```
4. Open `https://faceledger.yourcompany.com/admin` and sign in with your `ADMIN_TOKEN`.
5. The shop web app is now live at **`https://faceledger.yourcompany.com/app/`**. It needs no further configuration, because it talks to the server it is loaded from.

> **Back up `secrets.json` now.** It's in the `faceledger-data` Docker volume, at `/data/secrets.json` inside the container. Copy it with:
> `docker compose cp faceledger:/data/secrets.json ./secrets-BACKUP.json`
> It holds the data encryption key and the licence signing key. Without it, the cloud copies can't be read and every shop's licence stops verifying. Keep it offline and safe, never in the repository.

**Without Docker:** install Node 22.13 or later, run `npm ci` and then `npm start`. Run it under systemd or pm2, behind Nginx or Caddy for HTTPS. The settings are the same environment variables as in `.env`.

### Server backups

The server writes a daily database snapshot to `/data/backups` and keeps 14 days. Also copy the whole `/data` folder somewhere else regularly, for example with a nightly `rsync` or your VPS provider's snapshots.

---

## 2. Get the apps to shops

### 2a. Web app (Android, Windows, Linux): nothing to build

Shops open `https://your-domain/app/` in **Chrome or Edge** and tap **Install app**. On Android it's in the ⋮ menu or the banner, and on a PC there's an install icon in the address bar. It then behaves like a normal app: its own icon, full screen, works offline, and updates itself the next time it's opened after you deploy.

Requirements on the device:
- Chrome or Edge 108 or later. On Android, Chrome is recommended.
- Camera permission.
- About 30 MB free. The face models are cached once (about 15 MB).

Each phone, tablet or browser that is activated counts as one device of the shop, like a PC.

### 2b. Camera bridge (CCTV for phones and browsers)

Build it once per operating system. GitHub Actions does this for you (`camera-bridge` job), or you can run it yourself on that OS:
```bash
cd bridge && npm ci && node scripts/build.js --server https://your-domain
```
The result in `bridge/dist/<os>-x64/` is one program, plus `ffmpeg`, plus a text file holding your server address. Zip the folder and give it to shops.

**At the shop:**
1. Copy the folder to a PC on the same network as the DVR or cameras.
2. Run `faceledger-bridge`. It asks for an 8-digit code, which the owner gets from the app under **Settings → Cameras → Pair a camera bridge**.
3. Make it start automatically:
   - **Windows:** run `faceledger-bridge --install-startup`.
   - **Linux:** the same command prints a systemd service file.
4. In the app, add a **CCTV / IP camera**, choose the bridge, enter the RTSP address and press **Test connection**.

**If the shop already runs the desktop program on a PC,** no separate bridge is needed. Tick **Settings → Cameras → Share this PC's CCTV cameras**.

**Network notes:**
- Phones must be on the shop's Wi-Fi, the same network as the bridge.
- The link is direct WebRTC. Your server relays only a few small setup messages, so your server carries no video.
- A shop can have up to 4 bridges. Remove old ones under **Settings → Cameras**.

### 2c. Desktop program (optional): Windows installer and Linux packages

1. Build the app with your server's address and public key inside it, on any computer with Node 22:
   ```bash
   ADMIN_TOKEN=your-token node scripts/configure-desktop.js https://faceledger.yourcompany.com
   ```
   This writes `desktop/config.json` (server URL, licence public key, update URL).
2. Build the installer, using either option:
   - **On a Windows PC:**
     ```bash
     cd desktop
     npm install
     npm run dist:win
     ```
     You get `desktop/dist/FaceLedger-Setup-1.0.0.exe`.
   - **With GitHub Actions:** push the repository to GitHub. Add a repository secret `DESKTOP_CONFIG_JSON` containing your `config.json`. The `test-and-build` workflow runs all the tests and uploads the `.exe` as a downloadable artifact.
3. **Optional but recommended:** sign the installer with a code-signing certificate so Windows SmartScreen doesn't warn shops. See electron-builder's `win.certificateFile` setting.

On Linux, build with `npx electron-builder --linux AppImage deb` (GitHub Actions does this in the `linux-desktop` job).

### Publishing updates

**Web app:** redeploy the server (`git pull && docker compose up -d --build`). Devices pick up the new version the next time they open the app.

**Desktop program:**

1. Raise `version` in `desktop/package.json` and build again.
2. Upload `FaceLedger-Setup-x.y.z.exe`, its `.blockmap` and `latest.yml` to the server's update folder:
   ```bash
   docker compose cp dist/. faceledger:/data/updates/
   ```
3. Shop PCs check every 6 hours, download the update in the background and show "Restart to update".

---

## 3. Onboard a shop

1. In `/admin`, click **+ New shop**. Enter the name, owner and phone, the months paid, the number of PCs and the SMS per month.
2. You'll see the **shop code** (for example `FL-7K2Q9M`) and the **activation key**. The key is shown only once. If it's lost, use **New key**.
3. On each shop device:
   1. Open `https://your-domain/app/` and install it, or run the desktop installer.
   2. Enter the shop code and activation key, then create the owner PIN.
   3. Go to **Settings → Cameras** and add a camera:
      - **Phone, tablet or USB webcam:** pick it from the list.
      - **CCTV/IP camera:** in the web app, first pair a camera bridge (section 2b). Then enter the RTSP address and press **Test connection**. Use the camera's **sub-stream** (lower resolution) for speed. Common formats:
        - Hikvision: `rtsp://admin:PASS@IP:554/Streaming/Channels/102`
        - Dahua: `rtsp://admin:PASS@IP:554/cam/realmonitor?channel=1&subtype=1`
        - Many generic DVRs: `rtsp://admin:PASS@IP:554/ch01/1` (check the DVR manual)
   4. **Settings → Shop:** shop name, address and receipt footer.
   5. **Settings → Staff:** add cashiers with their own PINs.
   6. **Settings → Printer:** choose the thermal printer and paper size.
4. Give the owner the [Bangla shop guide](SHOP-GUIDE-bn.md) and print the [privacy notice](PRIVACY-NOTICE-bn.md) for the shop wall.

**Second device for the same shop** (a PC, the owner's phone, a tablet at the door): install the app and use the same code and key, up to the shop's PC limit. Customers, faces, staff and ledgers sync automatically.

**A PC is lost, stolen or replaced:** go to `/admin` → **PCs** → **Remove**. It stops syncing at once and becomes read-only.

---

## 4. SMS gateway

1. Sign up with a Bangladeshi SMS provider and get an approved sender ID.
2. Find the provider's "send SMS" API URL in its documentation.
3. Put it in `.env` with `{to}` and `{message}` placeholders:
   ```env
   SMS_PROVIDER=http
   SMS_HTTP_URL=https://provider.example/api/send?api_key=KEY&senderid=SENDER&number={to}&message={message}
   SMS_HTTP_SUCCESS_REGEX=success|"status":\s*"?(ok|200)
   ```
   - `{to}` is sent as `8801XXXXXXXXX`.
   - Bangla text is sent as Unicode. Each part holds 70 characters, compared with 160 for English.
   - For POST or JSON gateways, set `SMS_HTTP_METHOD=POST`, `SMS_HTTP_BODY`, `SMS_HTTP_CONTENT_TYPE` and `SMS_HTTP_HEADERS`.
4. Restart: `docker compose up -d`.

**How sending works:** the server sends messages in the background. If the gateway or network fails, it retries after 1 minute, then 5 minutes, 15 minutes and 1 hour. It rejects messages that are over the shop's monthly quota, sent while the subscription has lapsed, or addressed to an invalid number. The result appears in the shop's app, and you can check each shop's **SMS log** in `/admin`.

---

## 5. Day-to-day operations

| Task | Where |
|---|---|
| Renew a shop after payment | `/admin` → **Extend**. Licences refresh on the PC's next sync, within a minute. |
| Shop didn't pay | Do nothing. After the expiry date plus 7 grace days the app becomes read-only (view accounts and take payments only). Or **Suspend** it. |
| Camera bridge shows "offline" | Check the bridge PC is on and the program is running. Its log is `%APPDATA%\FaceLedgerBridge\bridge.log` (Windows) or `~/.config/faceledger-bridge/bridge.log` (Linux). |
| Phone says "Camera bridge disconnected" | The phone must be on the shop's Wi-Fi, and some routers isolate Wi-Fi clients ("AP isolation"), so turn that off. |
| Web app: "already open in another tab" | The web app can be open in one tab per browser. Close the other tab. |
| Shop says recognition is poor | Check camera height and lighting. Add more face samples for regulars, or lower *Match strictness*. Use *Accurate* mode for distant CCTV views. |
| Shop says data is missing | Check **Last sync** in `/admin`. On the PC, open **Settings → About & sync → Open log files**. |
| PC's database is damaged | The app offers to restore the latest automatic backup on start. Anything newer comes back from your server. |
| Customer asks to be forgotten | In the shop app, use **More → Remove face data** or **Delete customer**. Face data is erased at once and on every synced PC. |

**Logs:**
- Server: `docker compose logs -f faceledger`
- Shop PC: `%APPDATA%\FaceLedger\logs\main.log`

**Monitoring:** point an uptime checker at `https://your-domain/healthz`.

---

## 6. Pricing ideas

The plan settings map directly to pricing tiers:
- `maxDevices`: number of counters
- `smsQuota`: monthly SMS bundle
- months: billing period

A typical structure is a monthly fee per counter plus an SMS bundle, with a 7–14 day free trial. For a trial, create the shop with `months: 0` and `days: 14`.
