# Margin: Architecture

Outcome: an imported bookmark becomes readable independently of X, with durable annotations and an honest account of what was captured.

## Invariants
- Post IDs are strings. A bookmark and a post are separate records; IDs without content remain visible as missing.
- Explicit same-author replies establish verified connections. Export order can establish a separately labeled inferred sequence; it never verifies completeness. Conversation IDs do not establish connections.
- No exporter or browser traversal establishes that every account bookmark was recovered. Reconcile an independent ID list when available.
- Partial captures cannot replace a full capture; user notes and reading state survive enrichment.
- Reader requests are local. Remote references never become automatic image, font, video, iframe, or script requests.
- Asset bytes are verified against SHA-256. Missing files and remote references are not offline media.
- Durable jobs use leases and retry records, never detached promises.
- Imports and portable restore merge transactionally. Restore never clears an existing library.
- Reading completion is strictly manual. Opening a post or scrolling to the end never marks it read; delayed progress saves carry only `position` and `progress`.

## Components
Next.js + React + TypeScript + Tailwind. Node 24's built-in SQLite driver replaces a native add-on and ORM: a small explicit SQL store, versioned migrations, prepared queries, FTS5, foreign keys, transactions, WAL, and busy timeout. This reduces installation and native ABI complexity for a single-user local app. Node 24 is required. Synchronous SQL is bounded to short local transactions; downloads execute outside transactions.

Acquisition adapters produce validated canonical posts, bookmark IDs, and per-record issues. Preservation stores normalized records plus sanitized archival source JSON. The UI uses a local JSON API, including a lightweight read-only `GET /api/library?mode=stream&ids=...` hydration endpoint that resolves local asset metadata and first-hop thread/quote/article context without running full-file synchronous SHA-256 hashing during stream browsing. Full SHA-256 file verification runs on asset delivery (`GET /api/assets`) and deep Focus Reader loads (`GET /api/library?id=...`).

A separate worker (`npm run worker`) claims persisted media and article jobs. The worker validates DNS addresses and pins the destination IP on every redirect before connecting. HTML extraction stores plain text only, never executable HTML. Metadata and article requests have a 30-second deadline; streamed media downloads have a 120-second deadline. Reading progress flushes on exit and `pagehide`.

## X video preservation
A saved X status URL identifies a post rather than a video file. Bulk video preservation checks stored X post URLs, including records originally captured as text or images only, as well as unsaved video references. The worker requests public metadata from `cdn.syndication.twimg.com/tweet-result`, without cookies or account credentials, and requires the returned post ID to match the saved source. It inspects both the main post and its quoted post, including standard media details and media entities inside bounded, schema-validated unified-card JSON (limited to 1 MiB and 20 media entities).

Each clip retains a stable `mediaId`, the saved `sourceUrl`, and the actual video-owning `sourcePostId`; the reader labels quoted-post videos separately without asserting a reply relationship or verifying quoted text.

Only HTTPS MP4 variants from `video.twimg.com` and posters from `pbs.twimg.com` are accepted by this resolver. It selects the highest-bitrate rendition whose estimated size fits the 512 MiB file limit; the download enforces the actual byte limit. Each video and poster gets its own persisted job, so one failure does not discard another clip.

The discovery schedule is stored in SQLite (`job_control`) and shared across worker runs: claims for X post metadata are spaced at least 1,500 milliseconds apart. A metadata response with HTTP 429 moves the next permitted discovery request to at least 30 minutes later, honoring a longer `Retry-After` value up to 24 hours. Failed jobs retain their reason and can be retried individually. Running jobs hold a 3-minute lease with a 5-attempt bound for repeated crashes.

Video jobs stream up to 512 MiB into a private temporary file; other downloaded media jobs use a 64 MiB limit. Local attachments also stream up to 512 MiB per file. Asset delivery verifies the opened file descriptor before streaming full (`200`) or byte-range (`206`) responses for native video seeking.

Public metadata is an acquisition opportunity, not a completeness guarantee. Suspended, deleted, protected, sign-in-only, stream-only (HLS), or oversized sources remain explicitly unavailable to the generic worker; supported local files can always be attached manually.

## Portable media & backups
JSON backup is bounded to 90 MiB of media and a 150 MiB serialized document. Portable directory v1 handles larger media libraries: up to 100 GiB of media, 512 MiB per asset, 10,000 assets, and a 150 MiB manifest (`library.json` + `assets/<sha256>`). Export verifies and copies assets with bounded memory, synchronizes bytes and directories, requests filesystem cloning where supported, and atomically publishes without overwriting an existing destination. Restore validates every descriptor and file before merging transactionally while retaining extra current library items.

## Threat boundaries & browser bridge
Imported files and websites are untrusted. Limits bound payloads, records, text, nesting depth, media, and network responses. JSON is parsed as data, never evaluated; archive JavaScript accepts only the exact `window.YTD.bookmark.part0` assignment envelope. ZIP extraction is intentionally omitted. Unsafe URL schemes are rejected. Loopback binding, Host/Origin checks, strict CSP blocking remote assets, and plain-text React rendering prevent common local-server and imported-content attacks.

For optional one-click bookmark sending from an already-open `x.com/i/bookmarks` tab, Margin includes an opt-in local browser bridge (`src/bridge.ts`, `app/api/bridge/route.ts`, `extensions/margin-bridge/`). The bridge is disabled by default; when enabled, Margin generates a 256-bit random hex token stored at `data/bridge-token` (`0600`, opened with `O_NOFOLLOW`) and verifies it in constant time (`crypto.timingSafeEqual`) strictly on non-restore `POST /api/import` calls carrying a `chrome-extension://` or `moz-extension://` origin and non-cross-site `Sec-Fetch-Site`. Web origins (`https://x.com`, etc.), backup/restore routes, and all other API endpoints reject bridge tokens. `data/bridge-token` is never included in backups.

Local OS users can read the data directory; Margin does not encrypt files at rest.

## Inline links, threads & citations
Original inline links use optional `linkEntities: [{shortUrl, expandedUrl}]` in canonical posts. Store enriches link entities without rewriting canonical post text, preserving exact UTF-16 highlight offsets across expanded URLs. Only validated HTTP(S) destinations render as links.

Browser-assisted context uses a bounded, source-validated adapter (`src/x-browser.ts`) separate from network acquisition. Numeric source author IDs establish self-reply membership; `capturedFor` preserves provenance for disconnected self-reply fragments shown separately without invented parent edges. Explicit quoted, embedded, and linked posts remain independent citation edges with cycle guards and an 8-level nesting cap.
