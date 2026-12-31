# Import formats

All import content is parsed as data. Nothing in `bookmark.js`, Markdown, CSV, HTML text, or JSON is executed. Normal imports are limited to 20 MB / 50,000 records. Use **Preview import** before saving. Malformed records are isolated in the import report. IDs are strings.

## Margin JSON v1

See `fixtures/demo.json`. Top level: `{ "format": "margin-import", "version": 1, "posts": [...], "bookmarkIds": ["..."] }`. Omit `bookmarkIds` to bookmark each supplied post. Supply an independent ID list to reconcile missing captures; this list may contain IDs absent from `posts`. Unbookmarked thread posts and quotes belong in `posts` without being added to `bookmarkIds`.

A post has `id`, `text`, optional `title`, `author: {id,name,handle}` or `null`, `publishedAt`, `url`, `replyTo` (explicit same-author reply), `inferredReplyTo` (separately labeled source sequence), `quoteId`, `conversationId`, `capture: full | partial | missing`, `threadComplete` (a source-level assertion, not independent proof), `linkEntities`, `embeddedIds`, `media`, and `links`. A media reference has `type: image | video | audio | pdf`, optional `url`, optional SHA-256 `hash`, `alt`, and `mime`. Remote references and hashes without verified local bytes are not offline assets. Attach local files in Margin or queue preservation jobs.

Video references may additionally carry these optional fields, retained by imports and portable backups:

| Field | Meaning |
| --- | --- |
| `mediaId` | Stable clip identity, used to merge enrichment and retain an existing local copy. The public X resolver combines the owning post ID with a media index or card media identity. |
| `sourceUrl` | Saved X post URL whose public metadata exposed this clip. It can differ from the clip owner's URL for a quoted video. |
| `sourcePostId` | ID of the post that owns the video, allowing quoted-post attribution without asserting a reply relationship. |
| `posterUrl` | Remote poster reference; a saved poster is resolved through the backup's remote-to-local asset mapping. |
| `durationMs` | Reported duration in milliseconds, bounded to 24 hours. |
| `bitrate` | Selected rendition bitrate, when the source provides it. |
| `acquisitionError` | Reason the resolver could not provide a supported downloadable rendition. |
| `hasAudio` | Whether an inspected captured file contains an audio track; omission means unknown. |

Bulk video preservation scans stored X post URLs, including records originally captured without a video marker, and queues unsaved video references. It requests public metadata without account credentials, validates the matching source ID, and discovers individual MP4 files and posters from both the main and quoted post. Standard media details and bounded, validated unified-card JSON are supported. Discovery respects its persisted request spacing and HTTP 429 cooldown. Stream-only, inaccessible, or oversized sources retain an explicit failure state rather than becoming falsely archived media. Supported local files can also be attached manually up to 512 MiB each.

## Margin Bridge extension (`extensions/margin-bridge`)

The local Manifest V3 browser extension captures already-rendered posts from an open `x.com/i/bookmarks` or status tab without reading cookies or making authenticated X requests, emitting standard **Margin JSON v1** (`format: "margin-import"`). Users can either send directly to `POST /api/import` using an opt-in 256-bit local pairing token or click **Download JSON** for offline file import.

## X account archive

Recognizes `window.YTD.bookmark.part0 = [...]` in `bookmark.js`, JSON bookmark arrays with `{bookmark:{tweetId:"..."}}`, and tweet arrays with `{tweet:{id_str,full_text,in_reply_to_status_id_str,created_at}}`. Only the exact bookmark assignment wrapper is stripped; arbitrary JavaScript is rejected. Tweet archives commonly omit author identity, so same-author membership cannot be verified from those records alone. ID-only imports remain missing until a richer source arrives. Parts other than `part0` must be saved as plain JSON arrays.

## XClipper JSON

Independently implemented against the published XClipper Content AST v1 schema. Supports one AST Document or an array of Documents: `version=1`, metadata, and body of tweet/thread/article. Text, structured article blocks, quote posts, media references, and link cards are normalized. Engagement counts are excluded. Unknown nodes are rejected, nesting is capped, and unsafe URLs are rejected. Thread arrays lack reply IDs; same-author sequence edges are explicitly marked inferred and incomplete.

## CSV

Margin CSV v1 requires `id,text`. Optional columns: `author,handle,title,url,published_at,reply_to,capture`. Quoted multiline text and Unicode are supported. See `fixtures/bookmarks.csv`.

## Markdown

Fixture-backed plain-text adapter accepts frontmatter `id` or `source`/`url` containing `/status/ID`; optional `author,handle,title,date/published`. Body text is preserved literally without executing HTML or resolving relative image paths. ZIP uploads are intentionally unsupported.

## Manual URL

An individual X status URL preserves the ID as missing content. It does not secretly fetch X or imply authenticated access.

## Portable backup

**Download JSON backup** writes JSON with normalized posts, independent bookmark IDs, reading states, annotations, article snapshots, remote-to-local asset mappings, and base64 media (limited to 90 MiB of media / 150 MiB serialized JSON). Restore validates schemas, hashes, and detected media types before a transactional merge.

**Portable directory v1:** `library.json` uses `format: "margin-library-directory"`, `version: 1`, the same normalized metadata, and asset descriptors `{hash,mime,size}`. Media bytes live at `assets/<sha256>` rather than in base64. Export verifies and copies assets with bounded memory, synchronizes files and directories, and atomically publishes a new folder without overwriting existing destinations. Limits: 100 GiB of media, 512 MiB per asset, 150 MiB manifest, 10,000 assets. Restore with `node --experimental-strip-types scripts/restore.ts /absolute/path/to/folder`.

## X browser-delivered capture v1

The bounded adapter (`src/x-browser.ts`) accepts `format: "margin-x-browser"`, `version: 1`, `sourceUrl`, an ISO `capturedAt`, and bounded `posts`. Each record contains string numeric post and author IDs, full delivered text, `truncated`, `replyTo`, `replyToAuthor`, `conversationId`, `quoteId`, expanded `linkEntities`, and whitelisted media metadata (`pbs.twimg.com` / `video.twimg.com`). Optional `unavailable` entries retain a missing post ID and observed source message.

Only actual self-reply edges join the reader sequence. Disconnected, source-confirmed self-reply fragments carry `capturedFor` provenance and display separately. Conversation IDs alone never connect them. The adapter never declares endpoint completeness and never acquires credentials or makes authenticated requests. No raw browser response, request header, or cookie belongs in this format.
