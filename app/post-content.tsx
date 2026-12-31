'use client';
import { useState, useEffect, type MouseEvent } from 'react';
import type { LibraryItem, Post, Annotation, Asset } from '@/src/domain';
import { xPostId } from '@/src/x-post';
import { postTextRuns } from '@/src/post-links';
import { searchTerms, passageMatch } from '@/src/search-passage';
import Icon from './icons';

export type PageResult = { items: LibraryItem[]; total: number; page: number };
export type Health = {
  bookmarks: number;
  posts: number;
  missing: string[];
  partial: number;
  unverifiedEndings: number;
  unarchivedMedia: number;
  unreadCount?: number;
  hiddenCount?: number;
  archivedAssets?: number;
  cooldownUntil?: number;
  jobs?: { status: string; n: number }[];
};
export type ReaderPost = Omit<Post, 'media'> & {
  media: Asset[];
  authorContextIds?: string[];
  linkedPostIds?: string[];
  replyContextId?: string;
};
export type ReaderData = {
  item: LibraryItem;
  posts: ReaderPost[];
  warnings: string[];
  complete: boolean;
  branches: string[];
  fragments?: { posts: ReaderPost[]; warnings: string[]; branches: string[] }[];
  quoted: ReaderPost[];
  annotations: Annotation[];
  articles: { url: string; title: string; text: string; byline: string | null }[];
};
export type ZoomAsset = { src: string; alt?: string; mime?: string; hash?: string };

export async function api<T>(path: string, body?: unknown, keepalive = false): Promise<T> {
  const response = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
    keepalive
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Request failed');
  return data;
}

export function titleOf(p: Post) {
  if (p.title) return p.title;
  const line = p.text.split('\n').find(Boolean) || '';
  return postTextRuns(line, p.linkEntities).map(run => run.text).join('').slice(0, 140) || 'Content not yet captured';
}

export function Avatar({ post }: { post: Post }) {
  const words = (post.author?.name || '').trim().split(/\s+/).filter(Boolean);
  const initials =
    words.length >= 2
      ? (words[0][0] + words[1][0]).toUpperCase()
      : (words[0] || '?').slice(0, 2).toUpperCase();
  return <span className="avatar" aria-hidden="true">{initials}</span>;
}

export function formatDate(value: string | null) {
  if (!value) return 'Date unknown';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? 'Date unknown' : d.toLocaleDateString('en', { month: 'short', day: 'numeric', year: 'numeric' });
}

export function displayPostMedia(post: Omit<Post, 'media'> & { media: Asset[] }, quoted: Post[]) {
  return post.media.filter(
    asset =>
      !asset.sourcePostId ||
      asset.sourcePostId === post.id ||
      !quoted.some(
        owner =>
          owner.id === asset.sourcePostId &&
          owner.media.some(m => m.hash && (m.hash === asset.hash || (!!m.mediaId && m.mediaId === asset.mediaId)))
      )
  );
}

export function quoteHasVideo(id: string | null, quotes: ReaderPost[]) {
  const byId = new Map(quotes.map(p => [p.id, p]));
  const seen = new Set<string>();
  const queue = id ? [id] : [];
  for (let i = 0; i < queue.length; i++) {
    const cur = queue[i];
    if (seen.has(cur)) continue;
    seen.add(cur);
    const p = byId.get(cur);
    if (!p) continue;
    if (p.media.some(m => m.type === 'video')) return true;
    if (p.quoteId) queue.push(p.quoteId);
    queue.push(...(p.embeddedIds || []), ...(p.linkedPostIds || []), ...(p.authorContextIds || []), ...(p.replyContextId ? [p.replyContextId] : []));
  }
  return false;
}

export function annotated(text: string, notes: Annotation[], entities: Post['linkEntities'] = []) {
  return postTextRuns(text, entities, notes).map(run => {
    const content = run.href ? (
      <a
        key={run.start}
        className="inline-post-link"
        href={run.href}
        target="_blank"
        rel="noreferrer"
        data-link-raw={text.slice(run.start, run.end)}
        data-source-start={run.start}
        data-source-end={run.end}
      >
        {run.text}
      </a>
    ) : (
      run.text
    );
    return run.note ? (
      <mark key={run.start} title={run.note.note || 'Saved passage'}>
        {content}
      </mark>
    ) : (
      content
    );
  });
}

