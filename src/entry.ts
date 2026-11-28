/** Shared metadata rules; disabled entries remain editable. */
export const NAMESPACES = ['decision_gate', 'decision_gate_lv'] as const;
export interface EntryMetadata { mode: 'trigger' | 'require'; statement: string; threshold: number }
export function clampThreshold(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0.5;
}
export function normalizeMetadata(raw: unknown): EntryMetadata | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if ((r.mode !== 'trigger' && r.mode !== 'require') || typeof r.statement !== 'string' || !r.statement.trim()) return null;
  return { mode: r.mode, statement: r.statement.trim(), threshold: clampThreshold(r.threshold) };
}
export function readMetadata(extensions: Readonly<Record<string, unknown>> = {}): EntryMetadata | null {
  for (const ns of NAMESPACES) {
    if (extensions[ns] && typeof extensions[ns] === 'object') return normalizeMetadata(extensions[ns]);
  }
  return null;
}
export interface EntrySummary {
  id: string; comment: string; key: string[]; keysecondary: string[]; disabled: boolean;
  metadata: EntryMetadata | null; configured: boolean;
}
export interface Page<T> { data: T[]; total: number }
export const PAGE_SIZE = 50;
export interface Score { entryId: string; score: number | null; at: number }
