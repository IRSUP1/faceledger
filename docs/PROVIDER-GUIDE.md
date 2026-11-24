# Provider guide: running FaceLedger as a service

This guide covers deploying the server, building the installer, onboarding shops, setting up SMS, publishing updates and day-to-day operations.

---

## 1. Deploy the server

**You need:**
- A small Linux VPS (1 vCPU, 1 GB RAM, 20 GB disk) **in a Bangladeshi data centre**, because biometric data shouldn't leave the country.
- A domain name, for example `faceledger.yourcompany.com`.
- Docker installed on the VPS.

**Steps:**

1. Point the domain's DNS **A record** at the VPS's IP address.
2. Copy the `server/` folder to the VPS, then create the settings file:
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

> **Back up `secrets.json` now.** It's in the `faceledger-data` Docker volume, at `/data/secrets.json` inside the container. Copy it with:
> `docker compose cp faceledger:/data/secrets.json ./secrets-BACKUP.json`
> It holds the data encryption key and the licence signing key. Without it, the cloud copies can't be read and every shop's licence stops verifying. Keep it offline and safe, never in the repository.

**Without Docker:** install Node 22.13 or later, run `npm ci` and then `npm start`. Run it under systemd or pm2, behind Nginx or Caddy for HTTPS. The settings are the same environment variables as in `.env`.

### Server backups

The server writes a daily database snapshot to `/data/backups` and keeps 14 days. Also copy the whole `/data` folder somewhere else regularly, for example with a nightly `rsync` or your VPS provider's snapshots.

---

## 2. Build the Windows installer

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

### Publishing updates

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
3. On the shop's counter PC:
   1. Run the installer.
   2. Enter the shop code and activation key, then create the owner PIN.
   3. Go to **Settings → Cameras** and add a camera:
      - **USB webcam:** pick it from the list.
      - **CCTV/IP camera:** enter the RTSP address and press **Test connection**. Use the camera's **sub-stream** (lower resolution) for speed. Common formats:
        - Hikvision: `rtsp://admin:PASS@IP:554/Streaming/Channels/102`
        - Dahua: `rtsp://admin:PASS@IP:554/cam/realmonitor?channel=1&subtype=1`
        - Many generic DVRs: `rtsp://admin:PASS@IP:554/ch01/1` (check the DVR manual)
   4. **Settings → Shop:** shop name, address and receipt footer.
   5. **Settings → Staff:** add cashiers with their own PINs.
   6. **Settings → Printer:** choose the thermal printer and paper size.
4. Give the owner the [Bangla shop guide](SHOP-GUIDE-bn.md) and print the [privacy notice](PRIVACY-NOTICE-bn.md) for the shop wall.

**Second PC for the same shop:** install the app and use the same code and key, up to the shop's PC limit. Customers, faces, staff and ledgers sync automatically.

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