export function scrollToPassage(container: HTMLElement, query: string) {
  const terms = searchTerms(query);
  if (!terms.length) return;
  const candidates = Array.from(container.querySelectorAll('.post-text,.article-text,.quote-text,.reader-title'))
    .map(element => ({ element, match: passageMatch(element.textContent || '', terms) }))
    .filter(candidate => candidate.match);
  const target = candidates.find(candidate => candidate.match!.allTerms) || candidates[0];
  if (!target) return;
  let details = target.element.closest('details');
  while (details && container.contains(details)) {
    details.open = true;
    details = details.parentElement?.closest('details') || null;
  }
  const range = document.createRange();
  const walker = document.createTreeWalker(target.element, NodeFilter.SHOW_TEXT);
  let offset = 0;
  let node: Node | null;
  let startSet = false;
  while ((node = walker.nextNode())) {
    const length = node.textContent?.length || 0;
    if (!startSet && target.match!.start < offset + length) {
      range.setStart(node, target.match!.start - offset);
      startSet = true;
    }
    if (startSet && target.match!.end <= offset + length) {
      range.setEnd(node, target.match!.end - offset);
      break;
    }
    offset += length;
  }
  if (!startSet) return;
  const rect = range.getBoundingClientRect();
  const bounds = container.getBoundingClientRect();
  container.scrollTo({
    top: container.scrollTop + rect.top - bounds.top - (container.clientHeight - rect.height) / 2,
    behavior: 'instant'
  });
}

export function followCapturedPostInContainer(event: MouseEvent<HTMLElement>, container: HTMLElement | null) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || window.getSelection()?.isCollapsed === false) return;
  const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a.inline-post-link') : null;
  const id = link && xPostId(link.href);
  const destination = id ? container?.querySelector<HTMLElement>(`[data-post-text="${id}"]`) : null;
  if (!destination) return;
  event.preventDefault();
  let details = destination.closest('details');
  while (details && container?.contains(details)) {
    details.open = true;
    details = details.parentElement?.closest('details') || null;
  }
  destination.scrollIntoView({ block: 'center', behavior: 'instant' });
  destination.setAttribute('tabindex', '-1');
  destination.focus({ preventScroll: true });
}

/* ==========================================================================
   STREAM ACTIVE VIDEO SLOT REGISTRY (MAX 2 CONCURRENT MOUNTED <video>)
   ========================================================================== */
const MAX_STREAM_VIDEOS = 2;
let activeStreamVideos: string[] = [];
const videoListeners = new Set<() => void>();

function notifyVideoListeners() {
  for (const fn of videoListeners) fn();
}

export function activateStreamVideo(slotId: string) {
  activeStreamVideos = activeStreamVideos.filter(id => id !== slotId);
  activeStreamVideos.push(slotId);
  if (activeStreamVideos.length > MAX_STREAM_VIDEOS) {
    activeStreamVideos = activeStreamVideos.slice(activeStreamVideos.length - MAX_STREAM_VIDEOS);
  }
  notifyVideoListeners();
}

export function deactivateStreamVideo(slotId: string) {
  if (!activeStreamVideos.includes(slotId)) return;
  activeStreamVideos = activeStreamVideos.filter(id => id !== slotId);
  notifyVideoListeners();
}

function useStreamVideoActive(slotId: string) {
  const [active, setActive] = useState(() => activeStreamVideos.includes(slotId));
  useEffect(() => {
    const sync = () => setActive(activeStreamVideos.includes(slotId));
    videoListeners.add(sync);
    sync();
    return () => {
      videoListeners.delete(sync);
    };
  }, [slotId]);
  return active;
}

