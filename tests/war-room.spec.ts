import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const origin = 'http://127.0.0.1:3211';

test('Minimalist ACME stream renders full first-hand content without clutter, caps stream videos at 2, and passes visual invariants', async ({ page, request }) => {
  const { createHash } = await import('node:crypto');
  const videoBytes = readFileSync(join(process.cwd(), 'fixtures/reading-progress.mp4'));
  const imgBytes = readFileSync(join(process.cwd(), 'fixtures/feedback.png'));
  const videoHash = createHash('sha256').update(videoBytes).digest('hex');
  const imgHash = createHash('sha256').update(imgBytes).digest('hex');
  const author = { id: 'minimal-author', name: 'Mira Chen', handle: 'mira_ops' };

  const longBody =
    'Minimalneedle line one explaining the core thesis without truncation.\n' +
    'Line two detailing physical constraints and first-principles boundaries.\n' +
    'Line three confirming full post content renders immediately without click-to-open friction.\n' +
    'Expanded reference: https://t.co/minlink';

  const posts = [
    {
      id: 'min-thread-1',
      author,
      text: longBody,
      linkEntities: [{ shortUrl: 'https://t.co/minlink', expandedUrl: 'https://example.org/minimal-spec' }],
      links: ['https://example.org/minimal-spec'],
      quoteId: 'min-quote',
      media: [
        { type: 'image', hash: imgHash, mediaId: 'g1', alt: 'System architecture diagram 1' },
        { type: 'image', hash: imgHash, mediaId: 'g2', alt: 'System architecture diagram 2' }
      ],
      threadComplete: true
    },
    { id: 'min-thread-2', author, text: 'Second post in the author thread rendered inline.', replyTo: 'min-thread-1' },
    { id: 'min-thread-3', author, text: 'Third post in the author thread rendered inline.', replyTo: 'min-thread-2' },
    { id: 'min-thread-4', author, text: 'Fourth post expanded on demand in-place inside the stream.', replyTo: 'min-thread-3' },
    {
      id: 'min-quote',
      author: { id: 'cited-min', name: 'Cited Engineer', handle: 'cited_eng' },
      text: 'Primary quoted voice visible first-hand without click-gating.'
    },
    ...[1, 2, 3].map(n => ({
      id: `min-vid-${n}`,
      author,
      title: `Minimal video clip ${n}`,
      text: `Minimalvidneedle Local clip ${n} for poster-first lazy playback check.`,
      media: [{ type: 'video', hash: videoHash, posterUrl: 'https://pbs.twimg.com/min-poster.png', hasAudio: false, alt: `Clip ${n}` }]
    }))
  ];

  const restore = await request.post('/api/import?restore=1', {
    headers: { Origin: origin },
    data: {
      format: 'margin-library',
      version: 1,
      posts,
      bookmarkIds: ['min-thread-1', 'min-vid-1', 'min-vid-2', 'min-vid-3'],
      reading: [{ id: 'min-thread-1', savedAt: '2026-10-20T00:00:00Z', status: 'unread', queued: false, favorite: false, hidden: false, archived: false, progress: 0, position: 0, collection: 'Design Systems', tags: ['minimal', 'mono'] }],
      annotations: [],
      remoteAssets: [{ url: 'https://pbs.twimg.com/min-poster.png', hash: imgHash }],
      assets: [
        { hash: videoHash, mime: 'video/mp4', base64: videoBytes.toString('base64') },
        { hash: imgHash, mime: 'image/png', base64: imgBytes.toString('base64') }
      ],
      articles: [
        {
          url: 'https://example.org/minimal-spec',
          title: 'Local Minimal Spec',
          text: 'Preserved article text visible immediately at depth 0.',
          byline: 'Mira Chen',
          createdAt: '2026-10-20T00:00:00Z'
        }
      ]
    }
  });
  expect(restore.status()).toBe(200);

  const external: string[] = [];
  page.on('request', r => {
    if (!new URL(r.url()).hostname.match(/^(127\.0\.0\.1|localhost)$/)) external.push(r.url());
  });
  await page.route('**/*', route =>
    new URL(route.request().url()).hostname.match(/^(127\.0\.0\.1|localhost)$/) ? route.continue() : route.abort()
  );

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');

  // 1. Default theme is minimalist Light, zero useless metrics/telemetry panels visible on reading screen
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('.notes-drawer')).toHaveCount(0);
  await expect(page.locator('.filter-popover-bar')).toHaveCount(0);

  // 2. Full post text (JetBrains Mono), expanded link, 2-column image grid, primary quote, and inline thread visible with ZERO clicks
  await page.getByLabel('Search your library').fill('Minimalneedle');
  const card = page.locator('.library-row[data-id="min-thread-1"]');
  await expect(card).toBeVisible();
  const proseFont = await card.locator('.post-text').first().evaluate(el => getComputedStyle(el).fontFamily);
  expect(proseFont).toContain('JetBrains Mono');

  await expect(card.locator('.piece-body > h2')).toHaveCount(0);
  await expect(card.locator('[data-post-text="min-thread-1"]')).toContainText('Line three confirming full post content renders immediately');
  await expect(card.locator('[data-post-text="min-thread-1"]')).not.toContainText('t.co/minlink');
  await expect(card.locator('[data-post-text="min-thread-1"] a')).toHaveAttribute('href', 'https://example.org/minimal-spec');
  await expect(card.locator('.reader-media.is-image-grid')).toBeVisible();
  await expect(card.locator('[data-post-text="min-quote"]')).toBeVisible();
  await expect(card.getByText('Preserved article text visible immediately at depth 0.')).toBeVisible();

  // Capture serene minimalist desktop light screenshot
  await page.screenshot({ path: 'test-results/minimal-stream-light.png' });

  // Expand remaining thread post in-place
  await expect(card.locator('[data-post-text="min-thread-3"]')).toBeVisible();
  await expect(card.locator('[data-post-text="min-thread-4"]')).toHaveCount(0);
  await card.getByRole('button', { name: /\+ Expand remaining 1 post/i }).click();
  await expect(card.locator('[data-post-text="min-thread-4"]')).toBeVisible();

  // On-demand Notes drawer opens cleanly, saves note, and closes on Escape
  await card.getByRole('button', { name: /^Notes/ }).click();
  await expect(page.locator('.notes-drawer')).toBeVisible();
  await page.locator('.notes-drawer').getByRole('button', { name: 'Add a note', exact: true }).click();
  await page.locator('.notes-drawer textarea').fill('Clean on-demand note saved.');
  await page.locator('.notes-drawer').getByRole('button', { name: 'Save note', exact: true }).click();
  await expect(page.locator('.notes-drawer .margin-note').filter({ hasText: 'Clean on-demand note saved.' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.notes-drawer')).toHaveCount(0);

  // Collapsible filter bar opens on demand
  await page.getByRole('button', { name: 'Toggle filters', exact: true }).click();
  await expect(page.locator('.filter-popover-bar')).toBeVisible();
  await page.getByRole('button', { name: 'Toggle filters', exact: true }).click();
  await expect(page.locator('.filter-popover-bar')).toHaveCount(0);

  // Focus Reader with ACME metadata rows & thread node track
  await card.locator('.open-focus-btn').click();
  await expect(page.locator('.reader-meta-list')).toBeVisible();
  await expect(page.locator('.node-track')).toBeVisible();
  await expect(page.locator('.node-btn')).toHaveCount(4);
  await page.screenshot({ path: 'test-results/minimal-focus-reader.png' });
  await page.keyboard.press('Escape');
  await expect(card).toBeVisible();

  // Poster-first lazy <video> cap: max 2 active <video> players simultaneously in stream
  await page.getByLabel('Search your library').fill('Minimalvidneedle');
  await expect(page.locator('.library-row')).toHaveCount(3);
  await expect(page.locator('.library-list video')).toHaveCount(0);
  await page.locator('.library-row[data-id="min-vid-1"] .video-poster-trigger').click();
  await expect(page.locator('.library-list video')).toHaveCount(1);
  await page.locator('.library-row[data-id="min-vid-2"] .video-poster-trigger').click();
  await expect(page.locator('.library-list video')).toHaveCount(2);
  await page.locator('.library-row[data-id="min-vid-3"] .video-poster-trigger').click();
  await expect(page.locator('.library-list video')).toHaveCount(2);
  await expect(page.locator('.library-row[data-id="min-vid-1"] .video-poster-trigger')).toBeVisible();

  // Unified Esc closes Lightbox & Organize modal
  await page.getByLabel('Search your library').fill('Minimalneedle');
  await card.locator('img[alt="System architecture diagram 1"]').click();
  await expect(page.getByRole('dialog', { name: 'Zoomed image' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Zoomed image' })).toHaveCount(0);

  await card.getByRole('button', { name: 'Organize item', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Organize' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Organize' })).toHaveCount(0);

  // Ops Console screenshot
  await page.getByRole('button', { name: 'Import & preservation', exact: true }).click();
  await expect(page.getByText('Preservation jobs')).toBeVisible();
  await page.screenshot({ path: 'test-results/minimal-ops-console.png' });

  // Calm dark theme screenshot
  await page.getByRole('button', { name: 'Your library', exact: true }).click();
  await page.getByLabel('Search your library').fill('Minimalneedle');
  await expect(card).toBeVisible();
  if (await page.locator('.toast button').isVisible().catch(() => false)) {
    await page.locator('.toast button').click();
  }
  await page.getByRole('button', { name: 'Use dark theme', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.screenshot({ path: 'test-results/minimal-stream-dark.png' });

  // Mobile 390x844 zero overflow in light theme
  await page.getByRole('button', { name: 'Use light theme', exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => new Promise<void>(r => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: 'test-results/minimal-mobile-light.png' });

  expect(external).toEqual([]);
});

test('Opt-in browser extension bridge enforces pairing token, blocks web origins and restores, and imports idempotently', async ({ page, request }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await page.getByText('Browser extension bridge (send directly from X)').click();
  await page.getByRole('button', { name: 'Enable browser bridge', exact: true }).click();

  const tokenEl = page.getByTestId('bridge-token-value');
  await expect(tokenEl).toBeVisible();
  const token = (await tokenEl.textContent())!.trim();
  expect(token).toMatch(/^[a-f0-9]{64}$/);

  const payload = {
    name: 'x-extension-test.json',
    text: JSON.stringify({
      format: 'margin-import',
      version: 1,
      posts: [{ id: 'bridge-post-1', text: 'Bridgeneedle captured directly from open X tab.', author: { id: 'bridge', name: 'Bridge Author', handle: 'bridge' } }],
      bookmarkIds: ['bridge-post-1']
    })
  };

  // Web origin blocked even with valid token
  const webAttempt = await request.post('/api/import', {
    headers: { Origin: 'https://x.com', 'X-Margin-Bridge-Token': token },
    data: payload
  });
  expect(webAttempt.status()).toBe(400);

  // Restore blocked on bridge token
  const restoreAttempt = await request.post('/api/import?restore=1', {
    headers: { Origin: 'chrome-extension://marginbridge', 'X-Margin-Bridge-Token': token },
    data: { format: 'margin-library', version: 1, posts: [], bookmarkIds: [], reading: [], annotations: [], assets: [], articles: [], remoteAssets: [] }
  });
  expect(restoreAttempt.status()).toBe(400);

  // Backup endpoint rejects bridge token
  const backupAttempt = await request.post('/api/backup', {
    headers: { Origin: 'chrome-extension://marginbridge', 'X-Margin-Bridge-Token': token },
    data: { directory: true }
  });
  expect(backupAttempt.status()).toBe(400);

  // Valid extension origin + valid token imports cleanly
  const okImport = await request.post('/api/import', {
    headers: { Origin: 'chrome-extension://marginbridge', 'X-Margin-Bridge-Token': token },
    data: payload
  });
  expect(okImport.status()).toBe(200);
  expect(await okImport.json()).toMatchObject({ discovered: 1, inserted: 1 });

  // Rotate invalidates old token
  await page.getByRole('button', { name: 'Rotate token', exact: true }).click();
  await expect(tokenEl).not.toHaveText(token);
  const rotated = (await tokenEl.textContent())!.trim();

  const staleAttempt = await request.post('/api/import', {
    headers: { Origin: 'chrome-extension://marginbridge', 'X-Margin-Bridge-Token': token },
    data: payload
  });
  expect(staleAttempt.status()).toBe(400);

  const rotatedAttempt = await request.post('/api/import', {
    headers: { Origin: 'chrome-extension://marginbridge', 'X-Margin-Bridge-Token': rotated },
    data: payload
  });
  expect(rotatedAttempt.status()).toBe(200);

  // Disable invalidates rotated token
  await page.getByRole('button', { name: 'Disable bridge', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Enable browser bridge', exact: true })).toBeVisible();
  const disabledAttempt = await request.post('/api/import', {
    headers: { Origin: 'chrome-extension://marginbridge', 'X-Margin-Bridge-Token': rotated },
    data: payload
  });
  expect(disabledAttempt.status()).toBe(400);

  await page.keyboard.press('Escape');
  await page.getByLabel('Search your library').fill('Bridgeneedle');
  await expect(page.locator('.library-row[data-id="bridge-post-1"]')).toBeVisible();
});
