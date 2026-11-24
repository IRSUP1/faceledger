# FaceLedger offline edition: seller's guide

Use this edition when you don't want to run a server yet. Everything runs inside **one .htm file** on the shop's PC. You sell **30-day keys**, and when a key runs out the shop buys a new one from you.

You have two files:

| File | Who gets it |
|---|---|
| `FaceLedger-KeyGenerator.htm` | **Only you.** Creates keys. Keep it private. |
| `FaceLedger-template.htm` | You turn it into `FaceLedger.htm` once. That's the file you give to every shop. |

---

## 1. One-time setup (about 5 minutes)

**Set up the Key Generator:**
1. Open `FaceLedger-KeyGenerator.htm` in **Chrome or Edge** on your own PC. Double-click it, or drag it into the browser.
2. Enter your business name, your phone/WhatsApp number and a strong password, then click **Create seller keys**.
3. **Backup** tab: click **Download backup**. Keep the backup file on a USB stick **and** in your email or Google Drive.
   > If you lose both this browser's data and the backup, you can never make keys for your existing shops again. They would all need a new app file.

**Make the shop app:**
1. Go to the **Shop app file** tab.
2. Check your name and phone. Shops see them on the activation screen ("send this ID to …").
3. Optionally, give a free trial of 3, 7 or 14 days.
4. Choose `FaceLedger-template.htm` and click **Create FaceLedger.htm**.
5. That downloaded `FaceLedger.htm` (about 11 MB) is what you give to shops, by USB stick, WhatsApp or Google Drive. It's the same file for every shop.

## 2. Selling to a shop

1. **Install:** copy `FaceLedger.htm` to the shop PC, for example onto the Desktop, and open it with Chrome or Edge.
   - Make Chrome or Edge the default program for `.htm` files, so a double-click always opens it there.
   - Pin it: right-click the Chrome tab and choose *Pin*, or bookmark it.
2. **Shop sends the Install ID:** the screen shows an **Install ID** such as `K7Q-2MX-9PD`. The shop sends it to you along with payment (bKash, Nagad or cash).
3. **You make the key:** in the Key Generator, go to **Issue key**, type the Install ID, the shop name and phone, and the amount received, then click **Make key**.
   - The last character of the Install ID is a check digit, so a mistyped ID is caught straight away.
4. **Send the key:** click **Send on WhatsApp** or **Copy message**. The shop pastes the key and clicks **Activate**.
5. **First setup at the shop:** the shop enters its name and the owner's name and PIN. Then go to **Settings → Cameras → + USB / built-in camera**.
6. **Turn on automatic backup:** do this before you leave the shop (see section 6).

## 3. Renewals

- **Warnings:** 5 days before the end, the shop sees a yellow warning with your name. After the end date, it gets **3 days of grace** with a warning.
- **After grace:** sales and new registrations stop. The shop can still view accounts and take payments, so nothing is lost or held hostage.
- **Renewing:** go to Key Generator → **Shops** → **Renew**.
  - The new key **starts the day after the old one ends**, so paying early never loses days.
  - The shop enters it under **Settings → About → Enter new key**, or with the button in the warning bar.
- **Your register:** the **Shops** tab lists every shop with its end date, colour-coded, and money received. Use it to remind shops before they expire, and export it to CSV for your accounts.

## 4. What a shop can and can't do

| Situation | What happens |
|---|---|
| Uses a key made for another shop | Refused, because the key is tied to the Install ID |
| Edits or forges a key | Refused, because the key has a digital signature only your Key Generator can make |
| Sets the PC date back to stretch the key | Detected (the app remembers the latest date it has seen). Sales pause until the date is corrected. |
| Opens the app in two tabs | The second tab is refused, so the two can't overwrite each other's data |
| Moves to a new PC | Backs up on the old PC, then uses **Restore a backup** on the new PC's activation screen. The new PC has a new Install ID, so it needs a key from you. Issue a free "transfer" key. |
| Clears the browser's data | Data is gone unless they made a backup. The app reminds the owner every 7 days, so keep encouraging backups to a USB stick. |

**Honest limit:** the code is scrambled and has a second hidden check (section 7), but a determined, skilled programmer could still crack a file that runs fully offline. The keys stop casual sharing and copying, which is what matters for small shops. The server edition (`docs/PROVIDER-GUIDE.md`) enforces licences on your server, so move there once you have many customers.