export function Media({
  asset,
  zoom,
  preserve,
  mode = 'focus',
  slotKey,
  hydrated = true,
  ownerPostId,
  hasQuoteContext = false
}: {
  asset: Asset;
  zoom: (asset: ZoomAsset) => void;
  preserve: () => void;
  mode?: 'stream' | 'focus';
  slotKey?: string;
  hydrated?: boolean;
  ownerPostId?: string;
  hasQuoteContext?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [asset.hash]);
  const videoSlotId = slotKey || asset.mediaId || asset.hash || asset.url || 'video';
  const streamVideoMounted = useStreamVideoActive(videoSlotId);

  // Pre-hydration guard: avoid flashing NOT ARCHIVED or leaking quoted video on parent card.
  if (mode === 'stream' && !hydrated) {
    const crossPostQuoted = hasQuoteContext && asset.sourcePostId && ownerPostId && asset.sourcePostId !== ownerPostId;
    if (!asset.hash || crossPostQuoted) {
      return (
        <div className="media-resolving" aria-live="polite">
          <Icon name={asset.type === 'video' ? 'video' : 'image'} size={15} />
          <span>Resolving local media…</span>
        </div>
      );
    }
  }

  const src = asset.hash ? `/api/assets?hash=${asset.hash}` : undefined;
  const poster = asset.posterHash ? `/api/assets?hash=${asset.posterHash}` : undefined;

  if (!src) {
    return (
      <div className="media-unavailable">
        <Icon name={asset.type === 'video' ? 'video' : 'image'} size={20} />
        <div>
          <strong>
            {asset.type === 'video' ? 'Video' : 'Media'}{' '}
            {asset.status === 'external-only' ? 'not archived' : 'unavailable'}
          </strong>
          <p>
            {asset.error ||
              asset.acquisitionError ||
              (asset.status === 'external-only'
                ? 'Save an accessible copy to watch it here, including offline.'
                : asset.status === 'unsupported media type'
                  ? 'The captured file is a different media type, such as a video poster.'
                  : 'The local file is missing or failed its integrity check.')}
          </p>
          {asset.url || asset.sourceUrl ? (
            <button type="button" className="secondary-button" onClick={preserve}>
              Save {asset.type === 'video' ? 'video' : 'media'} locally
            </button>
          ) : null}
        </div>
      </div>
    );
  }

  if (asset.type === 'image') {
    return (
      <button
        type="button"
        className="image-button"
        aria-label="Enlarge archived image"
        onClick={() => zoom({ src, alt: asset.alt, mime: asset.mime, hash: asset.hash })}
      >
        <img src={src} alt={asset.alt || 'Archived image'} loading="lazy" />
      </button>
    );
  }

  if (asset.type === 'video') {
    const caption = (
      <figcaption>
        Saved on your Mac · available offline
        {asset.sourcePostId && asset.sourcePostId !== asset.sourceUrl?.match(/status\/(\d+)/)?.[1]
          ? ' · Video from the quoted post'
          : ''}
        {asset.hasAudio === false ? ' · This file has no audio track' : ''}
      </figcaption>
    );

    if (mode === 'stream' && !streamVideoMounted) {
      return (
        <figure className="archived-video">
          <button
            type="button"
            className="video-poster-trigger"
            aria-label={`Play archived video${asset.alt ? `: ${asset.alt}` : ''}`}
            onClick={() => activateStreamVideo(videoSlotId)}
          >
            {poster ? <img src={poster} alt={asset.alt || 'Archived video poster'} loading="lazy" /> : null}
        <span className="video-poster-overlay">
          <span className="video-play-reticle">
            <Icon name="play" size={13} />
            Play video
          </span>
          {asset.hasAudio === false ? <span className="badge">Muted</span> : null}
        </span>
          </button>
          {caption}
        </figure>
      );
    }

    return (
      <figure className="archived-video">
        {failed ? (
          <div className="media-unavailable">
            <div>
              <strong>This browser cannot play the saved video</strong>
              <p>The file is preserved locally. Open it in a local media player.</p>
              <a href={src} download="archived-video.mp4">
                Download saved video
              </a>
            </div>
          </div>
        ) : (
          <video
            controls
            playsInline
            preload="metadata"
            autoPlay={mode === 'stream' && streamVideoMounted}
            src={src}
            poster={poster}
            onError={() => setFailed(true)}
            aria-label={asset.alt || 'Archived video'}
          />
        )}
        {caption}
      </figure>
    );
  }

  if (asset.type === 'audio') return <audio controls src={src} />;

  return (
    <figure className="archived-document">
      <a className="secondary-button" href={src} target="_blank" rel="noreferrer">
        Open archived PDF ↗
      </a>
      {asset.alt ? <figcaption>{asset.alt}</figcaption> : null}
    </figure>
  );
}

