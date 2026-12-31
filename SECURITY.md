# Security Policy

## Local-First Trust Model

Margin is designed as a single-user local application running on `127.0.0.1:3210`:

- **Offline reader boundary:** `next.config.ts` enforces strict Content-Security-Policy headers (`default-src 'self'`, `connect-src 'self'`, `font-src 'self'`, `img-src 'self' data: blob:`, `media-src 'self' blob:`, `frame-src 'none'`, `frame-ancestors 'none'`). Reading saved posts never triggers outbound network requests.
- **No X credentials or cookies:** Margin never stores X passwords, OAuth tokens, or session cookies, and never runs authenticated scrapers against X.
- **Loopback and CSRF protection:** `src/security.ts` (`localRequest`) validates loopback hosts, exact `Host` authority, same-origin `Origin` headers, and blocks `Sec-Fetch-Site: cross-site` requests. Do not expose Margin on a public network interface or reverse proxy.
- **Opt-in browser extension bridge:** Disabled by default. When explicitly enabled in **Import → Browser extension bridge**, Margin writes a random 256-bit hex token to `data/bridge-token` (`0600`, opened with `O_NOFOLLOW`) and verifies it in constant time (`crypto.timingSafeEqual`) strictly on non-restore `POST /api/import` calls originating from `chrome-extension://` or `moz-extension://` origins. Websites (`https://x.com`, etc.), backup restores (`?restore=1`), and all other API endpoints reject bridge tokens.
- **Content-addressed media and SSRF defenses:** All user-queued preservation jobs run in a separate local worker (`npm run worker`) using DNS-validated public IP pinning on every redirect, strict byte/time bounds, SHA-256 verification, and magic-byte media type checks.
- **Local filesystem note:** Margin does not encrypt SQLite or local asset files at rest; rely on macOS FileVault or OS full-disk encryption.

## Known Dependency VEX Notes

- **`linkedom` (`htmlparser2` / `domutils` / `css-what`):** Used strictly inside the optional local worker (`src/jobs.ts`) together with `@mozilla/readability` to extract plain text from user-queued public HTTPS `text/html` articles (`<= 4 MiB`, no script execution). Extracted text is stored as plain text and rendered via React escaping. Do not run `npm audit fix --force`, which proposes an incompatible downgrade to `linkedom@0.0.2`.

## Reporting a Vulnerability

Please report security issues privately through GitHub Security Advisories on this repository rather than opening a public issue.
