import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const files = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' })
  .split('\n')
  .filter(Boolean);

const forbiddenPathPatterns = [
  /\.sqlite$/i,
  /\.db$/i,
  /\.jsonl$/i,
  /^data\//,
  /^captures\//,
  /^backups\//,
  /^logs\//,
  /^\.scratch\//,
  /^graphify-out\//,
  /^test-results\//,
  /^\.env$/,
  /^\.env\.(?!example$)/,
  /bridge-token/,
  /verification\.json$/i,
  /personal/i,
  /CURRENT_RECOVERY/i,
  /RECOVERY_WORKING_RECORD/i,
  /ACQUISITION_STATUS/i,
  /checkpoint-acquisition/i,
  /import-bookmark-membership/i
];

const forbiddenContentPatterns = [
  { label: 'macOS username / home path', re: /\/Users\/[A-Za-z0-9._-]+|kareemb/i },
  { label: 'personal backup snapshot', re: /checkpoint-context|margin-2026-10-19/i },
  { label: 'personal library counts', re: /\b865\s*bookmarks|\b2,?551\s*posts|\b2,?916\s*assets/i },
  { label: 'personal recovery log reference', re: /CURRENT_RECOVERY|ACQUISITION_STATUS|RECOVERY_WORKING_RECORD/i },
  { label: 'private key block', re: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ }
];

const forbiddenPngChunks = new Set(['tEXt', 'iTXt', 'zTXt', 'eXIf', 'tIME']);
const allowedEmailDomains = new Set(['example.com', 'example.org', 'users.noreply.github.com']);
const textExt = /\.(ts|tsx|js|mjs|cjs|json|md|css|html|yml|yaml|txt|csv|example|gitignore)$/i;
const failures = [];

function checkPngChunks(filePath) {
  const buf = readFileSync(filePath);
  if (buf.length < 8 || buf.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') return [];
  const found = [];
  let off = 8;
  while (off + 12 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.subarray(off + 4, off + 8).toString('ascii');
    if (forbiddenPngChunks.has(type)) found.push(type);
    off += 12 + len;
  }
  return found;
}

for (const file of files) {
  if (file === 'scripts/check-public-hygiene.mjs') continue;
  for (const pattern of forbiddenPathPatterns) {
    if (pattern.test(file)) {
      failures.push(`Forbidden tracked path: ${file} (matched ${pattern})`);
    }
  }
  const full = join(root, file);
  let size = 0;
  try {
    size = statSync(full).size;
  } catch {
    continue;
  }
  if (size > 2 * 1024 * 1024) {
    failures.push(`Oversized tracked file (${size} bytes): ${file}`);
    continue;
  }
  if (/\.png$/i.test(file)) {
    const badChunks = checkPngChunks(full);
    if (badChunks.length) {
      failures.push(`PNG metadata chunks (${badChunks.join(', ')}) found in ${file}`);
    }
    continue;
  }
  if (textExt.test(file) || file === 'LICENSE' || file === '.gitignore') {
    const content = readFileSync(full, 'utf8');
    for (const { label, re } of forbiddenContentPatterns) {
      const m = content.match(re);
      if (m) {
        failures.push(`Forbidden content (${label}) in ${file}: "${m[0]}"`);
      }
    }
    if (file !== 'package-lock.json') {
      // Check for real 18-19 digit X status IDs outside synthetic test prefixes (1900000000...)
      const statusIds = content.matchAll(/\b(\d{18,19})\b/g);
      for (const match of statusIds) {
        const id = match[1];
        if (!id.startsWith('1900000000')) {
          failures.push(`Potential real X status ID in ${file}: ${id}`);
        }
      }
      // Check for non-synthetic email addresses
      const emails = content.matchAll(/\b[A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g);
      for (const match of emails) {
        const domain = match[1].toLowerCase();
        if (!allowedEmailDomains.has(domain)) {
          failures.push(`Potential private email in ${file}: ${match[0]}`);
        }
      }
    }
  }
}

if (failures.length) {
  console.error('Public hygiene audit FAILED:\n' + failures.map(f => `  - ${f}`).join('\n'));
  process.exit(1);
}

console.log(`Public hygiene audit PASSED (${files.length} tracked files checked, 0 leaks).`);
