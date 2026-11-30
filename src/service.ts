import { normalizeSettings } from './settings';
import { NAMESPACES, PAGE_SIZE, normalizeMetadata, readMetadata, type EntryMetadata, type EntrySummary } from './entry';
import { LastScores } from './scores';
import type { SpindleAPI } from 'lumiverse-spindle-types';

export const SETTINGS_PATH = 'settings.json';
type Host = Pick<SpindleAPI, 'storage' | 'world_books' | 'users'>;
export class SettingsAdminRequiredError extends Error {
  constructor() { super('settings-admin-only'); }
}
type EntryHost = Host['world_books']['entries'] & {
  setExtension?: (id: string, namespace: string, value: EntryMetadata | null, userId?: string) => Promise<unknown>;
};
const id = (v: unknown): string => {
  if (typeof v !== 'string' || !v || v.length > 256) throw new Error('invalid-id');
  return v;
};
const offset = (v: unknown): number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : 0;
export function summarizeEntry(entry: { id: string; comment?: string; key?: string[]; keysecondary?: string[]; disabled?: boolean; extensions?: Record<string, unknown> }): EntrySummary {
  const extensions = entry.extensions ?? {};
  return {
    id: entry.id, comment: entry.comment ?? '', key: entry.key ?? [], keysecondary: entry.keysecondary ?? [],
    disabled: !!entry.disabled, metadata: readMetadata(extensions),
    configured: NAMESPACES.some((ns) => extensions[ns] != null),
  };
}
export function createService(host: Host, scores = new LastScores()) {
  async function canSaveSettings(userId: string): Promise<boolean> {
    if (typeof host.users?.getRole !== 'function') return false;
    try {
      // Only user installs resolve an omitted userId to the installation owner.
      // Operator installs require an explicit authenticated sender instead.
      const role: string = await host.users.getRole();
      if (['owner', 'operator', 'admin', 'user'].includes(role)) return true;
    } catch { /* No implicit user context: check the sender below. */ }
    try {
      const role: string = await host.users.getRole(userId);
      return role === 'owner' || role === 'operator' || role === 'admin';
    } catch { return false; }
  }
  async function getSettings() {
    try { return normalizeSettings(await host.storage.getJson<unknown>(SETTINGS_PATH, { fallback: {} })); }
    catch { return normalizeSettings({}); }
  }
  // Serialize mutations, including multiple browser sessions sharing operator settings.
  let writes: Promise<unknown> = Promise.resolve();
  function write<T>(fn: () => Promise<T>): Promise<T> {
    const next = writes.then(fn);
    writes = next.catch(() => {});
    return next;
  }
  async function handle(raw: unknown, userId: string): Promise<unknown> {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !userId) throw new Error('invalid-request');
    const r = raw as Record<string, unknown>;
    switch (r.action) {
      case 'settings.get': return getSettings();
      case 'settings.save': return write(async () => {
        // Recheck inside the write queue; never trust identity or role in the payload.
        if (!await canSaveSettings(userId)) throw new SettingsAdminRequiredError();
        const settings = normalizeSettings(r.settings);
        await host.storage.setJson(SETTINGS_PATH, settings);
        return settings;
      });
      case 'books': {
        const page = await host.world_books.list({ limit: PAGE_SIZE, offset: offset(r.offset), userId });
        return { data: page.data.slice(0, PAGE_SIZE).map((b) => ({ id: b.id, name: b.name })), total: page.total };
      }
      case 'entries': {
        const page = await host.world_books.entries.list(id(r.bookId), { limit: PAGE_SIZE, offset: offset(r.offset), userId });
        return { data: page.data.slice(0, PAGE_SIZE).map(summarizeEntry), total: page.total };
      }
      case 'entry.save': return write(async () => {
        const entries = host.world_books.entries as EntryHost;
        if (typeof entries.setExtension !== 'function') throw new Error('unsupported');
        const entryId = id(r.entryId);
        const current = await entries.get(entryId, userId);
        if (!current || current.world_book_id !== id(r.bookId)) throw new Error('missing-entry');
        const metadata = r.metadata === null ? null : normalizeMetadata(r.metadata);
        if (r.metadata !== null && !metadata) throw new Error('invalid-metadata');
        // Same namespace-only mutation service as PATCH .../extensions/decision_gate.
        // Remove the legacy fallback too, so removal cannot silently reactivate it.
        if (metadata === null && current.extensions?.decision_gate_lv != null) {
          await entries.setExtension(entryId, 'decision_gate_lv', null, userId);
        }
        await entries.setExtension(entryId, 'decision_gate', metadata, userId);
        const updated = await entries.get(entryId, userId);
        if (!updated) throw new Error('missing-entry');
        return summarizeEntry(updated);
      });
      case 'scores': {
        const ids = Array.isArray(r.entryIds) ? r.entryIds.slice(0, PAGE_SIZE).map(id) : [];
        return r.chatId ? scores.get(userId, id(r.chatId), ids) : [];
      }
      default: throw new Error('unknown-action');
    }
  }
  return { getSettings, handle };
}
