'use client';
import { useState, useEffect, useRef, useCallback, type MouseEvent } from 'react';
import type { LibraryItem } from '@/src/domain';
import Icon from './icons';
import { Reader } from './reader';
import { ImportDialog } from './import-dialog';
import { SegmentedMeter, ImageLightbox } from './war-room-ui';
import { searchTerms, passageMatch } from '@/src/search-passage';
import {
  api,
  titleOf,
  Avatar,
  formatDate,
  displayPostMedia,
  quoteHasVideo,
  annotated,
  followCapturedPostInContainer,
  Media,
  Resource,
  Embedded,
  Quote,
  type PageResult,
  type Health,
  type ReaderData,
  type ReaderPost,
  type ZoomAsset
} from './post-content';

export { api, titleOf, Avatar, formatDate };
export type { ReaderPost, ReaderData };

type JobRow = {
  id: string;
  kind: string;
  url: string;
  status: string;
  error: string;
  attempts: number;
};

type ImportRun = {
  id: string;
  createdAt: string;
  name: string;
  report: Record<string, unknown>;
};

const MAX_STREAM_CACHE = 50;
const INITIAL_INLINE_THREAD_POSTS = 3;
const COLLECTION_DOT_COLORS = ['#3B82F6', '#D95F2B', '#16A34A', '#7C3AED', '#0891B2', '#CA8A04'];

