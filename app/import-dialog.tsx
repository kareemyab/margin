'use client';
import { useState, useRef, useEffect } from 'react';
import { api } from './post-content';
import Icon from './icons';

type Preview = {
  format: string;
  records: number;
  bookmarks: number;
  duplicates: number;
  issues: { index: number; message: string }[];
  missing: string[];
  preview: { id: string; text: string }[];
};

export function ImportDialog({
  onClose,
  onImported,
  onBusyChange
}: {
  onClose: () => void;
  onImported: () => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const [text, setText] = useState('');
  const [name, setName] = useState('pasted.json');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Record<string, unknown> | null>(null);
  const [restore, setRestore] = useState(false);
  const [isDemo, setIsDemo] = useState(false);
  const [bridge, setBridge] = useState<{ enabled: boolean; token: string | null } | null>(null);
  const [bridgeBusy, setBridgeBusy] = useState(false);
  const [bridgeCopied, setBridgeCopied] = useState(false);
  const file = useRef<HTMLInputElement>(null);

  useEffect(() => {
    onBusyChange?.(busy);
    return () => onBusyChange?.(false);
  }, [busy, onBusyChange]);

  async function loadBridge() {
    try {
      setBridge(await api<{ enabled: boolean; token: string | null }>('/api/bridge'));
    } catch {}
  }

  async function updateBridge(action: 'enable' | 'rotate' | 'disable') {
    setBridgeBusy(true);
    setError('');
    try {
      setBridge(await api<{ enabled: boolean; token: string | null }>('/api/bridge', { action }));
      setBridgeCopied(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBridgeBusy(false);
    }
  }

  async function copyBridgeToken() {
    if (!bridge?.token) return;
    try {
      await navigator.clipboard.writeText(bridge.token);
      setBridgeCopied(true);
      setTimeout(() => setBridgeCopied(false), 2000);
    } catch {}
  }

  function attemptClose() {
    if (busy) return;
    onClose();
  }

  async function loadFile(f: File) {
    setIsDemo(false);
    if (f.size > 150 * 1024 * 1024) {
      setError('File exceeds 150 MB. Split the export or copy the data directory for a full backup.');
      return;
    }
    setError('');
    setText(await f.text());
    setName(f.name);
    setPreview(null);
    setDone(null);
  }

  async function inspect() {
    setBusy(true);
    setError('');
    try {
      setPreview(await api<Preview>('/api/import', { text, name, preview: true }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function commit() {
    setBusy(true);
    setError('');
    try {
      if (restore) {
        const response = await fetch('/api/import?restore=1', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: text
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Restore failed');
        setDone(result);
      } else {
        setDone(await api(isDemo ? '/api/demo' : '/api/import', { text, name, restore: false }));
      }
      onImported();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function demo() {
    try {
      const response = await fetch('/demo.json');
      setText(await response.text());
      setName('synthetic-demo.json');
      setIsDemo(true);
      setRestore(false);
      setPreview(null);
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <div className="modal-scrim" onClick={attemptClose}>
      <section
        className="modal import-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="import-title"
        onClick={e => e.stopPropagation()}
      >
        <button
          type="button"
          className="modal-close icon-button"
          aria-label="Close import"
          disabled={busy}
          onClick={attemptClose}
        >
          <Icon name="close" size={16} />
        </button>
        <h2 id="import-title">Import bookmarks</h2>
        <p>Your files and reading history stay on this Mac.</p>

        {busy ? (
          <div className="cooldown-banner" role="status" style={{ marginBottom: 14, borderRadius: 6 }}>
            Import in progress — wait for completion.
          </div>
        ) : null}

        <div className="import-tabs">
          <button
            type="button"
            className={!restore ? 'selected' : ''}
            disabled={busy}
            onClick={() => {
              setRestore(false);
              setPreview(null);
              setDone(null);
            }}
          >
            Import bookmarks
          </button>
          <button
            type="button"
            className={restore ? 'selected' : ''}
            disabled={busy}
            onClick={() => {
              setRestore(true);
              setPreview(null);
              setDone(null);
            }}
          >
            Restore a Margin backup
          </button>
        </div>

        {done ? (
          <div className="import-success">
            <Icon name="check" size={28} />
            <h3>{restore ? 'Library restored' : 'Import saved'}</h3>
            <p className="mono">
              {String(done.discovered ?? 0)} bookmark IDs · {String(done.inserted ?? 0)} new posts ·{' '}
              {String(done.enriched ?? 0)} enriched
            </p>
            {Array.isArray(done.missing) && done.missing.length ? (
              <p className="warning-text">{done.missing.length} IDs still need content.</p>
            ) : null}
            {Array.isArray(done.issues) && done.issues.length ? (
              <p className="warning-text">
                {done.issues.length} records could not be imported. See Import history for details.
              </p>
            ) : null}
            <button type="button" className="primary-button" onClick={onClose}>
              Open your library
            </button>
          </div>
        ) : (
          <>
            <button
              type="button"
              className="drop-zone"
              disabled={busy}
              onClick={() => file.current?.click()}
              onDragOver={e => e.preventDefault()}
              onDrop={e => {
                e.preventDefault();
                if (busy) return;
                const f = e.dataTransfer.files[0];
                if (f) void loadFile(f);
              }}
            >
              <Icon name="import" size={22} />
              <strong>{text ? name : 'Choose or drop an export file'}</strong>
              <span>
                {restore
                  ? 'Margin portable library JSON (<= 150 MB)'
                  : 'JSON, bookmark.js, Markdown, or CSV (<= 150 MB)'}
              </span>
            </button>
            <input
              ref={file}
              type="file"
              className="sr-only"
              aria-label="Choose import file"
              accept=".json,.js,.md,.csv"
              onChange={e => {
                const f = e.target.files?.[0];
                if (f) void loadFile(f);
              }}
            />

            <details className="paste-details">
              <summary>Or paste JSON or a single X post URL</summary>
              <textarea
                aria-label="Paste import content"
                rows={6}
                value={text}
                disabled={busy}
                onChange={e => {
                  setText(e.target.value);
                  setIsDemo(false);
                  setName('pasted.json');
                  setPreview(null);
                }}
                placeholder="https://x.com/author/status/123…"
              />
            </details>

            {!restore ? (
              <details
                className="paste-details"
                onToggle={e => {
                  if ((e.currentTarget as HTMLDetailsElement).open && !bridge) void loadBridge();
                }}
              >
                <summary>Browser extension bridge (send directly from X)</summary>
                <div className="preview-panel" style={{ marginTop: 10 }}>
                  <p className="muted" style={{ marginBottom: 10 }}>
                    Optional opt-in pairing token for the local Margin Bridge extension (
                    <code>extensions/margin-bridge</code>). Disabled by default; only accepts non-restore bookmark
                    imports on this Mac.
                  </p>
                  {bridge?.enabled && bridge.token ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      <code
                        data-testid="bridge-token-value"
                        style={{
                          display: 'block',
                          padding: '8px 10px',
                          background: 'var(--bg-canvas)',
                          border: '1px solid var(--line)',
                          borderRadius: 4,
                          fontSize: 11,
                          overflowWrap: 'anywhere',
                          userSelect: 'all'
                        }}
                      >
                        {bridge.token}
                      </code>
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        <button type="button" className="secondary-button" onClick={() => void copyBridgeToken()}>
                          {bridgeCopied ? 'Copied' : 'Copy token'}
                        </button>
                        <button
                          type="button"
                          className="secondary-button"
                          disabled={bridgeBusy}
                          onClick={() => void updateBridge('rotate')}
                        >
                          Rotate token
                        </button>
                        <button
                          type="button"
                          className="danger-button"
                          disabled={bridgeBusy}
                          onClick={() => void updateBridge('disable')}
                        >
                          Disable bridge
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="secondary-button"
                      disabled={bridgeBusy}
                      onClick={() => void updateBridge('enable')}
                    >
                      Enable browser bridge
                    </button>
                  )}
                </div>
              </details>
            ) : null}

            {!restore ? (
              <div className="import-support">
                <p>
                  Supports Margin JSON v1, X archive exports, CSV, XClipper JSON, and Markdown.
                </p>
                <button type="button" className="text-button" disabled={busy} onClick={() => void demo()}>
                  Try the synthetic sample library ↗
                </button>
              </div>
            ) : (
              <div className="import-support">
                <p>
                  Restore verifies media hashes and merges into this library without removing existing notes. For
                  directory backups (&gt; 90 MiB media), run{' '}
                  <code>node --experimental-strip-types scripts/restore.ts &lt;dir&gt;</code>.
                </p>
              </div>
            )}

            {preview ? (
              <div className="preview-panel">
                <div className="section-header">
                  <strong>{preview.format}</strong>
                  <span className="badge accent">Import preview</span>
                </div>
                <div className="preview-counts">
                  <span>
                    <strong>{preview.bookmarks}</strong> bookmark IDs
                  </span>
                  <span>
                    <strong>{preview.records}</strong> post records
                  </span>
                  <span>
                    <strong>{preview.duplicates}</strong> duplicates
                  </span>
                </div>
                {preview.missing.length ? (
                  <p className="warning-text">{preview.missing.length} records contain IDs without text.</p>
                ) : null}
                {preview.issues.length ? (
                  <details>
                    <summary>{preview.issues.length} invalid records will be skipped</summary>
                    {preview.issues.slice(0, 10).map((i, n) => (
                      <p key={n}>
                        Record {i.index + 1}: {i.message}
                      </p>
                    ))}
                  </details>
                ) : null}
                {preview.preview.map((p, n) => (
                  <p className="preview-excerpt" key={n}>
                    {p.text.slice(0, 140) || `Post ${p.id} — content missing`}
                  </p>
                ))}
              </div>
            ) : null}

            {error ? (
              <p className="error-text" role="alert">
                {error}
              </p>
            ) : null}

            <div className="modal-actions">
              <button type="button" className="text-button" disabled={busy} onClick={attemptClose}>
                Cancel
              </button>
              <button
                type="button"
                className="primary-button"
                disabled={!text.trim() || busy}
                aria-busy={busy}
                onClick={() => void (preview || restore ? commit() : inspect())}
              >
                {busy ? 'Working…' : restore ? 'Restore library' : preview ? 'Import into library' : 'Preview import'}
                <Icon name="arrow" size={14} />
              </button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
