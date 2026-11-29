# Key Generator APK — handoff

The seller's Key Generator, wrapped as a standalone offline Android app (its own
module `:keygen`, applicationId `com.faceledger.keygen`, label "FaceLedger Keys").

## What is done
- `:keygen` Gradle module: WebView served over https://appassets.androidplatform.net
  (WebViewAssetLoader) so WebCrypto (the password vault) works; DOM storage on; a
  JS bridge that saves the backup/CSV blobs to a share sheet (Drive/email/Files).
  No INTERNET permission — fully offline. Signed with the same committed debug key
  as the shop app.
- Registered in `mobile/android/settings.gradle` (`include ':keygen'`).
- The web page is `offline/dist/FaceLedger-KeyGenerator.htm` (built by
  `offline/build.js`), copied to `src/main/assets/keygen/index.html` (gitignored).

## What is left
1. CI: after the existing `node scripts/prep-www.js` step (which runs offline/build.js
   and produces offline/dist/FaceLedger-KeyGenerator.htm), copy it to
   `mobile/android/keygen/src/main/assets/keygen/index.html`, then
   `./gradlew :keygen:assembleDebug`, and publish
   `mobile/android/keygen/build/outputs/apk/debug/keygen-debug.apk` as
   `FaceLedger-KeyGenerator-bNNN.apk` (own release, or alongside the shop APK).
2. Deliver the KeyGenerator APK to the app owner.
3. Owner runs it once: create vault (password) -> back it up (share to Drive) ->
   copy the public key from the Backup tab.
4. Turn on shop-app locking: set GitHub secret `FL_SELLER_PUBKEY` to that public key
   (+ repo vars FL_SELLER_NAME / FL_SELLER_PHONE, FL_TRIAL_DAYS). The shop app CI
   already reads these in `mobile/scripts/prep-www.js`; no code change needed.
   Once set, every shop build only accepts keys the owner signs.