export default function Margin() {
  const [backupBusy, setBackupBusy] = useState(false);
  const [jsonBackupBusy, setJsonBackupBusy] = useState(false);
  const [view, setView] = useState('library');
  const [collection, setCollection] = useState('');
  const [query, setQuery] = useState('');
  const [readState, setReadState] = useState('');
  const [sort, setSort] = useState('saved');
  const [page, setPage] = useState(1);
  const [author, setAuthor] = useState('');
  const [type, setType] = useState('');
  const [tag, setTag] = useState('');
  const [after, setAfter] = useState('');
  const [before, setBefore] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);

  const [data, setData] = useState<PageResult>({ items: [], total: 0, page: 1 });
  const [health, setHealth] = useState<Health | null>(null);
  const [collections, setCollections] = useState<{ collection: string; n: number }[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  const [reader, setReader] = useState<ReaderData | null>(null);
  const [dark, setDark] = useState(false);
  const [focus, setFocus] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [refresh, setRefresh] = useState(0);
  const [organize, setOrganize] = useState(false);
  const [group, setGroup] = useState('');
  const [tags, setTags] = useState('');
  const [notice, setNotice] = useState('');
  const [savingIds, setSavingIds] = useState<string[]>([]);
  const [runs, setRuns] = useState<ImportRun[]>([]);
  const [jobs, setJobs] = useState<JobRow[]>([]);
  const [totalJobs, setTotalJobs] = useState(0);
  const [jobFilter, setJobFilter] = useState<'all' | 'failed' | 'running' | 'pending' | 'succeeded'>('all');

  // Calm minimalism state: notes drawer is CLOSED by default (opens only when user clicks Notes or presses N)
  const [activeId, setActiveId] = useState<string | null>(null);
  const [notesDrawerOpen, setNotesDrawerOpen] = useState(false);
  const [leftDrawerOpen, setLeftDrawerOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [readingSize, setReadingSize] = useState(15);
  const [zoom, setZoom] = useState<ZoomAsset | null>(null);
  const [expandedThreads, setExpandedThreads] = useState<Record<string, boolean>>({});
  const [hydratedMap, setHydratedMap] = useState<Record<string, ReaderData>>({});

  // On-demand notes composer state
  const [drawerNoteOpen, setDrawerNoteOpen] = useState(false);
  const [drawerNoteText, setDrawerNoteText] = useState('');
  const [drawerSaving, setDrawerSaving] = useState(false);

  const saving = useRef(new Set<string>());
  const search = useRef<HTMLInputElement>(null);
  const streamScrollRef = useRef<HTMLDivElement>(null);
  const savedScrollTop = useRef(0);
  const streamCacheRef = useRef<Map<string, ReaderData>>(new Map());
  const inFlightHydrateRef = useRef<Set<string>>(new Set());
  const pendingHydrateQueueRef = useRef<Set<string>>(new Set());
  const hydrateBatchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const readerModalDismissRef = useRef<(() => boolean) | null>(null);
  const drawerFileRef = useRef<HTMLInputElement>(null);

  // Sync theme (ACME minimalist light default unless explicitly set to 'dark') and viewport/size preferences
  useEffect(() => {
    setDark(localStorage.getItem('margin-theme') === 'dark');
    const storedSize = Number(localStorage.getItem('margin-reader-size'));
    if (storedSize >= 14 && storedSize <= 28) setReadingSize(storedSize);
    const mq = window.matchMedia('(max-width: 800px)');
    const apply = () => setIsMobile(mq.matches);
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    localStorage.setItem('margin-theme', dark ? 'dark' : 'light');
  }, [dark]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(''), 4000);
    return () => clearTimeout(t);
  }, [notice]);

  function updateReadingSize(n: number) {
    const clamped = Math.max(14, Math.min(28, n));
    setReadingSize(clamped);
    localStorage.setItem('margin-reader-size', String(clamped));
  }

  // Batched lightweight read-only stream hydration (zero synchronous SHA-256 disk hashing)
  const flushHydrationBatch = useCallback(() => {
    hydrateBatchTimerRef.current = null;
    const batchIds = [...pendingHydrateQueueRef.current]
      .filter(id => !streamCacheRef.current.has(id) && !inFlightHydrateRef.current.has(id))
      .slice(0, 12);
    if (!batchIds.length) return;
    for (const id of batchIds) {
      pendingHydrateQueueRef.current.delete(id);
      inFlightHydrateRef.current.add(id);
    }
    api<{ items: Record<string, ReaderData> }>(
      `/api/library?mode=stream&ids=${encodeURIComponent(batchIds.join(','))}`
    )
      .then(res => {
        const cache = streamCacheRef.current;
        for (const [id, payload] of Object.entries(res.items || {})) {
          cache.delete(id);
          cache.set(id, payload);
        }
        while (cache.size > MAX_STREAM_CACHE) {
          const oldest = cache.keys().next().value;
          if (oldest) cache.delete(oldest);
          else break;
        }
        setHydratedMap(prev => ({ ...prev, ...(res.items || {}) }));
      })
      .catch(() => {})
      .finally(() => {
        for (const id of batchIds) inFlightHydrateRef.current.delete(id);
        if (pendingHydrateQueueRef.current.size > 0 && !hydrateBatchTimerRef.current) {
          hydrateBatchTimerRef.current = setTimeout(flushHydrationBatch, 30);
        }
      });
  }, []);

  const requestHydrate = useCallback(
    (ids: string[], force = false) => {
      if (force) {
        for (const id of ids) streamCacheRef.current.delete(id);
      }
      let added = false;
      for (const id of ids) {
        if (!streamCacheRef.current.has(id) && !inFlightHydrateRef.current.has(id)) {
          pendingHydrateQueueRef.current.add(id);
          added = true;
        }
      }
      if (added && !hydrateBatchTimerRef.current) {
        hydrateBatchTimerRef.current = setTimeout(flushHydrationBatch, 20);
      }
    },
    [flushHydrationBatch]
  );

  // Main Library + Health + Collections fetch
  useEffect(() => {
    let active = true;
    const t = setTimeout(() => {
      setLoading(true);
      setError('');
      const params = new URLSearchParams({
        view: collection ? 'library' : view,
        q: query,
        readState,
        collection,
        sort,
        page: String(page),
        author,
        type,
        tag,
        after,
        before
      });
      Promise.all([
        api<PageResult>(`/api/library?${params}`),
        api<Health>('/api/library?mode=health'),
        api<{ collection: string; n: number }[]>('/api/library?mode=collections')
      ])
        .then(([d, h, c]) => {
          if (!active) return;
          setHealth(h);
          setCollections(c);
          const lastPage = Math.max(1, Math.ceil(d.total / 24));
          if (page > lastPage) {
            setPage(lastPage);
            return;
          }
          setData(d);
          setSelected(ids => ids.filter(id => d.items.some(item => item.id === id)));
          setActiveId(prev => (prev && d.items.some(item => item.id === prev) ? prev : d.items[0]?.id || null));
          if (d.items.length) {
            requestHydrate(d.items.slice(0, 8).map(i => i.id), refresh > 0);
          }
        })
        .catch(e => active && setError(e.message))
        .finally(() => active && setLoading(false));
    }, 140);
    return () => {
      active = false;
      clearTimeout(t);
    };
  }, [view, query, readState, collection, sort, page, author, type, tag, after, before, refresh, requestHydrate]);

  // IntersectionObserver for lazy stream hydration as user scrolls
  useEffect(() => {
    if (view === 'imports' || reader || !data.items.length) return;
    const root = streamScrollRef.current;
    if (!root || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      entries => {
        const visibleIds: string[] = [];
        for (const entry of entries) {
          if (entry.isIntersecting) {
            const id = (entry.target as HTMLElement).dataset.id;
            if (id) visibleIds.push(id);
          }
        }
        if (visibleIds.length) requestHydrate(visibleIds);
      },
      { root, rootMargin: '250px' }
    );
    const nodes = root.querySelectorAll<HTMLElement>('.library-row[data-id]');
    nodes.forEach(node => observer.observe(node));
    return () => observer.disconnect();
  }, [view, reader, data.items, requestHydrate]);

  // Fetch imports + jobs when viewing Import & preservation
  const fetchOps = useCallback(async () => {
    const [r, jobsResp] = await Promise.all([
      api<ImportRun[]>('/api/library?mode=imports'),
      fetch('/api/jobs', { cache: 'no-store' })
    ]);
    const jData = await jobsResp.json();
    if (!jobsResp.ok) throw new Error(jData.error || 'Failed to load preservation jobs');
    setRuns(r);
    setJobs(Array.isArray(jData) ? jData : []);
    const headerTotal = Number(jobsResp.headers.get('X-Margin-Total-Jobs') || 0);
    setTotalJobs(headerTotal || (Array.isArray(jData) ? jData.length : 0));
  }, []);

  useEffect(() => {
    if (view !== 'imports') return;
    void fetchOps().catch(e => setError(e.message));
  }, [view, refresh, fetchOps]);

  useEffect(() => {
    if (view !== 'imports') return;
    const hasActiveJobs = jobs.some(j => j.status === 'pending' || j.status === 'running');
    if (!hasActiveJobs) return;
    const interval = setInterval(() => {
      void fetchOps().catch(() => {});
      void api<Health>('/api/library?mode=health').then(setHealth).catch(() => {});
    }, 3000);
    return () => clearInterval(interval);
  }, [view, jobs, fetchOps]);

  const activeItem = data.items.find(i => i.id === activeId) || data.items[0] || null;
  const activeHydrated = activeItem ? hydratedMap[activeItem.id] || null : null;

  useEffect(() => {
    setDrawerNoteOpen(false);
    setDrawerNoteText('');
  }, [activeItem?.id]);

  const open = useCallback(async (id: string, enterFocus = false) => {
    try {
      setError('');
      if (streamScrollRef.current) savedScrollTop.current = streamScrollRef.current.scrollTop;
      setActiveId(id);
      setNotesDrawerOpen(false);
      const loaded = await api<ReaderData>(`/api/library?id=${encodeURIComponent(id)}`);
      setReader(loaded);
      streamCacheRef.current.set(id, loaded);
      setHydratedMap(prev => ({ ...prev, [id]: loaded }));
      if (enterFocus) setFocus(true);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  const closeReader = useCallback(() => {
    setReader(null);
    setFocus(false);
    setRefresh(r => r + 1);
    requestAnimationFrame(() => {
      if (streamScrollRef.current) {
        streamScrollRef.current.scrollTo({ top: savedScrollTop.current, behavior: 'instant' });
      }
    });
  }, []);

  // Keyboard shortcuts: '/', 'j', 'k', 'f', 'n', layered 'Escape'
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.matches('input,textarea,select,[contenteditable]')) {
        if (e.key === 'Escape') {
          target.blur();
          if (drawerNoteOpen) setDrawerNoteOpen(false);
        }
        return;
      }

      if (e.key === '/') {
        e.preventDefault();
        search.current?.focus();
        return;
      }

      if (e.key === 'Escape') {
        if (zoom) {
          setZoom(null);
          return;
        }
        if (readerModalDismissRef.current?.()) {
          return;
        }
        if (organize) {
          setOrganize(false);
          return;
        }
        if (importOpen) {
          if (!importBusy) setImportOpen(false);
          return;
        }
        if (leftDrawerOpen) {
          setLeftDrawerOpen(false);
          return;
        }
        if (notesDrawerOpen) {
          setNotesDrawerOpen(false);
          return;
        }
        if (focus) {
          setFocus(false);
          return;
        }
        if (reader) {
          closeReader();
          return;
        }
        return;
      }

      if (e.key === 'f') {
        if (reader) {
          e.preventDefault();
          setFocus(v => !v);
        } else if (activeItem) {
          e.preventDefault();
          void open(activeItem.id, true);
        }
        return;
      }

      if (e.key === 'n' && !reader && view !== 'imports' && activeItem) {
        e.preventDefault();
        setNotesDrawerOpen(v => !v);
        return;
      }

      if ((e.key === 'j' || e.key === 'k') && !reader && view !== 'imports' && data.items.length) {
        e.preventDefault();
        const curIdx = data.items.findIndex(i => i.id === activeId);
        const nextIdx =
          e.key === 'j'
            ? curIdx < 0
              ? 0
              : Math.min(data.items.length - 1, curIdx + 1)
            : curIdx <= 0
              ? 0
              : curIdx - 1;
        const targetId = data.items[nextIdx].id;
        setActiveId(targetId);
        const card = streamScrollRef.current?.querySelector<HTMLElement>(`.library-row[data-id="${targetId}"]`);
        card?.scrollIntoView({
          block: 'nearest',
          behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'
        });
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [
    zoom,
    organize,
    importOpen,
    importBusy,
    leftDrawerOpen,
    notesDrawerOpen,
    focus,
    reader,
    view,
    data.items,
    activeId,
    activeItem,
    drawerNoteOpen,
    open,
    closeReader
  ]);

  function navigate(v: string, c = '') {
    setView(v);
    setCollection(c);
    setPage(1);
    setReadState('');
    setSelected([]);
    setReader(null);
    setFocus(false);
    setNotesDrawerOpen(false);
    setLeftDrawerOpen(false);
  }

  const update = useCallback(async (ids: string[], patch: Record<string, unknown>) => {
    const changingStatus = typeof patch.status === 'string';
    if (changingStatus && ids.some(id => saving.current.has(id))) {
      throw new Error('A reading change is already saving.');
    }
    if (changingStatus) {
      ids.forEach(id => saving.current.add(id));
      setSavingIds([...saving.current]);
    }
    try {
      await api('/api/library', { action: 'update', ids, patch }, true);
      setData(d => ({ ...d, items: d.items.map(item => (ids.includes(item.id) ? { ...item, ...patch } : item)) }));
      setReader(r => (r && ids.includes(r.item.id) ? { ...r, item: { ...r.item, ...patch } } : r));
      setHydratedMap(prev => {
        const next = { ...prev };
        for (const id of ids) {
          if (next[id]) next[id] = { ...next[id], item: { ...next[id].item, ...patch } };
        }
        return next;
      });
      setRefresh(r => r + 1);
    } catch (e) {
      setError((e as Error).message);
      throw e;
    } finally {
      if (changingStatus) {
        ids.forEach(id => saving.current.delete(id));
        setSavingIds([...saving.current]);
      }
    }
  }, []);

  async function batch(patch: Record<string, unknown>) {
    try {
      await update(selected, patch);
      setSelected([]);
      setNotice('Library updated');
      return true;
    } catch {
      return false;
    }
  }

  function organizeItems(ids: string[], item?: LibraryItem) {
    setSelected(ids);
    setGroup(item?.collection || '');
    setTags(item?.tags.join(', ') || '');
    setOrganize(true);
  }

  async function saveDrawerNote() {
    if (!activeItem || !drawerNoteText.trim()) return;
    setDrawerSaving(true);
    try {
      const postId = activeHydrated?.posts[0]?.id || activeItem.id;
      await api('/api/library', {
        action: 'annotate',
        annotation: { postId, quote: '', note: drawerNoteText.trim() }
      });
      setDrawerNoteText('');
      setDrawerNoteOpen(false);
      requestHydrate([activeItem.id], true);
      setNotice('Note saved');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setDrawerSaving(false);
    }
  }

  async function preserveFromStream(itemId: string, kind: 'media' | 'article', urls: string[]) {
    try {
      await api('/api/jobs', { kind, urls });
      requestHydrate([itemId], true);
      setNotice('Preservation queued. The local worker will save accessible content.');
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function attachLocalAssetToActive(event: React.ChangeEvent<HTMLInputElement>) {
    const f = event.target.files?.[0];
    if (!f || !activeItem) return;
    try {
      const response = await fetch(`/api/assets?postId=${encodeURIComponent(activeItem.id)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: f
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      requestHydrate([activeItem.id], true);
      setRefresh(r => r + 1);
      setNotice('Media saved locally');
    } catch (e) {
      setError((e as Error).message);
    }
    event.target.value = '';
  }

  async function downloadJsonBackup() {
    setJsonBackupBusy(true);
    setError('');
    try {
      const response = await fetch('/api/backup', { cache: 'no-store' });
      if (!response.ok) {
        let message = 'JSON backup download failed.';
        try {
          const payload = await response.json();
          if (payload?.error) {
            message = `${payload.error} Use "Save full backup on this Mac" for libraries above the 90 MiB JSON media limit.`;
          }
        } catch {}
        throw new Error(message);
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `margin-library-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setNotice('JSON backup downloaded');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setJsonBackupBusy(false);
    }
  }

  const heading =
    collection ||
    ({ library: 'Your library', imports: 'Import & preservation', hidden: 'Hidden items' }[view] ||
      'Your library');

  const hasFilters = !!(author || tag || type || after || before);
  const showNotesDrawer = !reader && view !== 'imports' && notesDrawerOpen && !!activeItem;
  const shellClass = [
    'app-shell',
    focus ? 'focus-mode' : '',
    showNotesDrawer ? 'with-notes-drawer' : ''
  ]
    .filter(Boolean)
    .join(' ');

  const searchInputNode = (
    <label className="global-search">
      <Icon name="search" size={14} />
      <input
        ref={search}
        placeholder="Search"
        aria-label="Search your library"
        value={query}
        onChange={e => {
          setQuery(e.target.value);
          setPage(1);
          if (reader) setReader(null);
          if (view !== 'library') setView('library');
        }}
      />
      <kbd className="keycap">/</kbd>
    </label>
  );

  // Ops Console health metrics (only rendered inside Import & preservation)
  const totalBookmarks = health?.bookmarks || 0;
  const missingCount = health?.missing.length || 0;
  const totalPosts = health?.posts || 0;
  const partialCount = health?.partial || 0;
  const unverifiedCount = health?.unverifiedEndings || 0;
  const unarchivedCount = health?.unarchivedMedia || 0;
  const archivedAssets = health?.archivedAssets || 0;
  const capturedRatio = totalBookmarks > 0 ? Math.max(0, totalBookmarks - missingCount) / totalBookmarks : 1;
  const fullTextRatio = totalPosts > 0 ? Math.max(0, totalPosts - partialCount - missingCount) / totalPosts : 1;
  const verifiedThreadsRatio = totalBookmarks > 0 ? Math.max(0, totalBookmarks - unverifiedCount) / totalBookmarks : 1;
  const mediaRatio = unarchivedCount === 0 ? 1 : archivedAssets / Math.max(1, archivedAssets + unarchivedCount);
  const filteredJobs = jobFilter === 'all' ? jobs : jobs.filter(j => j.status === jobFilter);
  const cooldownUntil = health?.cooldownUntil || 0;
  const cooldownActive = cooldownUntil > Date.now();

  const activePosts = activeHydrated
    ? [...activeHydrated.posts, ...(activeHydrated.fragments || []).flatMap(f => f.posts)]
    : activeItem
      ? [activeItem as ReaderPost]
      : [];
  const activeSources = activeHydrated ? [...activePosts, ...activeHydrated.quoted] : activePosts;
  const activeUnarchivedUrls = activeSources.flatMap(p =>
    p.media.filter(m => !m.hash && (m.url || m.sourceUrl)).map(m => m.url || m.sourceUrl!)
  );

  return (
    <div className={shellClass}>
      {/* DRAWER SCRIM FOR MOBILE */}
      <div
        className={`drawer-scrim ${leftDrawerOpen || (isMobile && showNotesDrawer) ? 'active' : ''}`}
        onClick={() => {
          setLeftDrawerOpen(false);
          if (isMobile) setNotesDrawerOpen(false);
        }}
      />

      {/* QUIET LEFT SIDEBAR (#F7F7F7 — ACME MINIMALISM) */}
      <aside className={`sidebar ${leftDrawerOpen ? 'drawer-open' : ''}`}>
        <div className="brand-row">
          <button type="button" className="brand" onClick={() => navigate('library')} aria-label="Margin home">
            <span className="brand-mark">m.</span>
            <span>MARGIN</span>
          </button>
        </div>

        {!isMobile ? searchInputNode : null}

        <nav className="sidebar-group" aria-label="Library navigation">
          <button
            type="button"
            aria-label="Your library"
            className={`nav-item ${view === 'library' && !collection ? 'active' : ''}`}
            onClick={() => navigate('library')}
          >
            <Icon name="library" size={15} />
            <span>Your library</span>
            {health ? <span className="nav-count">{health.bookmarks}</span> : null}
          </button>
        </nav>

        <div className="sidebar-group">
          <div className="sidebar-group-head">
            <span className="eyebrow">Collections</span>
            <button
              type="button"
              className="icon-button"
              style={{ width: 22, height: 22 }}
              aria-label="Create collection"
              onClick={() => {
                setSelected(activeItem ? [activeItem.id] : []);
                setGroup('');
                setTags('');
                setOrganize(true);
              }}
            >
              <Icon name="plus" size={13} />
            </button>
          </div>
          <div className="collection-list">
            {collections.length ? (
              collections.map((c, idx) => (
                <button
                  type="button"
                  key={c.collection}
                  onClick={() => navigate('library', c.collection)}
                  className={`nav-item ${collection === c.collection ? 'active' : ''}`}
                >
                  <span
                    className="collection-dot"
                    style={{ background: COLLECTION_DOT_COLORS[idx % COLLECTION_DOT_COLORS.length] }}
                  />
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {c.collection}
                  </span>
                  <span className="nav-count">{c.n}</span>
                </button>
              ))
            ) : (
              <p className="collection-empty">No collections yet.</p>
            )}
          </div>
        </div>

        <div className="sidebar-group">
          <div className="sidebar-group-head">
            <span className="eyebrow">Actions</span>
          </div>
          <button
            type="button"
            className="nav-item"
            onClick={() => {
              setLeftDrawerOpen(false);
              setImportOpen(true);
            }}
          >
            <Icon name="plus" size={15} />
            <span>Import</span>
          </button>
          <button
            type="button"
            aria-label="Import & preservation"
            className={`nav-item ${view === 'imports' ? 'active' : ''}`}
            onClick={() => navigate('imports')}
          >
            <Icon name="import" size={15} />
            <span>Import &amp; preservation</span>
          </button>
          <button
            type="button"
            aria-label="Hidden items"
            className={`nav-item ${view === 'hidden' ? 'active' : ''}`}
            onClick={() => navigate('hidden')}
          >
            <Icon name="eyeOff" size={15} />
            <span>Hidden items</span>
            {health?.hiddenCount ? <span className="nav-count">{health.hiddenCount}</span> : null}
          </button>
        </div>

        <div className="sidebar-footer">
          <div className="local-note">
            <strong>Local archive</strong>
            <span>Stored on this Mac</span>
          </div>
          {!isMobile ? (
            <button
              type="button"
              className="icon-button"
              aria-label={dark ? 'Use light theme' : 'Use dark theme'}
              title={dark ? 'Switch to light theme' : 'Switch to dark theme'}
              onClick={() => setDark(v => !v)}
            >
              <Icon name={dark ? 'sun' : 'moon'} size={15} />
            </button>
          ) : null}
        </div>
      </aside>

      {/* MAIN PURE WHITE CANVAS */}
      <main className="main">
        {!reader ? (
          <header className="canvas-header">
            <div className="canvas-header-left">
              <button
                type="button"
                className="icon-button mobile-menu-btn"
                aria-label="Toggle navigation menu"
                aria-expanded={leftDrawerOpen}
                onClick={() => {
                  setLeftDrawerOpen(v => !v);
                  setNotesDrawerOpen(false);
                }}
              >
                <Icon name="menu" size={16} />
              </button>
              <h1>{heading}</h1>
              {view !== 'imports' ? <span className="count-pill">{data.total}</span> : null}
            </div>

            {isMobile ? (
              <div style={{ flex: '1 1 160px', minWidth: 120, display: 'flex', alignItems: 'center', gap: 6 }}>
                <div style={{ flex: 1 }}>{searchInputNode}</div>
                <button
                  type="button"
                  className="icon-button"
                  aria-label={dark ? 'Use light theme' : 'Use dark theme'}
                  onClick={() => setDark(v => !v)}
                >
                  <Icon name={dark ? 'sun' : 'moon'} size={15} />
                </button>
              </div>
            ) : null}

            {view !== 'imports' ? (
              <div className="canvas-header-right">
                <div className="status-tabs" role="group" aria-label="Reading status">
                  {[
                    ['', 'All'],
                    ['unread', 'Unread'],
                    ['read', 'Read']
                  ].map(([v, label]) => (
                    <button
                      type="button"
                      key={v}
                      className={readState === v ? 'selected' : ''}
                      aria-pressed={readState === v}
                      onClick={() => {
                        setReadState(v);
                        setSelected([]);
                        setPage(1);
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <select
                  className="header-select"
                  aria-label="Sort library"
                  value={sort}
                  onChange={e => {
                    setSort(e.target.value);
                    setPage(1);
                  }}
                >
                  <option value="saved">Recently saved</option>
                  <option value="published">Recently published</option>
                  <option value="oldest">Oldest saved</option>
                </select>

                <button
                  type="button"
                  className={`icon-button ${filtersOpen || hasFilters ? 'saved' : ''}`}
                  aria-label="Toggle filters"
                  aria-expanded={filtersOpen}
                  title="Filter by type, author, tag, or date"
                  onClick={() => setFiltersOpen(v => !v)}
                >
                  <Icon name="sliders" size={15} />
                </button>
              </div>
            ) : null}
          </header>
        ) : null}

        {/* Collapsible Filter Popover Bar (Hidden by default) */}
        {!reader && view !== 'imports' && filtersOpen ? (
          <div className="filter-popover-bar">
            <select
              aria-label="Content type"
              value={type}
              onChange={e => {
                setType(e.target.value);
                setPage(1);
              }}
            >
              <option value="">All content</option>
              <option value="thread">Threads</option>
              <option value="media">With media</option>
              <option value="article">With links</option>
            </select>
            <input
              aria-label="Filter author"
              placeholder="Author or handle"
              value={author}
              onChange={e => {
                setAuthor(e.target.value);
                setPage(1);
              }}
            />
            <input
              aria-label="Filter tag"
              placeholder="Tag"
              value={tag}
              onChange={e => {
                setTag(e.target.value);
                setPage(1);
              }}
            />
            <label>
              From
              <input
                type="date"
                aria-label="Published after"
                value={after}
                onChange={e => {
                  setAfter(e.target.value);
                  setPage(1);
                }}
              />
            </label>
            <label>
              Until
              <input
                type="date"
                aria-label="Published before"
                value={before}
                onChange={e => {
                  setBefore(e.target.value);
                  setPage(1);
                }}
              />
            </label>
            {hasFilters ? (
              <button
                type="button"
                className="text-button"
                onClick={() => {
                  setAuthor('');
                  setTag('');
                  setType('');
                  setAfter('');
                  setBefore('');
                  setPage(1);
                }}
              >
                Clear
              </button>
            ) : null}
          </div>
        ) : null}

        {error ? (
          <div className="error-banner" role="alert">
            <span>{error}</span>
            <button type="button" onClick={() => setError('')} aria-label="Dismiss error">
              <Icon name="close" size={15} />
            </button>
          </div>
        ) : null}

        {reader ? (
          <Reader
            query={query}
            data={reader}
            saving={savingIds.includes(reader.item.id)}
            onBack={closeReader}
            update={patch => update([reader.item.id], patch)}
            reload={() => open(reader.item.id)}
            focus={focus}
            toggleFocus={() => setFocus(v => !v)}
            onOrganize={() => organizeItems([reader.item.id], reader.item)}
            onZoom={setZoom}
            readingSize={readingSize}
            onReadingSizeChange={updateReadingSize}
            registerDismiss={fn => {
              readerModalDismissRef.current = fn;
            }}
          />
        ) : (
          <div className="library-page" ref={streamScrollRef}>
            {view === 'imports' ? (
              <div className="ops-container">
                <div className="health-grid">
                  <div>
                    <span>Bookmark IDs</span>
                    <strong>{totalBookmarks}</strong>
                  </div>
                  <div>
                    <span>Captured posts</span>
                    <strong>{totalPosts}</strong>
                    <SegmentedMeter label="Captured" valueText={`${Math.round(capturedRatio * 100)}%`} ratio={capturedRatio} />
                  </div>
                  <div>
                    <span>Missing content</span>
                    <strong>{missingCount}</strong>
                  </div>
                  <div>
                    <span>Partial text</span>
                    <strong>{partialCount}</strong>
                    <SegmentedMeter label="Full text" valueText={`${Math.round(fullTextRatio * 100)}%`} ratio={fullTextRatio} />
                  </div>
                  <div>
                    <span>Unverified thread endings</span>
                    <strong>{unverifiedCount}</strong>
                    <SegmentedMeter
                      label="Verified"
                      valueText={`${Math.round(verifiedThreadsRatio * 100)}%`}
                      ratio={verifiedThreadsRatio}
                    />
                  </div>
                  <div>
                    <span>Media to preserve</span>
                    <strong>{unarchivedCount}</strong>
                    <SegmentedMeter
                      label="Local assets"
                      valueText={`${archivedAssets}`}
                      ratio={mediaRatio}
                      tone={unarchivedCount === 0 ? 'green' : 'amber'}
                    />
                  </div>
                </div>

                <div className="preservation-panel">
                  <div>
                    <h2>Your library belongs to you.</h2>
                    <p>
                      Import files, preserve accessible media, and keep a portable copy of your reading and notes on
                      this Mac. No X credentials are stored.
                    </p>
                    <p className="muted">
                      Network preservation requires the local worker (<code>npm run worker</code>). Failed jobs keep
                      their reason and can be retried.
                    </p>
                  </div>
                  <div className="vertical-actions">
                    <button type="button" className="primary-button" onClick={() => setImportOpen(true)}>
                      <Icon name="import" size={15} />
                      Import bookmarks
                    </button>
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={async () => {
                        try {
                          const result = await api<{ queued: number }>('/api/jobs', {
                            kind: 'media',
                            allVideos: true
                          });
                          setNotice(`${result.queued} video sources queued for local preservation.`);
                          setRefresh(r => r + 1);
                        } catch (e) {
                          setError((e as Error).message);
                        }
                      }}
                    >
                      <Icon name="video" size={15} />
                      Save all videos locally
                    </button>
                    <button
                      type="button"
                      className="secondary-button"
                      disabled={backupBusy}
                      aria-busy={backupBusy}
                      onClick={async () => {
                        setBackupBusy(true);
                        try {
                          const result = await api<{ path: string }>('/api/backup', { directory: true });
                          setNotice(`Full backup saved to ${result.path}`);
                        } catch (e) {
                          setError((e as Error).message);
                        } finally {
                          setBackupBusy(false);
                        }
                      }}
                    >
                      <Icon name="archive" size={15} />
                      {backupBusy ? 'Saving backup…' : 'Save full backup on this Mac'}
                    </button>
                    <button
                      type="button"
                      className="secondary-button"
                      disabled={jsonBackupBusy}
                      aria-busy={jsonBackupBusy}
                      onClick={() => void downloadJsonBackup()}
                    >
                      <Icon name="import" size={15} />
                      {jsonBackupBusy ? 'Downloading JSON…' : 'Download JSON backup'}
                    </button>
                  </div>
                </div>

                <section className="ops-section">
                  <div className="ops-section-head">
                    <h2 className="section-title">Import history</h2>
                    <span className="muted mono">{runs.length}</span>
                  </div>
                  {runs.length ? (
                    runs.map(r => {
                      const status = String(r.report?.status || 'unknown');
                      const format = String(r.report?.format || 'Unknown format');
                      const discovered = Number(r.report?.discovered ?? 0);
                      const inserted = Number(r.report?.inserted ?? 0);
                      const enriched = Number(r.report?.enriched ?? 0);
                      const missing = Array.isArray(r.report?.missing) ? r.report.missing : [];
                      const issues = Array.isArray(r.report?.issues) ? r.report.issues : [];
                      const badgeClass =
                        status === 'succeeded' ? 'sig-green' : status === 'failed' ? 'sig-red' : 'sig-amber';
                      return (
                        <div className="run-row" key={r.id}>
                          <span className={`badge ${badgeClass}`}>{status}</span>
                          <div>
                            <strong>{r.name}</strong>
                            <p>
                              {format} · {formatDate(r.createdAt)} · {discovered} IDs · {inserted} inserted ·{' '}
                              {enriched} enriched
                              {missing.length ? ` · ${missing.length} missing` : ''}
                              {issues.length ? ` · ${issues.length} issues` : ''}
                            </p>
                            <details>
                              <summary>View report</summary>
                              <pre>{JSON.stringify(r.report, null, 2)}</pre>
                            </details>
                          </div>
                        </div>
                      );
                    })
                  ) : (
                    <div className="run-row">
                      <p className="muted">Your imports will appear here.</p>
                    </div>
                  )}
                </section>

                <section className="ops-section">
                  <div className="ops-section-head">
                    <h2 className="section-title">Preservation jobs</h2>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <div className="job-filter-tabs" role="group" aria-label="Filter jobs by status">
                        {(['all', 'failed', 'running', 'pending', 'succeeded'] as const).map(f => (
                          <button
                            type="button"
                            key={f}
                            className={jobFilter === f ? 'selected' : ''}
                            onClick={() => setJobFilter(f)}
                          >
                            {f}
                          </button>
                        ))}
                      </div>
                      <button type="button" className="text-button" onClick={() => setRefresh(r => r + 1)}>
                        Refresh
                      </button>
                    </div>
                  </div>

                  {cooldownActive ? (
                    <div className="cooldown-banner" role="status">
                      X rate-limit cooldown active until{' '}
                      {new Date(cooldownUntil).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                    </div>
                  ) : null}

                  {totalJobs > jobs.length ? (
                    <div style={{ padding: '7px 16px', borderBottom: '1px solid var(--line)' }}>
                      <span className="muted mono">
                        Showing latest {jobs.length} of {totalJobs} jobs
                      </span>
                    </div>
                  ) : null}

                  {filteredJobs.length ? (
                    <div className="ops-table-wrap">
                      <table className="ops-table">
                        <thead>
                          <tr>
                            <th>Kind</th>
                            <th>Target URL</th>
                            <th className="num">Attempts</th>
                            <th>Status</th>
                            <th>Action</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredJobs.map(j => (
                            <tr key={j.id}>
                              <td>
                                <span className="badge">{j.kind}</span>
                              </td>
                              <td>
                                <div className="job-url">{j.url}</div>
                                {j.error ? <p className="warning-text">{j.error}</p> : null}
                              </td>
                              <td className="num">{j.attempts}</td>
                              <td>
                                <span
                                  className={`badge ${
                                    j.status === 'succeeded'
                                      ? 'sig-green'
                                      : j.status === 'failed'
                                        ? 'sig-red'
                                        : j.status === 'running'
                                          ? 'accent'
                                          : 'sig-amber'
                                  }`}
                                >
                                  {j.status}
                                </span>
                              </td>
                              <td>
                                {j.status === 'failed' ? (
                                  <button
                                    type="button"
                                    className="danger-button"
                                    onClick={() =>
                                      api('/api/jobs', { kind: j.kind, urls: [j.url] })
                                        .then(() => setRefresh(r => r + 1))
                                        .catch(e => setError(e.message))
                                    }
                                  >
                                    Retry
                                  </button>
                                ) : (
                                  <span className="muted">—</span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="run-row">
                      <p className="muted">
                        {jobs.length
                          ? `No ${jobFilter} jobs found.`
                          : 'Use “Save locally” or “Archive article” on any post to create a job.'}
                      </p>
                    </div>
                  )}
                </section>
              </div>
            ) : (
              <div className="stream-container">
                {collection ? (
                  <div className="context-banner">
                    <span>Collection: {collection}</span>
                    <button type="button" className="text-button" onClick={() => navigate('library', '')}>
                      Show all
                    </button>
                  </div>
                ) : null}

                {view === 'hidden' ? (
                  <div className="context-banner">
                    <span>Hidden items are excluded from Your library.</span>
                    <button type="button" className="text-button" onClick={() => navigate('library')}>
                      Back to library
                    </button>
                  </div>
                ) : null}

                {query ? (
                  <div className="context-banner">
                    <span>Search: “{query}”</span>
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => {
                        setQuery('');
                        setPage(1);
                      }}
                    >
                      Clear
                    </button>
                  </div>
                ) : null}

                {selected.length ? (
                  <div className="batch-bar">
                    <span>{selected.length} selected</span>
                    <button type="button" className="secondary-button" onClick={() => organizeItems(selected)}>
                      Organize
                    </button>
                    <button
                      type="button"
                      className="secondary-button"
                      disabled={selected.some(id => savingIds.includes(id))}
                      onClick={() => void batch({ status: 'completed' })}
                    >
                      Mark as read
                    </button>
                    <button
                      type="button"
                      className="secondary-button"
                      disabled={selected.some(id => savingIds.includes(id))}
                      onClick={() => void batch({ status: 'unread' })}
                    >
                      Mark as unread
                    </button>
                    <button type="button" className="text-button" onClick={() => setSelected([])}>
                      Cancel
                    </button>
                  </div>
                ) : null}

                <div className="library-list" aria-busy={loading}>
                  {loading && !data.items.length ? (
                    <div className="loading-state">Loading library…</div>
                  ) : data.items.length ? (
                    data.items.map(item => (
                      <StreamCard
                        key={item.id}
                        item={item}
                        hydrated={hydratedMap[item.id] || null}
                        active={activeItem?.id === item.id}
                        selected={selected.includes(item.id)}
                        saving={savingIds.includes(item.id)}
                        expanded={!!expandedThreads[item.id]}
                        isHiddenView={view === 'hidden'}
                        query={query}
                        onToggleSelect={checked =>
                          setSelected(v => (checked ? [...v, item.id] : v.filter(id => id !== item.id)))
                        }
                        onFocusCard={() => setActiveId(item.id)}
                        onOpenFocus={() => void open(item.id)}
                        onOpenNotes={() => {
                          setActiveId(item.id);
                          requestHydrate([item.id]);
                          setNotesDrawerOpen(prev => (activeItem?.id === item.id ? !prev : true));
                        }}
                        onToggleExpand={() => setExpandedThreads(prev => ({ ...prev, [item.id]: !prev[item.id] }))}
                        onToggleRead={() =>
                          update([item.id], {
                            status: item.status === 'completed' ? 'unread' : 'completed'
                          }).catch(() => {})
                        }
                        onUnhide={() => update([item.id], { hidden: false }).catch(() => {})}
                        onOrganize={() => organizeItems([item.id], item)}
                        onZoom={setZoom}
                        onPreserve={(kind, urls) => void preserveFromStream(item.id, kind, urls)}
                      />
                    ))
                  ) : (
                    <Empty
                      icon={query ? 'search' : 'library'}
                      title={
                        query
                          ? 'No matching posts'
                          : readState === 'read'
                            ? 'No read posts here yet'
                            : readState === 'unread'
                              ? 'No unread posts here'
                              : 'No posts to show'
                      }
                      text={
                        query || readState || author || type || tag || after || before || collection
                          ? 'Try another search or adjust your filters.'
                          : 'Import your bookmarks to read them locally without X.'
                      }
                      action={
                        !query && !readState && !author && !type && !tag && !after && !before && !collection && view === 'library' ? (
                          <button type="button" className="primary-button" onClick={() => setImportOpen(true)}>
                            <Icon name="import" size={14} />
                            Import bookmarks
                          </button>
                        ) : undefined
                      }
                    />
                  )}
                </div>

                {data.total > 24 ? (
                  <div className="pagination">
                    <span>
                      {(page - 1) * 24 + 1}–{Math.min(page * 24, data.total)} of {data.total}
                    </span>
                    <button
                      type="button"
                      className="secondary-button"
                      disabled={page === 1}
                      onClick={() => setPage(v => v - 1)}
                    >
                      Previous
                    </button>
                    <span>Page {page}</span>
                    <button
                      type="button"
                      className="secondary-button"
                      disabled={page * 24 >= data.total}
                      onClick={() => setPage(v => v + 1)}
                    >
                      Next
                    </button>
                  </div>
                ) : null}
              </div>
            )}
          </div>
        )}
      </main>

      {/* ON-DEMAND NOTES DRAWER (HIDDEN BY DEFAULT — ZERO METRICS) */}
      {showNotesDrawer && activeItem ? (
        <aside className="notes-drawer" aria-label="Post notes">
          <div className="notes-drawer-head">
            <div>
              <div className="eyebrow">Notes</div>
              <h2>{activeItem.author?.name || 'Saved post'}</h2>
            </div>
            <button
              type="button"
              className="icon-button"
              aria-label="Close notes"
              onClick={() => setNotesDrawerOpen(false)}
            >
              <Icon name="close" size={15} />
            </button>
          </div>

          {activeHydrated?.annotations.length ? (
            activeHydrated.annotations.map(a => (
              <div className="margin-note" key={a.id}>
                {a.quote ? <blockquote>{a.quote}</blockquote> : null}
                {a.note ? <p>{a.note}</p> : null}
                {a.quote &&
                activeSources.find(p => p.id === a.postId)?.text.slice(a.start ?? 0, a.end ?? 0) !== a.quote ? (
                  <small className="warning-text">
                    The source text changed. This saved passage is preserved without an active text anchor.
                  </small>
                ) : null}
                <small>{formatDate(a.createdAt)}</small>
              </div>
            ))
          ) : (
            <p className="muted">No notes yet.</p>
          )}

          {drawerNoteOpen ? (
            <div className="inline-note-composer">
              <textarea
                rows={4}
                autoFocus
                placeholder="What does this bring to mind?"
                value={drawerNoteText}
                onChange={e => setDrawerNoteText(e.target.value)}
              />
              <div className="inline-actions">
                <button
                  type="button"
                  className="text-button"
                  onClick={() => {
                    setDrawerNoteOpen(false);
                    setDrawerNoteText('');
                  }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="primary-button"
                  disabled={!drawerNoteText.trim() || drawerSaving}
                  onClick={() => void saveDrawerNote()}
                >
                  Save note
                </button>
              </div>
            </div>
          ) : (
            <button type="button" className="secondary-button" onClick={() => setDrawerNoteOpen(true)}>
              <Icon name="plus" size={14} />
              Add a note
            </button>
          )}

          <div className="preservation-tools">
            {activeUnarchivedUrls.length ? (
              <button
                type="button"
                className="secondary-button"
                onClick={() => void preserveFromStream(activeItem.id, 'media', activeUnarchivedUrls.slice(0, 100))}
              >
                Preserve accessible media
              </button>
            ) : null}
            <button type="button" className="text-button" onClick={() => drawerFileRef.current?.click()}>
              Attach local image or video
            </button>
            <input
              className="sr-only"
              ref={drawerFileRef}
              type="file"
              accept="image/png,image/jpeg,image/gif,image/webp,video/mp4,video/webm,application/pdf"
              aria-label="Attach local media to active piece"
              onChange={attachLocalAssetToActive}
            />
            <button type="button" className="text-button" onClick={() => requestHydrate([activeItem.id], true)}>
              Refresh capture status
            </button>
          </div>
        </aside>
      ) : null}

      <datalist id="collections">
        {collections.map(c => (
          <option key={c.collection} value={c.collection} />
        ))}
      </datalist>

      {notice ? (
        <div className="toast" role="status">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice('')} aria-label="Dismiss notification">
            <Icon name="close" size={14} />
          </button>
        </div>
      ) : null}

      {importOpen ? (
        <ImportDialog
          onClose={() => setImportOpen(false)}
          onBusyChange={setImportBusy}
          onImported={() => {
            streamCacheRef.current.clear();
            setHydratedMap({});
            setRefresh(r => r + 1);
            navigate('library');
          }}
        />
      ) : null}

      {organize ? (
        <div className="modal-scrim" onClick={() => setOrganize(false)}>
          <section
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="organize-title"
            onClick={e => e.stopPropagation()}
          >
            <button
              type="button"
              className="modal-close icon-button"
              aria-label="Close organizer"
              onClick={() => setOrganize(false)}
            >
              <Icon name="close" size={16} />
            </button>
            <h2 id="organize-title">Organize</h2>
            <p>
              {selected.length
                ? `${selected.length} selected piece${selected.length > 1 ? 's' : ''}`
                : 'Select a library item first to assign a collection.'}
            </p>
            <label>
              Collection
              <input
                placeholder="e.g. Systems & architecture"
                value={group}
                onChange={e => setGroup(e.target.value)}
                list="collections"
              />
            </label>
            <label>
              Tags <small>Separate with commas</small>
              <input
                placeholder="agents, design, systems"
                value={tags}
                onChange={e => setTags(e.target.value)}
              />
            </label>
            <div className="modal-actions">
              <button
                type="button"
                className="danger-button"
                disabled={!selected.length}
                onClick={() =>
                  batch({ hidden: view !== 'hidden' }).then(ok => {
                    if (ok) setOrganize(false);
                  })
                }
              >
                {view === 'hidden' ? 'Unhide selected' : 'Hide selected'}
              </button>
              <button
                type="button"
                className="primary-button"
                disabled={!selected.length}
                onClick={() =>
                  batch({
                    collection: group,
                    tags: tags
                      .split(',')
                      .map(t => t.trim())
                      .filter(Boolean)
                  }).then(ok => {
                    if (ok) setOrganize(false);
                  })
                }
              >
                Save organization
              </button>
            </div>
          </section>
        </div>
      ) : null}

      {zoom ? <ImageLightbox asset={zoom} onClose={() => setZoom(null)} /> : null}
    </div>
  );
}

function StreamCard({
  item,
  hydrated,
  active,
  selected,
  saving,
  expanded,
  isHiddenView,
  query,
  onToggleSelect,
  onFocusCard,
  onOpenFocus,
  onOpenNotes,
  onToggleExpand,
  onToggleRead,
  onUnhide,
  onOrganize,
  onZoom,
  onPreserve
}: {
  item: LibraryItem;
  hydrated: ReaderData | null;
  active: boolean;
  selected: boolean;
  saving: boolean;
  expanded: boolean;
  isHiddenView: boolean;
  query: string;
  onToggleSelect: (checked: boolean) => void;
  onFocusCard: () => void;
  onOpenFocus: () => void;
  onOpenNotes: () => void;
  onToggleExpand: () => void;
  onToggleRead: () => void;
  onUnhide: () => void;
  onOrganize: () => void;
  onZoom: (asset: ZoomAsset) => void;
  onPreserve: (kind: 'media' | 'article', urls: string[]) => void;
}) {
  const cardRef = useRef<HTMLDivElement>(null);
  const isRead = item.status === 'completed';

  const readingGroups = hydrated
    ? [
        { posts: hydrated.posts, branches: hydrated.branches, warnings: [] as string[] },
        ...(hydrated.fragments || [])
      ]
    : [{ posts: [item as ReaderPost], branches: [] as string[], warnings: [] as string[] }];

  const allSections = readingGroups.flatMap((g, groupIndex) =>
    g.posts.map((post, index) => ({
      post,
      index,
      total: g.posts.length,
      fragmentStart: groupIndex > 0 && index === 0,
      fragment: groupIndex > 0,
      warnings: g.warnings,
      branches: g.branches
    }))
  );

  const visibleSections = expanded ? allSections : allSections.slice(0, INITIAL_INLINE_THREAD_POSTS);
  const remainingPosts = Math.max(0, allSections.length - visibleSections.length);
  const quoted = hydrated?.quoted || [];
  const annotations = hydrated?.annotations || [];
  const articles = hydrated?.articles || [];
  const hasPills =
    item.threadCount > 1 ||
    item.capture !== 'full' ||
    !!item.collection ||
    item.tags.length > 0;

  function handleSurfaceClick(event: MouseEvent<HTMLElement>) {
    followCapturedPostInContainer(event, cardRef.current);
    const target = event.target as HTMLElement | null;
    if (target?.closest('a,button,summary,details,input,textarea,select,video,audio,[role="button"]')) return;
    if (window.getSelection()?.isCollapsed === false) return;
    onFocusCard();
  }

  return (
    <div
      ref={cardRef}
      className={`library-row stream-card ${isRead ? 'is-read' : 'is-unread'} ${active ? 'is-active' : ''} ${item.capture === 'missing' ? 'missing-row' : ''}`}
      data-id={item.id}
      onClick={handleSurfaceClick}
    >
      {/* AUTHOR HEADER */}
      <div className="piece-card-top">
        <input
          className="row-select"
          type="checkbox"
          aria-label={`Select ${titleOf(item)}`}
          checked={selected}
          onChange={e => onToggleSelect(e.target.checked)}
        />
        <div className="piece-meta">
          <Avatar post={item} />
          <div className="piece-author-col">
            <span className="author-name">{item.author?.name || 'Unknown author'}</span>
            <span className="handle-line">
              <span className="handle-link">
                {item.author ? '@' + item.author.handle : 'ID ' + item.id}
              </span>
            </span>
          </div>
        </div>
        <div className="piece-top-right">
          <span className="piece-date">{formatDate(item.publishedAt)}</span>
          <div className="piece-reading-state">
            <span className="read-state-marker" aria-hidden="true">
              {isRead ? <Icon name="check" size={11} /> : <span className="unread-dot" />}
            </span>
            {isRead ? 'Read' : 'Unread'}
          </div>
        </div>
      </div>

      {/* SUBTLE CONTEXT PILLS (ONLY WHEN NON-EMPTY) */}
      {hasPills ? (
        <div className="piece-pills-row">
          {item.threadCount > 1 ? <span className="tag-label">Thread · {item.threadCount}</span> : null}
          {item.collection ? <span className="tag-label is-collection">{item.collection}</span> : null}
          {item.tags.slice(0, 3).map(t => (
            <span key={t} className="tag-label">
              #{t}
            </span>
          ))}
          {item.capture !== 'full' ? (
            <span className={`badge ${item.capture === 'missing' ? 'sig-red' : 'warning'}`}>
              {item.capture === 'missing' ? 'Text missing' : 'Partial capture'}
            </span>
          ) : null}
        </div>
      ) : null}

      {/* FIRST-HAND FULL POST CONTENT */}
      <article className="piece-body">
        {item.title ? <h2>{item.title}</h2> : null}

        {item.capture === 'missing' ? (
          <div className="missing-content" style={{ marginBottom: 0 }}>
            <h2>Content not yet captured</h2>
            <p>The bookmark ID is preserved. Import another source to recover its text.</p>
            <code>{item.id}</code>
          </div>
        ) : (
          visibleSections.map(({ post, index, total, fragmentStart, fragment, warnings, branches }, sectionIdx) => {
            const mediaList = hydrated ? displayPostMedia(post, quoted) : post.media;
            const hasQuoteContext = !!(post.quoteId || post.embeddedIds?.length);
            const isGrid =
              !!hydrated &&
              mediaList.length >= 2 &&
              mediaList.every(m => m.type === 'image' && m.hash);

            return (
              <div key={post.id} className={sectionIdx > 0 ? 'stream-thread-continuation' : ''}>
                {fragmentStart ? (
                  <div className="capture-notice" style={{ marginBottom: 10 }}>
                    <div>
                      <strong>Additional saved fragment</strong>
                      <p>Its connection to the preceding sequence cannot be verified.</p>
                      {warnings.length ? (
                        <ul>
                          {warnings
                            .filter(w => !w.includes('end of this author thread'))
                            .map(w => (
                              <li key={w}>{w}</li>
                            ))}
                        </ul>
                      ) : null}
                    </div>
                  </div>
                ) : null}

                {sectionIdx > 0 && (total > 1 || fragment) ? (
                  <div className="post-boundary" style={{ marginTop: 0, paddingTop: 0, borderTop: 0 }}>
                    <span>
                      {index + 1} / {total}
                    </span>
                    {post.inferredReplyTo && !post.replyTo ? (
                      <span className="badge sig-amber">Inferred sequence</span>
                    ) : null}
                  </div>
                ) : null}

                {branches.includes(post.replyTo || '') ? (
                  <p className="branch-label">Self-reply branch</p>
                ) : null}

                <div className="post-text" dir="auto" data-post-text={post.id}>
                  {annotated(
                    post.text,
                    annotations.filter(a => a.postId === post.id),
                    post.linkEntities
                  )}
                </div>

                {post.capture === 'partial' ? (
                  <p className="warning-text">This text was only partially captured.</p>
                ) : null}

                {mediaList.length ? (
                  <div className={`reader-media ${isGrid ? 'is-image-grid' : ''}`}>
                    {mediaList.map((asset, i) => (
                      <Media
                        asset={asset}
                        mode="stream"
                        hydrated={!!hydrated}
                        ownerPostId={post.id}
                        hasQuoteContext={hasQuoteContext}
                        slotKey={`stream-${item.id}-${post.id}-${asset.mediaId || asset.hash || i}`}
                        key={asset.mediaId || asset.hash || asset.url || i}
                        zoom={onZoom}
                        preserve={() =>
                          (asset.url || asset.sourceUrl) &&
                          onPreserve('media', [
                            /HTTP (403|404|410)/.test(asset.error || '') && asset.sourceUrl
                              ? asset.sourceUrl
                              : asset.url || asset.sourceUrl!
                          ])
                        }
                      />
                    ))}
                  </div>
                ) : null}

                {post.quoteId && hydrated ? (
                  <details className="quote-card" open>
                    <summary>
                      <Icon name="thread" size={13} />
                      Quoted post{quoteHasVideo(post.quoteId, quoted) ? ' · Video' : ''}
                    </summary>
                    {quoted.find(p => p.id === post.quoteId) ? (
                      <Quote
                        post={quoted.find(p => p.id === post.quoteId)!}
                        annotations={annotations}
                        quotes={quoted}
                        articles={articles}
                        preserveArticle={url => onPreserve('article', [url])}
                        ancestry={[post.id]}
                        zoom={onZoom}
                        preserve={urls => onPreserve('media', urls)}
                        mode="stream"
                      />
                    ) : (
                      <p className="muted" style={{ marginTop: 6 }}>
                        The quoted post {post.quoteId} has not been captured.
                      </p>
                    )}
                  </details>
                ) : null}

                {post.quoteSnapshot && !quoted.some(q => q.id === post.quoteId && q.capture === 'full') ? (
                  <details className="quote-card" open>
                    <summary>
                      <Icon name="thread" size={13} />
                      Quoted excerpt
                    </summary>
                    <div className="quote-inner">
                      <strong>{post.quoteSnapshot.authorLabel}</strong>
                      <p className="quote-text" dir="auto">
                        {post.quoteSnapshot.text}
                      </p>
                      <small className="warning-text">
                        Captured from the bookmark card. The full quoted content has not been verified.
                      </small>
                    </div>
                  </details>
                ) : null}

                {hydrated ? (
                  <>
                    <Embedded
                      label="Reply context"
                      description="The post this author replied to."
                      ids={post.replyContextId ? [post.replyContextId] : undefined}
                      quotes={quoted}
                      ancestry={[post.id]}
                      annotations={annotations}
                      articles={articles}
                      preserveArticle={url => onPreserve('article', [url])}
                      zoom={onZoom}
                      preserve={urls => onPreserve('media', urls)}
                      mode="stream"
                      defaultOpen={true}
                    />
                    <Embedded
                      ids={post.embeddedIds}
                      quotes={quoted}
                      ancestry={[post.id]}
                      annotations={annotations}
                      articles={articles}
                      preserveArticle={url => onPreserve('article', [url])}
                      zoom={onZoom}
                      preserve={urls => onPreserve('media', urls)}
                      mode="stream"
                      defaultOpen={true}
                    />
                    <Embedded
                      label="Linked post"
                      ids={post.linkedPostIds}
                      quotes={quoted}
                      ancestry={[post.id]}
                      annotations={annotations}
                      articles={articles}
                      preserveArticle={url => onPreserve('article', [url])}
                      zoom={onZoom}
                      preserve={urls => onPreserve('media', urls)}
                      mode="stream"
                      defaultOpen={true}
                    />
                  </>
                ) : null}

                {post.links.map(url => (
                  <Resource
                    key={url}
                    url={url}
                    depth={0}
                    snapshot={articles.find(a => a.url === url)}
                    preserve={() => onPreserve('article', [url])}
                  />
                ))}
              </div>
            );
          })
        )}

        {remainingPosts > 0 || (expanded && allSections.length > INITIAL_INLINE_THREAD_POSTS) ? (
          <div className="stream-expand-bar">
            <span className="muted mono" style={{ fontSize: 11 }}>
              {remainingPosts > 0
                ? `${remainingPosts} more post${remainingPosts > 1 ? 's' : ''} in thread`
                : `All ${allSections.length} posts shown`}
            </span>
            <button type="button" className="text-button" onClick={onToggleExpand}>
              {remainingPosts > 0 ? `+ Expand remaining ${remainingPosts} posts` : 'Collapse'}
            </button>
          </div>
        ) : null}

        {query &&
        item.snippet &&
        (() => {
          const terms = searchTerms(query);
          const inOpening = terms.length > 0 && passageMatch(item.text.slice(0, 420), terms)?.allTerms;
          return !inOpening;
        })() ? (
          <div className="search-snippet-bar">
            <span className="search-snippet-text">{item.snippet}</span>
            <button type="button" className="secondary-button" onClick={onOpenFocus}>
              Jump to match
            </button>
          </div>
        ) : null}
      </article>

      {/* QUIET ACTION BAR */}
      <div className="piece-bottom">
        <div className="row-actions">
          <button
            type="button"
            className={`read-action ${isRead ? 'is-read-btn' : ''}`}
            disabled={saving}
            aria-busy={saving}
            onClick={onToggleRead}
          >
            {saving ? 'Saving…' : isRead ? 'Mark as unread' : 'Mark as read'}
          </button>

          <button
            type="button"
            className="row-action-chip open-focus-btn"
            aria-label={`Open ${titleOf(item)} in focus reader`}
            onClick={onOpenFocus}
          >
            Focus
          </button>

          <button
            type="button"
            className={`row-action-chip ${annotations.length ? 'has-notes' : ''}`}
            onClick={onOpenNotes}
          >
            {annotations.length ? `Notes (${annotations.length})` : 'Notes'}
          </button>

          {isHiddenView ? (
            <button type="button" className="row-action-chip" onClick={onUnhide}>
              Unhide
            </button>
          ) : null}

          <button
            type="button"
            className="icon-button"
            aria-label="Organize item"
            title="Organize"
            onClick={onOrganize}
          >
            <Icon name="more" size={15} />
          </button>

          {item.url ? (
            <a
              className="icon-button"
              href={item.url}
              target="_blank"
              rel="noreferrer"
              aria-label="Open original on X"
              title="Open original on X"
            >
              <Icon name="link" size={13} />
            </a>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function Empty({
  icon,
  title,
  text,
  action
}: {
  icon: string;
  title: string;
  text: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="empty-state">
      <div className="empty-icon">
        <Icon name={icon} size={24} />
      </div>
      <h2>{title}</h2>
      <p>{text}</p>
      {action}
    </div>
  );
}
