# Margin

A calm, local-first library for your saved X posts. Read full posts, threads, quotes, local images, offline videos, and archived articles on your machine without ever opening X.

- **First-hand reading stream:** Full post text, expanded inline links, uncropped 2-column image grids, poster-first playable offline videos, inline thread continuations, and first-hop quotes and archived articles render directly in the stream without click-to-open friction.
- **Strictly offline & private:** Built on Node 24's native SQLite FTS5 and SHA-256 content-addressed local files. Zero cloud sync, zero analytics, zero stored X credentials, and strict CSP (`connect-src 'self'`, `font-src 'self'`).
- **Honest provenance:** Verified self-reply threads, inferred export sequences, missing parents, and separate quoted or linked voices are explicitly labeled rather than silently merged or fabricated.
- **Local browser bridge:** Includes an optional 4-file Manifest V3 extension (`extensions/margin-bridge`) that captures posts already rendered in your open `x.com/i/bookmarks` tab and sends them to Margin using an opt-in 256-bit local pairing token (or downloads plain JSON offline).

![Margin reading stream](docs/screenshots/stream-light.png)

## Quick start

Requires **Node.js 24** or newer.

```sh
npm ci --ignore-scripts
npm run build
npm start
```

Open **http://127.0.0.1:3210**. For development, run `npm run dev`.

To explore Margin immediately without importing your own data, click **Import → Try the synthetic sample library** to seed a verified multi-post thread, a local diagram, an archived article, and a locally generated MP4 clip.

## Getting bookmarks into Margin

### Option 1: Margin Bridge extension (easiest)

Load `extensions/margin-bridge` as an unpacked extension in Chrome, Arc, Edge, or Brave:

1. Open `chrome://extensions` (or `arc://extensions`, `edge://extensions`, `brave://extensions`) and enable **Developer mode**.
2. Click **Load unpacked** and select `extensions/margin-bridge`.
3. In Margin, open **Import → Browser extension bridge → Enable browser bridge** and copy your local pairing token.
4. Open `https://x.com/i/bookmarks`, click **Margin Bridge**, paste the token once under **Pairing & local server**, scroll naturally, and click **Send to Margin** (or click **Download JSON** without pairing).

See [extensions/margin-bridge/README.md](extensions/margin-bridge/README.md) for full details.

### Option 2: File import & CLI

Click **Import** (or run `npm run import -- /path/to/export.json`). Supported formats:

- **Margin JSON v1** (`fixtures/demo.json`)
- **X account archive** (`bookmark.js` / tweet JSON arrays)
- **XClipper Content AST v1 JSON** (`fixtures/xclipper.json`)
- **Margin CSV v1** (`fixtures/bookmarks.csv`) and **Markdown frontmatter** (`fixtures/example.md`)
- **Single X post URL** (stores the bookmark ID as missing content until enriched)

See [docs/IMPORT_FORMATS.md](docs/IMPORT_FORMATS.md) for exact schemas.

## Offline media & article preservation

Reading never makes external network requests. When you explicitly queue media or articles (**Save video locally**, **Save all videos locally**, **Preserve accessible media**, or **Archive article**), run the separate local worker:

```sh
npm run worker
```

The worker claims persisted jobs with leases, validates public DNS addresses on every redirect, verifies SHA-256 hashes and media types before saving to `data/assets/`, and extracts plain article text with Mozilla Readability.

![Margin focus reader](docs/screenshots/focus-reader.png)

## Keyboard shortcuts

- `/` Focus search
- `j` / `k` Step through posts in the stream
- `n` Toggle the notes drawer
- `f` Toggle distraction-free Focus Mode
- `[` / `]` Step through posts in a thread inside Focus Reader
- `Esc` Dismiss overlays, drawers, Focus Mode, or return to the stream

## Backup & restore

- **Full directory backup (up to 100 GiB media):** **Import & preservation → Save full backup on this Mac** (or `npm run backup -- --directory /path/to/backup-folder`). Writes `library.json` plus content-addressed `assets/`. Restore with:
  ```sh
  MARGIN_DATA_DIR=/path/to/library node --experimental-strip-types scripts/restore.ts /path/to/backup-folder
  ```
- **Portable JSON backup (up to 90 MiB media):** **Import & preservation → Download JSON backup**, restorable directly via **Import → Restore a Margin backup**.

Set `MARGIN_DATA_DIR` and `MARGIN_BACKUP_DIR` (see `.env.example`) to store your library outside the project directory.

## Development & testing

```sh
npm run check
npm test
npm run build
node scripts/check-public-hygiene.mjs
```

Browser E2E tests run against an isolated temporary library on port `3211` without touching your personal `data/` directory:

```sh
MARGIN_BROWSER_CHANNEL=msedge node node_modules/@playwright/test/cli.js test
```

## Explicit non-goals

- **No cloud hosting or multi-user accounts:** Margin is a single-user localhost archive. Do not expose it on a public interface or reverse proxy.
- **No built-in credential scraping or auto-crawlers:** Margin never handles X passwords or cookies and never auto-scrolls X timelines.
- **No AI summaries or engagement counters:** Margin stays quiet so your own notes and reading take priority.

## Further reading

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — SQLite schema, provenance graph, media streaming, and threat boundaries
- [docs/IMPORT_FORMATS.md](docs/IMPORT_FORMATS.md) — Supported file formats and portable backup specs
- [SECURITY.md](SECURITY.md) — Localhost trust model, bridge pairing security, and dependency notes

## License

MIT — see [LICENSE](LICENSE). Bundled JetBrains Mono fonts are licensed under the SIL Open Font License 1.1.