export function Resource({
  url,
  snapshot,
  preserve,
  depth = 0
}: {
  url: string;
  snapshot?: ReaderData['articles'][number];
  preserve: () => void;
  depth?: number;
}) {
  let hostname = url;
  let kind = 'article';
  try {
    const source = new URL(url);
    hostname = source.hostname;
    kind =
      source.hostname === 'arxiv.org' && source.pathname.startsWith('/abs/')
        ? 'abstract'
        : source.hostname === 'arxiv.org' && source.pathname.startsWith('/pdf/')
          ? 'paper text'
          : 'article';
  } catch {
    // Keep raw url fallback
  }

  const isLong = !!snapshot && snapshot.text.length > 360;

  return (
    <div className="resource-card" data-resource-url={url}>
      <div className="resource-card-head">
        <Icon name="link" size={15} />
        <a href={url} target="_blank" rel="noreferrer">
          <span className="resource-domain">{hostname}</span>
          <span className="resource-url">{url}</span>
        </a>
        {snapshot ? (
          <span className="badge sig-green">Archived</span>
        ) : xPostId(url) ? null : (
          <button type="button" className="secondary-button" onClick={preserve}>
            Archive article
          </button>
        )}
      </div>

      {snapshot ? (
        <>
          {isLong ? (
            <div className="resource-excerpt-box">
              <div className="resource-title">{snapshot.title}</div>
              <div className="resource-byline">{snapshot.byline || 'Author not supplied'}</div>
              <p className="resource-excerpt" dir="auto">
                {snapshot.text.slice(0, 320).trimEnd()}…
              </p>
            </div>
          ) : null}
          <details open={!isLong && depth === 0}>
            <summary>
              Read archived {kind} · {snapshot.title}
            </summary>
            <p className="muted">
              {snapshot.byline || 'Author not supplied'} · {url}
            </p>
            <div className="article-text" dir="auto">
              {snapshot.text}
            </div>
          </details>
        </>
      ) : null}
    </div>
  );
}

export function Embedded({
  ids,
  quotes,
  label = 'Embedded post',
  description,
  defaultOpen = false,
  ...props
}: Omit<Parameters<typeof Quote>[0], 'post'> & {
  ids?: string[];
  label?: string;
  description?: string;
  defaultOpen?: boolean;
}) {
  return (
    <>
      {ids?.map(id => (
        <details className="quote-card" key={id} open={defaultOpen}>
          <summary>
            {label}
            {quoteHasVideo(id, quotes) ? ' · Video' : ''}
          </summary>
          {description ? <p className="muted" style={{ marginTop: 6 }}>{description}</p> : null}
          {quotes.find(p => p.id === id) ? (
            <Quote {...props} quotes={quotes} post={quotes.find(p => p.id === id)!} />
          ) : (
            <p className="muted" style={{ marginTop: 6 }}>
              The {label === 'Reply context' ? 'earlier' : label === 'Linked post' ? 'linked' : 'embedded'} post {id} has not been captured.
            </p>
          )}
        </details>
      ))}
    </>
  );
}

