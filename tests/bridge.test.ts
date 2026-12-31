import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  bridgeTokenPath,
  disableBridgeToken,
  enableBridgeToken,
  readBridgeToken,
  verifyBridgeToken
} from '../src/bridge';
import { localRequest } from '../src/security';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'margin-bridge-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function makeReq(path: string, headers: Record<string, string>) {
  return new Request(`http://127.0.0.1:3210${path}`, {
    method: 'POST',
    headers: { host: '127.0.0.1:3210', ...headers }
  });
}

describe('local browser bridge token security', () => {
  it('starts disabled, creates a 0600 64-hex token, rotates cleanly, and disables cleanly', () => {
    expect(readBridgeToken(dir)).toBeNull();
    const first = enableBridgeToken(dir);
    expect(first).toMatch(/^[a-f0-9]{64}$/);
    expect(statSync(bridgeTokenPath(dir)).mode & 0o777).toBe(0o600);
    expect(enableBridgeToken(dir)).toBe(first);
    expect(verifyBridgeToken(dir, first)).toBe(true);

    const rotated = enableBridgeToken(dir, true);
    expect(rotated).toMatch(/^[a-f0-9]{64}$/);
    expect(rotated).not.toBe(first);
    expect(verifyBridgeToken(dir, first)).toBe(false);
    expect(verifyBridgeToken(dir, rotated)).toBe(true);

    disableBridgeToken(dir);
    expect(readBridgeToken(dir)).toBeNull();
    expect(verifyBridgeToken(dir, rotated)).toBe(false);
  });

  it('refuses symlinked bridge-token files (O_NOFOLLOW)', () => {
    const outside = join(dir, 'outside-token');
    const valid = 'a'.repeat(64);
    writeFileSync(outside, valid, { mode: 0o600 });
    symlinkSync(outside, bridgeTokenPath(dir));
    expect(readBridgeToken(dir)).toBeNull();
    expect(verifyBridgeToken(dir, valid)).toBe(false);
  });

  it('enforces strict extension origin + valid token + endpoint scoping + non-cross-site', () => {
    const validToken = enableBridgeToken(dir);

    // Same-origin Margin UI works without bridge token
    expect(
      localRequest(makeReq('/api/import', { origin: 'http://127.0.0.1:3210' }), true, { bridgeDir: dir })
    ).toEqual({ viaBridge: false });

    // Valid chrome-extension and moz-extension origins with valid token succeed on bridge-enabled endpoint
    expect(
      localRequest(
        makeReq('/api/import', {
          origin: 'chrome-extension://abcdefghijklmnop',
          'x-margin-bridge-token': validToken
        }),
        true,
        { bridgeDir: dir }
      )
    ).toEqual({ viaBridge: true });
    expect(
      localRequest(
        makeReq('/api/import', {
          origin: 'moz-extension://1234abcd-5678',
          'x-margin-bridge-token': validToken
        }),
        true,
        { bridgeDir: dir }
      )
    ).toEqual({ viaBridge: true });

    // Wrong token is rejected
    expect(() =>
      localRequest(
        makeReq('/api/import', {
          origin: 'chrome-extension://abcdefghijklmnop',
          'x-margin-bridge-token': 'b'.repeat(64)
        }),
        true,
        { bridgeDir: dir }
      )
    ).toThrow('originate from Margin');

    // Web origins (x.com / evil.test) are rejected even with the valid token
    for (const badOrigin of ['https://x.com', 'https://evil.test', 'null']) {
      expect(() =>
        localRequest(
          makeReq('/api/import', {
            origin: badOrigin,
            'x-margin-bridge-token': validToken
          }),
          true,
          { bridgeDir: dir }
        )
      ).toThrow('originate from Margin');
    }

    // Cross-site Sec-Fetch-Site header is rejected even with valid token & extension origin
    expect(() =>
      localRequest(
        makeReq('/api/import', {
          origin: 'chrome-extension://abcdefghijklmnop',
          'sec-fetch-site': 'cross-site',
          'x-margin-bridge-token': validToken
        }),
        true,
        { bridgeDir: dir }
      )
    ).toThrow('Cross-site');

    // Non-bridge endpoints (without bridgeDir, e.g. /api/backup, /api/library) reject extension origin + token
    expect(() =>
      localRequest(
        makeReq('/api/backup', {
          origin: 'chrome-extension://abcdefghijklmnop',
          'x-margin-bridge-token': validToken
        }),
        true
      )
    ).toThrow('originate from Margin');

    // Disabled bridge rejects previously valid token
    disableBridgeToken(dir);
    expect(() =>
      localRequest(
        makeReq('/api/import', {
          origin: 'chrome-extension://abcdefghijklmnop',
          'x-margin-bridge-token': validToken
        }),
        true,
        { bridgeDir: dir }
      )
    ).toThrow('originate from Margin');
  });

  it('ships a least-privilege MV3 extension manifest restricted to loopback and X pages', () => {
    const manifest = JSON.parse(
      readFileSync(join(process.cwd(), 'extensions/margin-bridge/manifest.json'), 'utf8')
    );
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.permissions).toEqual(['activeTab', 'storage']);
    expect(manifest.permissions).not.toContain('cookies');
    expect(manifest.permissions).not.toContain('<all_urls>');
    expect(manifest.host_permissions).toEqual(['http://127.0.0.1:3210/*', 'http://localhost:3210/*']);
  });
});