## 5. What works offline, and what doesn't

**Works:**
- Face recognition with a USB webcam, or with the shop's CCTV through a USB HDMI capture card connected to the DVR (about Tk 800–1,500)
- Credit sales and payments
- Receipts, reports and staff PINs
- Bangla and English
- Due reminders that open **WhatsApp** or the **SMS app** with the message ready

**Doesn't work (needs the server edition):**
- Several PCs sharing one shop's data
- Phones and tablets
- Automatic SMS
- Cloud backup
- Reading CCTV directly over the network (RTSP)

**Android:** Chrome on Android doesn't reliably open local .htm files, so sell the offline edition for **Windows or Linux PCs**. When you're ready, the same app runs on Android from the server edition, or from free static hosting with the same key system.

## 6. Privacy & data protection (Bangladesh law)

Face data is **sensitive personal data** under Bangladesh's Personal Data Protection Ordinance 2025. FaceLedger has built-in controls to help shops comply. Point shop owners to them:

- **Consent is required.** A face can only be saved when the staff tick the consent box, and the customer card shows the date consent was given. Print the included notice (`PRIVACY-NOTICE-bn.md`) for the shop wall.
- **Automatic deletion.** In **Settings → Privacy & data**, the shop sets how long to keep a customer's face data after their last visit (default **12 months**). After that, FaceLedger erases the photo and face data automatically; the customer's name and account stay. The owner can also press **Delete inactive face data now**.
- **On request.** Any customer can ask to be removed: **More → Remove face data** erases their biometric data at once, or **Delete customer** removes the whole record.
- **Hide amounts.** **Settings → Privacy → Hide due amounts** (or the button on the counter) replaces amounts with ••• so customers waiting at the counter can't read each other's dues. Staff tap an amount to see it for a moment.

One thing to tell owners plainly: the data on the PC is **not encrypted**, so anyone who can use the computer could read it with technical tools. Keep the PC in a staff-only place, use staff PINs, and keep backups on a secure USB. (At-rest encryption with a recovery code is planned.)

## 7. Automatic backup (set it up at every shop)

1. Go to **Settings → Backup → Choose backup folder…**.
2. Pick a folder, for example `Documents\FaceLedger-backups`. A folder that **Google Drive or OneDrive** copies to the cloud is best.
3. Click **Allow** when Chrome asks.

From then on, FaceLedger writes `FaceLedger-auto-YYYY-MM-DD.db` there by itself:
- **When:** today's file is refreshed while the shop works, and again when the window is closed or minimised.
- **How many:** it keeps the newest 30.

**After every Chrome restart, Chrome requires one click.** A yellow bar says *"Allow backup"*; the owner clicks it, then **Allow**. Tell owners to do this every morning. Until then, the app keeps saving normally inside the browser and resumes the folder backups after the click.

**Restoring:** on the activation screen or under **Settings → Backup**, use **Restore from a file** and pick the newest `FaceLedger-auto-…` file.

**Without a folder (for example in Firefox):** the app falls back to a weekly reminder to download a backup by hand.

## 8. Protection against copying

- **Scrambled code:** the rules, the key check and a hidden second copy of your key are scrambled inside the file, so they're hard to read or edit. Reformatting the code to study it makes it stop working.
- **Swapped key is caught:** if someone replaces your key in the file with their own, home-made keys open the screen, but registering customers, selling and recognition all fail. The error is vague: *"Something went wrong (E17). Please contact your FaceLedger seller."*
- **PC date set back:** the app remembers the latest date it has seen in two separate places, so wiping one isn't enough.

This makes copying much harder, but it can't make it impossible.

## 9. Updating shops to a new version

Build or receive a new `FaceLedger-template.htm`, then personalise it again in the Key Generator. Your keys stay the same. Replace the shop's `FaceLedger.htm` with the new one and **keep the same file name and folder**. Their data and key stay, because they're stored in the browser, not in the file.

> The data belongs to the browser on that PC, not to the file. Opening the file in a **different** browser (for example Firefox instead of Chrome) shows an empty app with a new Install ID. Always use the same browser.
