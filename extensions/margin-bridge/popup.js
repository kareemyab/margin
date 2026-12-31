'use strict';

const countEl = document.getElementById('count');
const hintEl = document.getElementById('hint');
const sendBtn = document.getElementById('sendBtn');
const downloadBtn = document.getElementById('downloadBtn');
const statusEl = document.getElementById('status');
const pairDetails = document.getElementById('pairDetails');
const tokenInput = document.getElementById('tokenInput');
const urlInput = document.getElementById('urlInput');
const savePairBtn = document.getElementById('savePairBtn');

let currentPayload = null;

function showStatus(text, kind) {
  statusEl.textContent = text;
  statusEl.className = `status ${kind}`;
}

async function loadSettings() {
  const stored = await chrome.storage.local.get(['bridgeToken', 'marginUrl']);
  if (stored.bridgeToken) tokenInput.value = stored.bridgeToken;
  else pairDetails.open = true;
  if (stored.marginUrl) urlInput.value = stored.marginUrl;
}

async function refreshTabCapture() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id || !tab.url || !/^https:\/\/x\.com\/(i\/bookmarks|[^/]+\/status\/)/i.test(tab.url)) {
      countEl.textContent = '0';
      hintEl.textContent = 'Open x.com/i/bookmarks (or any X post) and scroll naturally to capture posts.';
      sendBtn.disabled = true;
      downloadBtn.disabled = true;
      return;
    }

    const res = await chrome.tabs.sendMessage(tab.id, { type: 'MARGIN_GET_CAPTURED' });
    if (!res?.ok) throw new Error('Reload the X tab once so Margin Bridge can attach.');
    currentPayload = res.payload;
    countEl.textContent = String(res.count);
    hintEl.textContent =
      res.count > 0
        ? `${res.count} rendered post${res.count === 1 ? '' : 's'} ready from this tab. Scroll further to gather more.`
        : 'Scroll your bookmarks timeline to capture visible posts.';
    sendBtn.disabled = res.count === 0;
    downloadBtn.disabled = res.count === 0;
  } catch {
    countEl.textContent = '0';
    hintEl.textContent = 'Reload your open x.com/i/bookmarks tab once after installing Margin Bridge.';
    sendBtn.disabled = true;
    downloadBtn.disabled = true;
  }
}

savePairBtn.addEventListener('click', async () => {
  const token = tokenInput.value.trim();
  const marginUrl = urlInput.value.trim() || 'http://127.0.0.1:3210';
  if (token && !/^[a-f0-9]{64}$/.test(token)) {
    showStatus('Token must be the 64-character hex string copied from Margin.', 'err');
    return;
  }
  await chrome.storage.local.set({ bridgeToken: token, marginUrl });
  showStatus('Pairing saved locally.', 'ok');
  if (token) pairDetails.open = false;
});

sendBtn.addEventListener('click', async () => {
  if (!currentPayload) return;
  sendBtn.disabled = true;
  sendBtn.textContent = 'Sending…';
  statusEl.className = 'status';
  try {
    const res = await chrome.runtime.sendMessage({
      type: 'MARGIN_SEND_IMPORT',
      payload: currentPayload
    });
    if (!res?.ok) {
      showStatus(res?.error || 'Import failed.', 'err');
    } else {
      const r = res.result || {};
      showStatus(`Saved: ${r.inserted ?? 0} new · ${r.enriched ?? 0} enriched (${r.discovered ?? 0} IDs)`, 'ok');
    }
  } catch (err) {
    showStatus(err instanceof Error ? err.message : 'Send failed.', 'err');
  } finally {
    sendBtn.textContent = 'Send to Margin';
    sendBtn.disabled = !currentPayload?.posts?.length;
  }
});

downloadBtn.addEventListener('click', () => {
  if (!currentPayload) return;
  const blob = new Blob([JSON.stringify(currentPayload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `margin-bookmarks-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  showStatus('Exported JSON file. Drop it into Margin → Import.', 'ok');
});

void loadSettings().then(refreshTabCapture);