export function Quote({
  post,
  annotations,
  quotes,
  articles,
  preserveArticle,
  ancestry,
  zoom,
  preserve,
  mode = 'focus'
}: {
  post: ReaderPost;
  annotations: Annotation[];
  quotes: ReaderPost[];
  articles: ReaderData['articles'];
  preserveArticle: (url: string) => void;
  ancestry: string[];
  zoom: (asset: ZoomAsset) => void;
  preserve: (urls: string[]) => void;
  mode?: 'stream' | 'focus';
}) {
  if (ancestry.includes(post.id)) {
    return <p className="warning-text">This source refers back to an already displayed source.</p>;
  }
  if (ancestry.length > 8) {
    return <p className="warning-text">Additional source context exceeds eight display levels.</p>;
  }

  const authorContextIds = post.authorContextIds?.some(id => ancestry.includes(id))
    ? []
    : (post.authorContextIds || []).filter(id => id !== post.id);
  const nextAncestry = [...ancestry, post.id];
  const depth = ancestry.length; // >= 1 inside Quote

  return (
    <div className="quote-inner">
      <div className="quote-header">
        <strong>{post.author?.name || 'Unknown author'}</strong>
        {post.author ? <span className="handle">@{post.author.handle}</span> : null}
        {post.publishedAt ? <span className="muted">· {formatDate(post.publishedAt)}</span> : null}
        {post.url ? (
          <a className="quote-source-link" href={post.url} target="_blank" rel="noreferrer">
            Original source ↗
          </a>
        ) : null}
      </div>

      <p className="quote-text" dir="auto" data-post-text={post.id}>
        {annotated(
          post.text || 'Captured content unavailable',
          annotations.filter(a => a.postId === post.id),
          post.linkEntities
        )}
      </p>

      {post.capture !== 'full' ? <p className="warning-text">The captured text is incomplete.</p> : null}

      {post.media.length ? (
        <div
          className={`reader-media ${post.media.length >= 2 && post.media.every(m => m.type === 'image' && m.hash) ? 'is-image-grid' : ''}`}
        >
          {post.media.map((asset, i) => (
            <Media
              asset={asset}
              mode={mode}
              slotKey={`quote-${post.id}-${asset.mediaId || asset.hash || i}`}
              key={asset.mediaId || asset.hash || asset.url || i}
              zoom={zoom}
              preserve={() => {
                const url = asset.url || asset.sourceUrl;
                if (url) preserve([url]);
              }}
            />
          ))}
        </div>
      ) : null}

      {post.links.map(url => (
        <Resource
          key={url}
          url={url}
          depth={depth}
          snapshot={articles.find(a => a.url === url)}
          preserve={() => preserveArticle(url)}
        />
      ))}

      <Embedded
        label="Reply context"
        description="The post this author replied to."
        ids={post.replyContextId ? [post.replyContextId] : undefined}
        quotes={quotes}
        ancestry={nextAncestry}
        annotations={annotations}
        articles={articles}
        preserveArticle={preserveArticle}
        zoom={zoom}
        preserve={preserve}
        mode={mode}
        defaultOpen={false}
      />

      <Embedded
        ids={post.embeddedIds}
        quotes={quotes}
        ancestry={nextAncestry}
        annotations={annotations}
        articles={articles}
        preserveArticle={preserveArticle}
        zoom={zoom}
        preserve={preserve}
        mode={mode}
        defaultOpen={false}
      />

      <Embedded
        label="Linked post"
        ids={post.linkedPostIds}
        quotes={quotes}
        ancestry={nextAncestry}
        annotations={annotations}
        articles={articles}
        preserveArticle={preserveArticle}
        zoom={zoom}
        preserve={preserve}
        mode={mode}
        defaultOpen={false}
      />

      {authorContextIds.length ? (
        <details className="quote-card">
          <summary>Additional author context</summary>
          <p className="muted" style={{ marginTop: 6 }}>
            These posts are connected by captured self-reply relationships. The thread ending remains unverified.
          </p>
          <Embedded
            label="Author continuation"
            ids={authorContextIds}
            quotes={quotes}
            ancestry={nextAncestry}
            annotations={annotations}
            articles={articles}
            preserveArticle={preserveArticle}
            zoom={zoom}
            preserve={preserve}
            mode={mode}
            defaultOpen={false}
          />
        </details>
      ) : null}

      {post.quoteId ? (
        <details className="quote-card">
          <summary>
            Quoted source within this post{quoteHasVideo(post.quoteId, quotes) ? ' · Video' : ''}
          </summary>
          {quotes.find(q => q.id === post.quoteId) ? (
            <Quote
              post={quotes.find(q => q.id === post.quoteId)!}
              quotes={quotes}
              articles={articles}
              preserveArticle={preserveArticle}
              ancestry={nextAncestry}
              annotations={annotations}
              zoom={zoom}
              preserve={preserve}
              mode={mode}
            />
          ) : (
            <p className="muted" style={{ marginTop: 6 }}>
              The nested quoted post {post.quoteId} has not been captured.
            </p>
          )}
        </details>
      ) : null}
    </div>
  );
}
