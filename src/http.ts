import { join, resolve } from 'node:path';
import { localRequest } from './security.ts';
import { openStore, type Store } from './store.ts';

export async function withStore(
  request: Request,
  mutation: boolean,
  fn: (store: Store, meta: { viaBridge: boolean }) => Promise<Response> | Response,
  options?: { allowBridge?: boolean }
) {
  let store: Store | undefined;
  try {
    const bridgeDir = options?.allowBridge
      ? resolve(/* turbopackIgnore: true */ process.env.MARGIN_DATA_DIR || join(process.cwd(), 'data'))
      : undefined;
    const meta = localRequest(request, mutation, bridgeDir ? { bridgeDir } : undefined);
    store = openStore();
    return await fn(store, meta);
  } catch (e) {
    return Response.json(
      { error: e instanceof Error ? e.message : 'Operation failed' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    );
  } finally {
    store?.close();
  }
}

export function json(value: unknown) {
  return Response.json(value, { headers: { 'Cache-Control': 'no-store' } });
}
