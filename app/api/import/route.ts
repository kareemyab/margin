import { withStore, json } from '@/src/http';
import { boundedBody } from '@/src/security';
import { parseImport } from '@/src/importers';
import { restoreLibrary } from '@/src/backup';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  return withStore(
    request,
    true,
    async (store, { viaBridge }) => {
      const incoming = JSON.parse((await boundedBody(request, viaBridge ? 20 * 1024 * 1024 : 150 * 1024 * 1024)).toString());
      if (new URL(request.url).searchParams.get('restore') === '1') {
        if (viaBridge) throw new Error('Backup restore must originate from Margin.');
        return json(restoreLibrary(store, incoming));
      }
      const body = z
        .object({
          name: z.string().max(300),
          text: z.string(),
          preview: z.boolean().default(false),
          restore: z.boolean().default(false)
        })
        .parse(incoming);
      if (body.restore) {
        if (viaBridge) throw new Error('Backup restore must originate from Margin.');
        if (body.preview) throw new Error('Use the backup restore action');
        return json(restoreLibrary(store, JSON.parse(body.text)));
      }
      let parsed;
      try {
        parsed = parseImport(body.text, body.name);
      } catch (e) {
        if (!body.preview) store.recordFailure(body.name, e instanceof Error ? e.message : 'Rejected input');
        throw e;
      }
      if (body.preview) {
        return json({
          format: parsed.format,
          records: parsed.posts.length,
          bookmarks: parsed.bookmarkIds.length,
          duplicates: parsed.duplicates,
          issues: parsed.issues,
          missing: parsed.posts.filter(p => p.capture === 'missing').map(p => p.id),
          preview: parsed.posts.slice(0, 3)
        });
      }
      return json(store.import(parsed, body.name));
    },
    { allowBridge: true }
  );
}
