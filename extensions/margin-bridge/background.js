'use strict';

const DEFAULT_MARGIN_URL = 'http://127.0.0.1:3210';
const TOKEN_RE = /^[a-f0-9]{64}$/;

function validateLoopbackUrl(raw) {
  let u;
  try {
    u = new URL((raw || DEFAULT_MARGIN_URL).trim());
  } catch {
    throw new Error('Margin URL must be http://127.0.0.1:3210 or http://localhost:<port>.');
  }
  if (u.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(u.hostname) || u.username || u.password) {
    throw new Error('Margin Bridge only connects to local loopback URLs (127.0.0.1 or localhost).');
  }
  return u.origin;
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.type !== 'MARGIN_SEND_IMPORT') return;

  (async () => {
    try {
      const stored = await chrome.storage.local.get(['marginUrl', 'bridgeToken']);
      const baseUrl = validateLoopbackUrl(stored.marginUrl);
      const token = String(stored.bridgeToken || '').trim();
      if (!TOKEN_RE.test(token)) {
        throw new Error('Missing or invalid pairing token. Enable the browser bridge in Margin → Import and paste the token here.');
      }

      const response = await fetch(`${baseUrl}/api/import`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Margin-Bridge-Token': token
        },
        body: JSON.stringify({
          name: `x-extension-${new Date().toISOString().slice(0, 10)}.json`,
          text: JSON.stringify(message.payload),
          preview: false,
          restore: false
        })
      });

      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(result.error || `Margin rejected the import (HTTP ${response.status}).`);
      }
      sendResponse({ ok: true, result });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not connect to Margin.';
      const friendly = msg.includes('Failed to fetch')
        ? 'Margin is not reachable on localhost. Start Margin first (or use Download JSON).'
        : msg;
      sendResponse({ ok: false, error: friendly });
    }
  })();

  return true;
});
