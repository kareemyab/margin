import { withStore, json } from '@/src/http';
import { boundedBody } from '@/src/security';
import { disableBridgeToken, enableBridgeToken, readBridgeToken } from '@/src/bridge';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  return withStore(request, false, store => {
    const token = readBridgeToken(store.dir);
    return json({ enabled: !!token, token });
  });
}

export async function POST(request: Request) {
  return withStore(request, true, async store => {
    const body = z
      .object({ action: z.enum(['enable', 'rotate', 'disable']) })
      .strict()
      .parse(JSON.parse((await boundedBody(request, 1024)).toString()));
    if (body.action === 'disable') {
      disableBridgeToken(store.dir);
      return json({ enabled: false, token: null });
    }
    const token = enableBridgeToken(store.dir, body.action === 'rotate');
    return json({ enabled: true, token });
  });
}
