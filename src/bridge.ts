import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { constants, closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeSync } from 'node:fs';
import { join } from 'node:path';

const TOKEN_RE = /^[a-f0-9]{64}$/;

export function bridgeTokenPath(dir: string) {
  return join(dir, 'bridge-token');
}

export function readBridgeToken(dir: string): string | null {
  try {
    const fd = openSync(bridgeTokenPath(dir), constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const value = readFileSync(fd, 'utf8').trim();
      return TOKEN_RE.test(value) ? value : null;
    } finally {
      closeSync(fd);
    }
  } catch {
    return null;
  }
}

export function enableBridgeToken(dir: string, rotate = false): string {
  if (!rotate) {
    const existing = readBridgeToken(dir);
    if (existing) return existing;
  }
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const token = randomBytes(32).toString('hex');
  const tmp = join(dir, `.pending-bridge-token-${randomUUID()}`);
  const fd = openSync(tmp, 'wx', 0o600);
  try {
    writeSync(fd, `${token}\n`, 0, 'utf8');
    fsyncSync(fd);
  } catch (error) {
    closeSync(fd);
    try { unlinkSync(tmp); } catch {}
    throw error;
  }
  closeSync(fd);
  try {
    renameSync(tmp, bridgeTokenPath(dir));
  } catch (error) {
    try { unlinkSync(tmp); } catch {}
    throw error;
  }
  return token;
}

export function disableBridgeToken(dir: string): void {
  try {
    unlinkSync(bridgeTokenPath(dir));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

export function verifyBridgeToken(dir: string, candidate: string | null | undefined): boolean {
  if (!candidate) return false;
  const trimmed = candidate.trim();
  if (!TOKEN_RE.test(trimmed)) return false;
  const expected = readBridgeToken(dir);
  if (!expected) return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(trimmed, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}
