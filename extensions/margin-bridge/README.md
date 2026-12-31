# Margin Bridge (Local MV3 Browser Extension)

A minimal, zero-build Chrome, Arc, Edge, and Brave Manifest V3 extension that captures posts already rendered in your open `x.com/i/bookmarks` (or status) tab and sends them directly to your local Margin instance at `http://127.0.0.1:3210`.

## Security Guarantees

- **Zero X credentials or cookies:** Reads only rendered DOM elements on the X tab you already have open. Never reads cookies, never replays authenticated X requests, and never auto-scrolls.
- **Opt-in 256-bit local pairing:** Margin's bridge endpoint is disabled by default. When enabled in **Import → Browser extension bridge**, Margin writes a random 64-character hex token to `data/bridge-token` (`0600`) and verifies it in constant time exclusively for `POST /api/import` non-restore requests from extension origins.
- **Offline fallback:** Click **Download JSON** at any time to save a `margin-import` v1 JSON file without enabling the local bridge.

## Install Unpacked

1. Open `chrome://extensions` (or `arc://extensions`, `edge://extensions`, `brave://extensions`).
2. Enable **Developer mode**.
3. Click **Load unpacked** and select `extensions/margin-bridge`.
4. Open Margin (`http://127.0.0.1:3210`), click **Import → Browser extension bridge → Enable browser bridge**, and copy the pairing token.
5. Open `https://x.com/i/bookmarks`, click the **Margin Bridge** toolbar icon, paste your pairing token once under **Pairing & local server**, scroll naturally, and click **Send to Margin**.
