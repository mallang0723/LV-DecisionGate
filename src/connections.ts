import { PAGE_SIZE, type Page } from './entry';
export interface Connection { id: string; name: string; model: string }
/** The Decision SDK collects all pages internally. Use the host's bounded, cookie-authenticated REST list. */
export async function listConnections(offset: number, signal: AbortSignal): Promise<Page<Connection>> {
  const response = await fetch(`/api/v1/decision-connections?limit=${PAGE_SIZE}&offset=${Math.max(0, Math.floor(offset))}`, {
    credentials: 'include', cache: 'no-store', headers: { Accept: 'application/json' }, signal,
  });
  if (!response.ok) throw new Error('connections');
  const page = await response.json() as Page<Connection>;
  if (!Array.isArray(page.data) || !Number.isFinite(page.total)) throw new Error('connections');
  return { data: page.data.slice(0, PAGE_SIZE).map(({ id, name, model }) => ({ id, name, model })), total: page.total };
}
