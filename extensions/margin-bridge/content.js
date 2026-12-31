(() => {
  'use strict';

  const captured = new Map();
  let scanTimer = null;

  function statusIdFromHref(href) {
    if (!href) return null;
    try {
      const u = new URL(href, 'https://x.com');
      if (!['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com'].includes(u.hostname)) return null;
      const match = u.pathname.match(/^\/(?:[^/]+\/status|i\/status)\/(\d{1,30})(?:\/|$)/);
      return match ? match[1] : null;
    } catch {
      return null;
    }
  }

  function ownNodes(article, selector, excludeContainer) {
    return Array.from(article.querySelectorAll(selector)).filter(el => {
      if (el.closest('article') !== article) return false;
      if (excludeContainer && excludeContainer.contains(el)) return false;
      return true;
    });
  }

  function findQuoteContainer(article) {
    // X renders embedded quoted tweets inside a nested role="link" card containing a tweetText or User-Name.
    const candidates = Array.from(article.querySelectorAll('div[role="link"]')).filter(
      el => el.closest('article') === article
    );
    return (
      candidates.find(
        el => el.querySelector('[data-testid="tweetText"]') || el.querySelector('[data-testid="User-Name"]')
      ) || null
    );
  }

  function safeHttpUrl(raw) {
    if (!raw) return null;
    try {
      const u = new URL(raw, 'https://x.com');
      if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || u.href.length > 4096) return null;
      return u.href;
    } catch {
      return null;
    }
  }

  function extractTextAndLinks(textRoot) {
    if (!textRoot) return { text: '', linkEntities: [], links: [] };
    let text = '';
    const linkEntities = [];
    const links = new Set();

    function walk(node) {
      if (node.nodeType === Node.TEXT_NODE) {
        text += node.textContent || '';
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const el = node;
      if (el.tagName === 'IMG') {
        text += el.getAttribute('alt') || '';
        return;
      }
      if (el.tagName === 'BR') {
        text += '\n';
        return;
      }
      if (el.tagName === 'A') {
        const rawHref = el.getAttribute('href') || '';
        const visible = (el.textContent || '').trim();
        const resolved = safeHttpUrl(rawHref);

        if (resolved) {
          const isTco = /^https?:\/\/t\.co\/[A-Za-z0-9]+/i.test(resolved);
          const expandedCandidate =
            visible && !visible.startsWith('@') && !visible.startsWith('#') && visible.includes('.')
              ? (/^https?:\/\//i.test(visible) ? visible : `https://${visible.replace(/…$/, '')}`)
              : null;

          if (isTco && expandedCandidate && !visible.endsWith('…')) {
            const expanded = safeHttpUrl(expandedCandidate);
            if (expanded) {
              linkEntities.push({ shortUrl: resolved, expandedUrl: expanded });
              links.add(expanded);
              text += resolved;
              return;
            }
          }
          if (!isTco && !resolved.startsWith('https://x.com/hashtag/') && !/^https:\/\/x\.com\/[A-Za-z0-9_]+$/.test(resolved)) {
            links.add(resolved);
          }
          text += visible || resolved;
          return;
        }
      }
      for (const child of el.childNodes) walk(child);
    }

    walk(textRoot);
    return { text: text.trim(), linkEntities, links: Array.from(links) };
  }

  function extractAuthor(article, quoteContainer) {
    const userName = ownNodes(article, '[data-testid="User-Name"]', quoteContainer)[0];
    if (!userName) return null;
    const spans = Array.from(userName.querySelectorAll('span'))
      .map(s => (s.textContent || '').trim())
      .filter(Boolean);
    const handleRaw = spans.find(s => /^@[A-Za-z0-9_]{1,100}$/.test(s));
    const handle = handleRaw ? handleRaw.slice(1) : null;
    const name = spans.find(s => s !== handleRaw && s !== '·' && !s.startsWith('@')) || handle || 'Unknown author';
    if (!handle) return null;
    return { id: handle.toLowerCase(), name: name.slice(0, 300), handle };
  }

  function extractArticle(article) {
    const quoteContainer = findQuoteContainer(article);
    const timeLinks = ownNodes(article, 'a[href*="/status/"]', quoteContainer).filter(a => a.querySelector('time'));
    const primaryLink = timeLinks[0];
    if (!primaryLink) return null;

    const id = statusIdFromHref(primaryLink.getAttribute('href'));
    if (!id) return null;

    const author = extractAuthor(article, quoteContainer);
    const url = `https://x.com/${author?.handle || 'i'}/status/${id}`;
    const timeEl = primaryLink.querySelector('time');
    const publishedAt = timeEl?.getAttribute('datetime') || null;

    const textRoot = ownNodes(article, '[data-testid="tweetText"]', quoteContainer)[0];
    const { text, linkEntities, links } = extractTextAndLinks(textRoot);

    // Collect external card links if rendered
    const cardAnchors = ownNodes(article, '[data-testid="card.wrapper"] a[href^="https://"]', quoteContainer);
    for (const a of cardAnchors) {
      const href = safeHttpUrl(a.getAttribute('href'));
      if (href && !/^https:\/\/t\.co\//i.test(href) && !links.includes(href)) links.push(href);
    }

    // Collect public image URLs & video marker (never downloads or reads cookies)
    const media = [];
    const seenMedia = new Set();
    for (const img of ownNodes(article, '[data-testid="tweetPhoto"] img[src]', quoteContainer)) {
      const src = img.getAttribute('src') || '';
      if (!src.startsWith('https://pbs.twimg.com/media/')) continue;
      if (seenMedia.has(src)) continue;
      seenMedia.add(src);
      media.push({ type: 'image', url: src, alt: (img.getAttribute('alt') || '').slice(0, 1000) });
    }
    const hasVideo =
      ownNodes(article, '[data-testid="videoPlayer"], [data-testid="videoComponent"], video', quoteContainer).length > 0;
    if (hasVideo) {
      media.push({ type: 'video', url, sourceUrl: url, alt: '' });
    }

    // Quoted post preview when rendered
    let quoteId = null;
    let quoteSnapshot = undefined;
    if (quoteContainer) {
      const qAnchor = Array.from(quoteContainer.querySelectorAll('a[href*="/status/"]'))[0];
      quoteId = statusIdFromHref(qAnchor?.getAttribute('href'));
      const qTextRoot = quoteContainer.querySelector('[data-testid="tweetText"]');
      const qText = extractTextAndLinks(qTextRoot).text;
      const qUser = quoteContainer.querySelector('[data-testid="User-Name"]');
      const qLabel = (qUser?.textContent || 'Quoted author').replace(/\s+/g, ' ').trim().slice(0, 300);
      if (qText) {
        quoteSnapshot = { authorLabel: qLabel, text: qText, capture: 'partial' };
      }
    }

    const isBookmarked =
      location.pathname.startsWith('/i/bookmarks') ||
      ownNodes(article, '[data-testid="removeBookmark"]', quoteContainer).length > 0;

    return {
      isBookmarked,
      post: {
        id,
        url,
        author,
        text,
        publishedAt,
        capture: text ? 'full' : 'partial',
        linkEntities: linkEntities.length ? linkEntities : undefined,
        links,
        media,
        quoteId,
        quoteSnapshot
      }
    };
  }

  function scanVisible() {
    const articles = document.querySelectorAll('article[data-testid="tweet"]');
    for (const article of articles) {
      const extracted = extractArticle(article);
      if (!extracted) continue;
      const existing = captured.get(extracted.post.id);
      if (!existing || extracted.post.text.length >= existing.post.text.length) {
        captured.set(extracted.post.id, {
          isBookmarked: existing?.isBookmarked || extracted.isBookmarked,
          post: {
            ...existing?.post,
            ...extracted.post,
            media: extracted.post.media.length ? extracted.post.media : existing?.post.media || []
          }
        });
      }
    }
  }

  function scheduleScan() {
    if (scanTimer) return;
    scanTimer = setTimeout(() => {
      scanTimer = null;
      scanVisible();
    }, 250);
  }

  const observer = new MutationObserver(scheduleScan);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  window.addEventListener('scroll', scheduleScan, { passive: true });
  scanVisible();

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || typeof message.type !== 'string') return;
    if (message.type === 'MARGIN_GET_CAPTURED') {
      scanVisible();
      const entries = Array.from(captured.values());
      const posts = entries.map(e => e.post);
      const bookmarkIds = entries.filter(e => e.isBookmarked).map(e => e.post.id);
      sendResponse({
        ok: true,
        count: posts.length,
        onBookmarks: location.pathname.startsWith('/i/bookmarks'),
        payload: {
          format: 'margin-import',
          version: 1,
          posts,
          bookmarkIds: bookmarkIds.length ? bookmarkIds : posts.map(p => p.id)
        }
      });
      return true;
    }
    if (message.type === 'MARGIN_CLEAR_CAPTURED') {
      captured.clear();
      scanVisible();
      sendResponse({ ok: true, count: captured.size });
      return true;
    }
  });
})();
