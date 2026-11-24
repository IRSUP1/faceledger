# FaceLedger Camera Bridge

This program lets the FaceLedger web app on phones, tablets and browsers use a shop's CCTV or IP cameras.

- **What it does:** runs on any PC in the shop that can reach the cameras, reads them with ffmpeg, and streams frames directly to the shop's devices over encrypted WebRTC.
- **What the server does:** the FaceLedger server only introduces the two sides. Video never passes through it.
- **Shared code:** the logic in `src/bridge.js` and `src/rtsp.js` is generated from `desktop/src/main/` by `scripts/sync-shared.js`. The desktop app can act as a bridge with the same code.

```bash
npm ci
node src/cli.js --server https://your-domain            # asks for the 8-digit pairing code
node src/cli.js --install-startup                       # Windows: start with the PC; Linux: prints a systemd unit
node scripts/build.js --server https://your-domain      # single-file program for this OS -> dist/<os>-x64/
```

**Options:**
- `--pair <code>`: pair with this code
- `--name <name>`: name shown in the app
- `--config <file>`: use this config file
- `--unpair`: forget this pairing
- `--status`: log a status line every 30 seconds

For safety, the bridge only opens `rtsp://` or `http(s)://` addresses, requested by devices of the shop it is paired with.
