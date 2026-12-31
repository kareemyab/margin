'use client';
import { useState, useEffect, useLayoutEffect, useRef, type MouseEvent } from 'react';
import {
  api,
  formatDate,
  titleOf,
  displayPostMedia,
  quoteHasVideo,
  annotated,
  scrollToPassage,
  followCapturedPostInContainer,
  Media,
  Resource,
  Embedded,
  Quote,
  type ReaderData,
  type ZoomAsset
} from './post-content';
import { NodeTrack, type TrackNode } from './war-room-ui';
import Icon from './icons';

export function Reader({
  query,
  data,
  saving,
  onBack,
  update,
  reload,
  focus,
  toggleFocus,
  onOrganize,
  onZoom,
  readingSize,
  onReadingSizeChange,
  registerDismiss
}: {
  query: string;
  data: ReaderData;
  saving: boolean;
  onBack: () => void;
  update: (patch: Record<string, unknown>) => Promise<unknown>;
  reload: () => Promise<void>;
  focus: boolean;
  toggleFocus: () => void;
  onOrganize: () => void;
  onZoom: (asset: ZoomAsset) => void;
  readingSize: number;
  onReadingSizeChange: (n: number) => void;
  registerDismiss: (fn: (() => boolean) | null) => void;
}) {
  const [preserveWatch, setPreserveWatch] = useState(false);
  const [pendingArticles, setPendingArticles] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [selection, setSelection] = useState<{ postId: string; quote: string; start?: number; end?: number } | null>(null);
  const [inlineNoteOpen, setInlineNoteOpen] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [notesOpen, setNotesOpen] = useState(true);
  const [preferencesReady, setPreferencesReady] = useState(false);
  const [activeNodeId, setActiveNodeId] = useState<string>(data.item.id);

  const scroll = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<(() => Promise<unknown>) | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const inlineNoteRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    setActiveNodeId(data.item.id);
    setInlineNoteOpen(false);
    setSelection(null);
  }, [data.item.id]);

  useEffect(() => {
    registerDismiss(() => {
      if (selection) {
        setSelection(null);
        return true;
      }
      if (inlineNoteOpen) {
        setInlineNoteOpen(false);
        return true;
      }
      return false;
    });
    return () => registerDismiss(null);
  }, [selection, inlineNoteOpen, registerDismiss]);

  useEffect(() => {
    if (!preserveWatch) return;
    const refresh = setInterval(() => void reload().catch(e => setError(e.message)), 3000);
    const stop = setTimeout(() => setPreserveWatch(false), 300000);
    return () => {
      clearInterval(refresh);
      clearTimeout(stop);
    };
  }, [preserveWatch, data.item.id, reload]);

  useEffect(() => {
    if (
      preserveWatch &&
      pendingArticles.every(url => data.articles.some(a => a.url === url)) &&
      ![...data.posts, ...(data.fragments || []).flatMap(f => f.posts), ...data.quoted].some(p =>
        p.media.some(m => !m.hash && !m.error && !m.acquisitionError)
      )
    ) {
      setPreserveWatch(false);
    }
  }, [data.posts, data.fragments, data.quoted, data.articles, pendingArticles, preserveWatch]);

  useLayoutEffect(() => {
    setNotesOpen(window.matchMedia('(min-width:801px)').matches && !focus);
    setPreferencesReady(true);
  }, []);

  useEffect(() => {
    if (focus) setNotesOpen(false);
  }, [focus]);

  useLayoutEffect(() => {
    if (!preferencesReady) return;
    const el = scroll.current;
    if (el) {
      el.scrollTo({ top: data.item.position, behavior: 'instant' });
      scrollToPassage(el, query);
    }
    return () => {
      flushProgress();
    };
  }, [data.item.id, query, preferencesReady]);

  useEffect(() => {
    window.addEventListener('pagehide', flushProgress);
    return () => {
      window.removeEventListener('pagehide', flushProgress);
      flushProgress();
    };
  }, [data.item.id]);

  const readingGroups = [
    { posts: data.posts, branches: data.branches, warnings: [] as string[] },
    ...(data.fragments || [])
  ];
  const visiblePosts = readingGroups.flatMap(g => g.posts);
  const sections = readingGroups.flatMap((g, groupIndex) =>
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
  const visibleSources = [...visiblePosts, ...data.quoted];
  const replyResources = [
    ...new Map(
      visiblePosts
        .filter(p => p.id !== data.item.id && p.replyTo && p.author?.id === data.item.author?.id)
        .flatMap(p => p.links.map(url => [url, { postId: p.id, url }] as const))
    ).values()
  ];
  const replyResourcePostIds = new Set(replyResources.map(r => r.postId));

  const trackNodes: TrackNode[] = sections.map((s, globalIndex) => ({
    id: s.post.id,
    index: globalIndex,
    bookmarked: s.post.id === data.item.id,
    inferred: !!s.post.inferredReplyTo && !s.post.replyTo,
    fragmentStart: s.fragmentStart,
    fragment: s.fragment,
    hasReplyResource: replyResourcePostIds.has(s.post.id)
  }));

  function jumpToPost(postId: string) {
    setActiveNodeId(postId);
    const el = document.getElementById(`post-${postId}`);
    if (!el) return;
    el.scrollIntoView({
      block: 'start',
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'
    });
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.matches('input,textarea,select,[contenteditable]')) return;
      if (e.key === 'n') {
        e.preventDefault();
        setNotesOpen(v => !v);
      } else if ((e.key === '[' || e.key === ']') && trackNodes.length > 1) {
        e.preventDefault();
        const curIdx = Math.max(0, trackNodes.findIndex(n => n.id === activeNodeId));
        const nextIdx =
          e.key === ']'
            ? Math.min(trackNodes.length - 1, curIdx + 1)
            : Math.max(0, curIdx - 1);
        jumpToPost(trackNodes[nextIdx].id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeNodeId, trackNodes]);

  function flushProgress() {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const save = pending.current;
    pending.current = null;
    if (save) void save().catch(e => setError(e.message));
  }

  function onScroll() {
    const el = scroll.current;
    if (!el) return;
    if (timer.current) clearTimeout(timer.current);
    const position = el.scrollTop;
    const progress = Math.min(1, Math.max(0, position / Math.max(1, el.scrollHeight - el.clientHeight)));
    pending.current = () => update({ position, progress });
    timer.current = setTimeout(flushProgress, 600);
  }

  function openNoteComposer() {
    const targetPost = { postId: data.posts[0]?.id || data.item.id, quote: '' };
    setNote('');
    if (notesOpen && !focus) {
      setSelection(null);
      setInlineNoteOpen(true);
      setTimeout(() => inlineNoteRef.current?.focus(), 0);
    } else {
      setInlineNoteOpen(false);
      setSelection(targetPost);
    }
  }

  async function saveNote(explicitPayload?: { postId: string; quote: string; start?: number; end?: number }) {
    const payload = explicitPayload || selection;
    if (!payload) return;
    try {
      await api('/api/library', { action: 'annotate', annotation: { ...payload, note } });
      setSelection(null);
      setInlineNoteOpen(false);
      setNote('');
      await reload();
      setMessage('Note saved');
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function preserve(kind: 'media' | 'article', urls: string[]) {
    try {
      await api('/api/jobs', { kind, urls });
      if (kind === 'article') {
        setPendingArticles(prior => (preserveWatch ? [...new Set([...prior, ...urls])] : urls));
      } else if (!preserveWatch) {
        setPendingArticles([]);
      }
      await reload();
      setPreserveWatch(true);
      setMessage('Preservation queued. The local worker will save accessible content.');
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function attach(event: React.ChangeEvent<HTMLInputElement>) {
    const f = event.target.files?.[0];
    if (!f) return;
    try {
      const response = await fetch(`/api/assets?postId=${encodeURIComponent(data.item.id)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: f
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      await reload();
      setMessage('Media saved locally');
    } catch (e) {
      setError((e as Error).message);
    }
    event.target.value = '';
  }

  function showReplyResources() {
    const first = replyResources[0];
    if (!first) return;
    const post = document.getElementById(`post-${first.postId}`);
    const target = Array.from(post?.children || []).find(
      child => child instanceof HTMLElement && child.dataset.resourceUrl === first.url
    ) as HTMLElement | undefined;
    if (!target) return;
    const article = target.querySelector('details');
    if (article) article.open = true;
    target.tabIndex = -1;
    target.focus({ preventScroll: true });
    target.scrollIntoView({
      block: 'start',
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'
    });
  }

  const mediaUrls = visibleSources.flatMap(p =>
    p.media.filter(m => !m.hash && (m.url || m.sourceUrl)).map(m => m.url || m.sourceUrl!)
  );

  function followCapturedPost(event: MouseEvent<HTMLElement>) {
    followCapturedPostInContainer(event, scroll.current);
  }

  const isRead = data.item.status === 'completed';
  const readAction = (
    <button
      type="button"
      className={`read-action ${isRead ? 'is-read-btn' : ''}`}
      disabled={saving}
      aria-busy={saving}
      onClick={() =>
        update({ status: isRead ? 'unread' : 'completed' })
          .then(() => setMessage(isRead ? 'Marked as unread' : 'Marked as read'))
          .catch(e => setError(e.message))
      }
    >
      {saving ? 'Saving…' : isRead ? 'Mark as unread' : 'Mark as read'}
    </button>
  );

  return (
    <section className={`reader-shell ${notesOpen ? 'with-notes' : ''}`} onClick={followCapturedPost}>
      <div className="reader-toolbar">
        <button
          type="button"
          className="text-button"
          onClick={() => {
            onScroll();
            flushProgress();
            onBack();
          }}
        >
          <Icon name="back" size={14} />
          Library
        </button>

        <div className="reader-toolbar-actions">
          {readAction}
          <button
            type="button"
            className="icon-button"
            aria-label="Decrease text size"
            disabled={readingSize <= 14}
            onClick={() => onReadingSizeChange(Math.max(14, readingSize - 1))}
          >
            A<span className="tiny">−</span>
          </button>
          <button
            type="button"
            className="icon-button"
            aria-label="Increase text size"
            disabled={readingSize >= 28}
            onClick={() => onReadingSizeChange(Math.min(28, readingSize + 1))}
          >
            A<span className="tiny">+</span>
          </button>
          <span className="toolbar-divider" />
          <button
            type="button"
            className={`icon-button ${notesOpen ? 'saved' : ''}`}
            aria-label="Toggle notes"
            aria-expanded={notesOpen}
            title="Toggle notes (N)"
            onClick={() => setNotesOpen(v => !v)}
          >
            <Icon name="highlights" size={16} />
          </button>
          <button
            type="button"
            className={`icon-button ${focus ? 'saved' : ''}`}
            aria-label={focus ? 'Exit focus mode' : 'Enter focus mode'}
            title={focus ? 'Exit focus mode (F / Esc)' : 'Enter focus mode (F)'}
            onClick={toggleFocus}
          >
            <Icon name="focus" size={16} />
          </button>
          <button
            type="button"
            className="icon-button"
            aria-label="Organize piece"
            title="Organize piece"
            onClick={onOrganize}
          >
            <Icon name="folder" size={16} />
          </button>
        </div>
      </div>

      <div className="reader-scroll" ref={scroll} onScroll={onScroll}>
        <article
          className="reading-column"
          style={{ '--reading-size': `${readingSize}px` } as React.CSSProperties}
        >
          <NodeTrack nodes={trackNodes} activeId={activeNodeId} onSelect={jumpToPost} />

          <h1 className="reader-title">{titleOf(data.item)}</h1>

          {/* ACME-inspired quiet metadata rows */}
          <div className="reader-meta-list">
            <div className="reader-meta-row">
              <span className="reader-meta-key">Author</span>
              <span className="reader-meta-val">
                <strong>{data.item.author?.name || 'Unknown author'}</strong>
                <span className="muted">
                  {data.item.author ? '@' + data.item.author.handle : 'Post ' + data.item.id}
                </span>
                {data.item.url ? (
                  <a className="source-link" href={data.item.url} target="_blank" rel="noreferrer">
                    Original ↗
                  </a>
                ) : null}
              </span>
            </div>
            <div className="reader-meta-row">
              <span className="reader-meta-key">Date</span>
              <span className="reader-meta-val">{formatDate(data.item.publishedAt)}</span>
            </div>
            <div className="reader-meta-row">
              <span className="reader-meta-key">Status</span>
              <span className="reader-meta-val">
                <span className={`badge ${isRead ? '' : 'accent'}`}>{isRead ? 'Read' : 'Unread'}</span>
                {data.complete ? <span className="badge sig-green">Verified thread</span> : null}
              </span>
            </div>
            {data.item.collection || data.item.tags.length ? (
              <div className="reader-meta-row">
                <span className="reader-meta-key">Tags</span>
                <span className="reader-meta-val">
                  {data.item.collection ? <span className="tag-label is-collection">{data.item.collection}</span> : null}
                  {data.item.tags.map(t => (
                    <span key={t} className="tag-label">
                      #{t}
                    </span>
                  ))}
                  <button type="button" className="text-button" style={{ fontSize: 11, padding: '2px 5px' }} onClick={onOrganize}>
                    + Edit
                  </button>
                </span>
              </div>
            ) : null}
          </div>

          {data.complete || data.warnings.length || data.posts.length > 1 ? (
            <div className={`capture-notice ${data.complete ? 'complete' : ''}`}>
              <Icon name={data.complete ? 'check' : 'thread'} size={15} />
              <div>
                {data.complete
                  ? 'The source verifies this captured thread.'
                  : data.posts.length > 1
                    ? `${data.posts.length} posts in this sequence. ${data.posts.some(p => p.inferredReplyTo && !p.replyTo) ? 'Order inferred from the export.' : 'Connected by verified self-replies.'} Context may be incomplete.`
                    : 'Available text preserved. Thread context has not been verified.'}
                {data.warnings.length ? (
                  <details>
                    <summary>Capture details</summary>
                    <ul>
                      {data.warnings.map(w => (
                        <li key={w}>{w}</li>
                      ))}
                    </ul>
                  </details>
                ) : null}
              </div>
            </div>
          ) : null}

          {replyResources.length ? (
            <div className="thread-resources">
              <Icon name="link" size={16} />
              <div>
                <strong>Resources in the author’s replies</strong>
                <p>
                  Captured author replies include {replyResources.length === 1 ? 'a resource' : `${replyResources.length} resources`}.{' '}
                  {replyResources.some(r => data.articles.some(a => a.url === r.url))
                    ? 'Archived reading is available.'
                    : 'Links are preserved; full resources may still need archiving.'}
                </p>
                <button type="button" className="text-button" onClick={showReplyResources}>
                  View resources in author replies ({replyResources.length})
                </button>
              </div>
            </div>
          ) : null}

          {data.item.capture === 'missing' ? (
            <div className="missing-content">
              <h2>The bookmark is here. Its content is not.</h2>
              <p>
                This record preserves the post ID, so a later import can fill the gap. Open the original if it remains
                accessible, then import a richer export.
              </p>
              <code>{data.item.id}</code>
            </div>
          ) : null}

          {sections.map(({ post, index, total, fragmentStart, fragment, warnings, branches }) => {
            const mediaList = displayPostMedia(post, data.quoted);
            const isGrid = mediaList.length >= 2 && mediaList.every(m => m.type === 'image' && m.hash);
            return (
              <section className="thread-post" id={`post-${post.id}`} key={post.id}>
                {fragmentStart ? (
                  <div className="capture-notice">
                    <div>
                      <strong>Additional saved fragment</strong>
                      <p>
                        Its connection to the preceding sequence cannot be verified. No missing relationship has been
                        filled in.
                      </p>
                      <ul>
                        {warnings
                          .filter(w => !w.includes('end of this author thread'))
                          .map(w => (
                            <li key={w}>{w}</li>
                          ))}
                      </ul>
                    </div>
                  </div>
                ) : null}

                {total > 1 || fragment ? (
                  <div className="post-boundary">
                    <span>
                      {index + 1} / {total}
                      {post.id === data.item.id ? ' · Bookmarked' : ''}
                    </span>
                    {post.replyTo ? (
                      <span>Reply to {post.replyTo}</span>
                    ) : post.inferredReplyTo ? (
                      <span className="badge sig-amber">Inferred sequence</span>
                    ) : null}
                  </div>
                ) : null}

                {branches.includes(post.replyTo || '') ? <p className="branch-label">Self-reply branch</p> : null}

                <div className="post-text" dir="auto" data-post-text={post.id}>
                  {annotated(
                    post.text,
                    data.annotations.filter(a => a.postId === post.id),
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
                        mode="focus"
                        key={asset.mediaId || asset.hash || asset.url || i}
                        zoom={onZoom}
                        preserve={() =>
                          (asset.url || asset.sourceUrl) &&
                          void preserve('media', [
                            /HTTP (403|404|410)/.test(asset.error || '') && asset.sourceUrl
                              ? asset.sourceUrl
                              : asset.url || asset.sourceUrl!
                          ])
                        }
                      />
                    ))}
                  </div>
                ) : null}

                {post.quoteId ? (
                  <details className="quote-card" open>
                    <summary>
                      <Icon name="thread" size={13} />
                      Quoted post{quoteHasVideo(post.quoteId, data.quoted) ? ' · Video' : ''}
                    </summary>
                    {data.quoted.find(p => p.id === post.quoteId) ? (
                      <Quote
                        post={data.quoted.find(p => p.id === post.quoteId)!}
                        annotations={data.annotations}
                        quotes={data.quoted}
                        articles={data.articles}
                        preserveArticle={url => void preserve('article', [url])}
                        ancestry={[post.id]}
                        zoom={onZoom}
                        preserve={urls => void preserve('media', urls)}
                        mode="focus"
                      />
                    ) : (
                      <p className="muted" style={{ marginTop: 6 }}>
                        The quoted post {post.quoteId} has not been captured.
                      </p>
                    )}
                  </details>
                ) : null}

                {post.quoteSnapshot && !data.quoted.some(q => q.id === post.quoteId && q.capture === 'full') ? (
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

                <Embedded
                  label="Reply context"
                  description="The post this author replied to."
                  ids={post.replyContextId ? [post.replyContextId] : undefined}
                  quotes={data.quoted}
                  ancestry={[post.id]}
                  annotations={data.annotations}
                  articles={data.articles}
                  preserveArticle={url => void preserve('article', [url])}
                  zoom={onZoom}
                  preserve={urls => void preserve('media', urls)}
                  mode="focus"
                  defaultOpen={true}
                />

                <Embedded
                  ids={post.embeddedIds}
                  quotes={data.quoted}
                  ancestry={[post.id]}
                  annotations={data.annotations}
                  articles={data.articles}
                  preserveArticle={url => void preserve('article', [url])}
                  zoom={onZoom}
                  preserve={urls => void preserve('media', urls)}
                  mode="focus"
                  defaultOpen={true}
                />

                <Embedded
                  label="Linked post"
                  ids={post.linkedPostIds}
                  quotes={data.quoted}
                  ancestry={[post.id]}
                  annotations={data.annotations}
                  articles={data.articles}
                  preserveArticle={url => void preserve('article', [url])}
                  zoom={onZoom}
                  preserve={urls => void preserve('media', urls)}
                  mode="focus"
                  defaultOpen={true}
                />

                {post.links.map(url => (
                  <Resource
                    key={url}
                    url={url}
                    depth={0}
                    snapshot={data.articles.find(a => a.url === url)}
                    preserve={() => void preserve('article', [url])}
                  />
                ))}
              </section>
            );
          })}

          <div className="reader-end">
            <span className="end-mark">m.</span>
            <p>Make the idea your own.</p>
            <div className="end-actions">
              <button type="button" className="secondary-button" onClick={openNoteComposer}>
                Leave a note
              </button>
              {readAction}
            </div>
          </div>
        </article>
      </div>

      {notesOpen ? (
        <aside className="reader-notes">
          <div>
            <div className="eyebrow">Notes</div>
            <h2>Reading notes</h2>
          </div>
          <div className="note-instruction">Use Add a note to save a thought.</div>

          {data.annotations.map(a => (
            <div className="margin-note" key={a.id}>
              {a.quote ? <blockquote>{a.quote}</blockquote> : null}
              {a.note ? <p>{a.note}</p> : null}
              {a.quote && visibleSources.find(p => p.id === a.postId)?.text.slice(a.start ?? 0, a.end ?? 0) !== a.quote ? (
                <small className="warning-text">
                  The source text changed. This saved passage is preserved without an active text anchor.
                </small>
              ) : null}
              <small>{formatDate(a.createdAt)}</small>
            </div>
          ))}

          {inlineNoteOpen ? (
            <div className="inline-note-composer">
              <textarea
                ref={inlineNoteRef}
                rows={4}
                placeholder="What does this bring to mind?"
                value={note}
                onChange={e => setNote(e.target.value)}
              />
              <div className="inline-actions">
                <button
                  type="button"
                  className="text-button"
                  onClick={() => {
                    setInlineNoteOpen(false);
                    setNote('');
                  }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="primary-button"
                  disabled={!note.trim()}
                  onClick={() => void saveNote({ postId: data.posts[0]?.id || data.item.id, quote: '' })}
                >
                  Save note
                </button>
              </div>
            </div>
          ) : (
            <button type="button" className="secondary-button" onClick={openNoteComposer}>
              <Icon name="plus" size={14} />
              Add a note
            </button>
          )}

          <div className="preservation-tools">
            <span className="eyebrow">Local files</span>
            <p>
              {new Set(visibleSources.flatMap(p => p.media).filter(m => m.hash).map(m => m.hash)).size} saved locally
            </p>
            {mediaUrls.length ? (
              <button
                type="button"
                className="secondary-button"
                onClick={() => void preserve('media', mediaUrls.slice(0, 100))}
              >
                Preserve accessible media
              </button>
            ) : null}
            <button type="button" className="text-button" onClick={() => file.current?.click()}>
              Attach local image or video
            </button>
            <input
              className="sr-only"
              ref={file}
              type="file"
              accept="image/png,image/jpeg,image/gif,image/webp,video/mp4,video/webm,application/pdf"
              aria-label="Attach local media"
              onChange={attach}
            />
            <button type="button" className="text-button" onClick={() => void reload()}>
              Refresh capture status
            </button>
          </div>
        </aside>
      ) : null}

      {message ? (
        <div className="reader-message" role="status">
          {message}
          <button type="button" aria-label="Dismiss message" onClick={() => setMessage('')}>
            <Icon name="close" size={14} />
          </button>
        </div>
      ) : null}

      {error ? (
        <div className="reader-message error" role="alert">
          {error}
          <button type="button" aria-label="Dismiss reader error" onClick={() => setError('')}>
            <Icon name="close" size={14} />
          </button>
        </div>
      ) : null}

      {selection ? (
        <div className="modal-scrim" onClick={() => setSelection(null)}>
          <section
            className="modal annotation-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="annotation-title"
            onClick={e => e.stopPropagation()}
          >
            <button
              type="button"
              className="modal-close icon-button"
              aria-label="Close annotation"
              onClick={() => setSelection(null)}
            >
              <Icon name="close" size={16} />
            </button>
            <h2 id="annotation-title">{selection.quote ? 'Keep this passage' : 'Leave a thought'}</h2>
            {selection.quote ? <blockquote>{selection.quote}</blockquote> : null}
            <label>
              Your note <small>{selection.quote ? 'Optional' : ''}</small>
              <textarea
                autoFocus
                rows={5}
                placeholder="What does this bring to mind?"
                value={note}
                onChange={e => setNote(e.target.value)}
              />
            </label>
            <div className="modal-actions">
              <button type="button" className="text-button" onClick={() => setSelection(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="primary-button"
                disabled={!selection.quote && !note.trim()}
                onClick={() => void saveNote()}
              >
                {selection.quote ? 'Save highlight' : 'Save note'}
              </button>
            </div>
          </section>
        </div>
      ) : null}
    </section>
  );
}
