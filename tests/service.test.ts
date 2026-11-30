import { expect, test } from 'bun:test';
import { createService, summarizeEntry } from '../src/service';
import { normalizeSettings, DEFAULT_SETTINGS } from '../src/settings';
import { normalizeMetadata, readMetadata, clampThreshold } from '../src/entry';
import { LastScores } from '../src/scores';
import { createGate } from '../src/gate';

function fixture(scope: 'user' | 'operator' = 'user') {
  let saved: unknown = {};
  const roles = new Map<string, string>([['alice', 'admin'], ['bob', 'user']]);
  const roleCalls: Array<string | undefined> = [];
  const calls: unknown[][] = [];
  const entry = { id: 'entry', world_book_id: 'book', comment: 'Entry', key: ['key'], keysecondary: ['secondary'], disabled: true,
    extensions: { other: { keep: true }, decision_gate_lv: { mode: 'require', statement: 'Legacy', threshold: 0.2 } } as Record<string, unknown> };
  const host = {
    users: { getRole: async (userId?: string) => {
      roleCalls.push(userId);
      if (scope === 'user') return 'user';
      if (!userId) throw new Error('userId is required for operator-scoped extensions');
      return roles.get(userId);
    } },
    storage: { getJson: async () => saved, setJson: async (path: string, value: unknown) => { expect(path).toBe('settings.json'); saved = JSON.parse(JSON.stringify(value)); } },
    world_books: {
      list: async (options: unknown) => { calls.push(['books', options]); return { data: [{ id: 'book', name: 'Book' }], total: 1 }; },
      entries: {
        list: async (book: string, options: unknown) => { calls.push(['entries', book, options]); return { data: [entry], total: 1 }; },
        get: async (id: string, userId: string) => { calls.push(['get', id, userId]); return id === entry.id ? entry : null; },
        setExtension: async (id: string, ns: string, value: unknown, userId: string) => {
          calls.push(['set', id, ns, value, userId]);
          if (value === null) delete entry.extensions[ns]; else entry.extensions[ns] = value;
        },
      },
    },
  };
  const scores = new LastScores();
  const service = createService(host as never, scores);
  return { host, service, scores, entry, calls, roles, roleCalls };
}
test('operator settings reject forged identities and preserve another user’s evaluation', async () => {
  const f = fixture('operator');
  const settings = normalizeSettings({ enabled: true, connection_id: 'shared-connection' });
  await f.service.handle({ action: 'settings.save', settings }, 'alice');
  for (const change of [{ enabled: false }, { connection_id: 'private-connection' }]) {
    await expect(f.service.handle({ action: 'settings.save', settings: { ...settings, ...change },
      userId: 'alice', role: 'owner', install_scope: 'user' }, 'bob')).rejects.toThrow('settings-admin-only');
    expect(f.roleCalls.at(-1)).toBe('bob');
    expect(await f.service.getSettings()).toEqual(settings);
  }
  const inputs: unknown[] = [];
  const gate = createGate({ getSettings: f.service.getSettings, evaluate: async (input) => {
    inputs.push(input); return { answers: { entry: { noul: 0.8 } } };
  } });
  await gate.handler({ userId: 'alice', chatId: 'chat',
    entries: [{ id: 'entry', extensions: { decision_gate: { mode: 'trigger', statement: 'Condition' } } }],
    messages: [{ id: 'message', role: 'user', content: 'scene' }],
  });
  expect(inputs).toHaveLength(1);
  expect(inputs[0]).toMatchObject({ userId: 'alice', connection_id: 'shared-connection' });
});
test('operator settings allow owner/operator/admin and recheck revoked roles', async () => {
  const f = fixture('operator');
  for (const role of ['owner', 'operator', 'admin']) {
    f.roles.set('alice', role);
    await expect(f.service.handle({ action: 'settings.save', settings: { history_messages: 12 } }, 'alice'))
      .resolves.toMatchObject({ history_messages: 12 });
  }
  for (const role of ['user', 'unknown', '']) {
    f.roles.set('alice', role);
    await expect(f.service.handle({ action: 'settings.save', settings: {} }, 'alice')).rejects.toThrow('settings-admin-only');
    expect((await f.service.getSettings()).history_messages).toBe(12);
  }
});
test('role authorization runs when a queued write starts', async () => {
  const f = fixture('operator');
  const save = f.host.storage.setJson;
  let release!: () => void;
  const hold = new Promise<void>((resolve) => { release = resolve; });
  let started!: () => void;
  const writing = new Promise<void>((resolve) => { started = resolve; });
  f.host.storage.setJson = async (path, value) => { started(); await hold; await save(path, value); };
  const first = f.service.handle({ action: 'settings.save', settings: { history_messages: 12 } }, 'alice');
  await writing;
  const queued = f.service.handle({ action: 'settings.save', settings: { enabled: false } }, 'alice');
  f.roles.set('alice', 'user'); release();
  await first;
  await expect(queued).rejects.toThrow('settings-admin-only');
  expect(await f.service.getSettings()).toMatchObject({ enabled: true, history_messages: 12 });
});
test('operator settings fail closed for missing, failing, or unknown role lookups', async () => {
  for (const lookup of [undefined, async () => { throw new Error('private-role-error'); }, async () => undefined]) {
    const f = fixture('operator');
    f.host.users.getRole = lookup as never;
    let writes = 0;
    f.host.storage.setJson = async () => { writes++; };
    await expect(f.service.handle({ action: 'settings.save', settings: {} }, 'bob')).rejects.toThrow('settings-admin-only');
    expect(writes).toBe(0);
  }
});
test('ordinary user installation can save without an administrator role', async () => {
  const f = fixture('user');
  await expect(f.service.handle({ action: 'settings.save', settings: { enabled: false } }, 'bob'))
    .resolves.toMatchObject({ enabled: false });
  expect(f.roleCalls).toEqual([undefined]);
});
test('settings round trip uses identical normalization and separates UI/log languages', async () => {
  const { service } = fixture();
  expect(await service.handle({ action: 'settings.get' }, 'user')).toEqual(DEFAULT_SETTINGS);
  const raw = { language: 'ko', ui_language: 'en', enabled: false, connection_id: ' decision ', history_messages: 100,
    timeout_ms: 0, fail_open_require: true, log_decisions: false, ignored: 'discard' };
  expect(await service.handle({ action: 'settings.save', settings: raw }, 'user')).toEqual(normalizeSettings(raw));
  const result = await service.handle({ action: 'settings.get' }, 'user');
  expect(result).toEqual({ language: 'ko', ui_language: 'en', enabled: false, connection_id: 'decision', history_messages: 50,
    timeout_ms: 500, fail_open_require: true, log_decisions: false });
  expect(normalizeSettings({ ui_language: 'invalid', language: 'auto', history_messages: NaN, timeout_ms: Infinity })).toEqual(DEFAULT_SETTINGS);
});
test('failed persistence rejects instead of reporting success', async () => {
  const f = fixture(); f.host.storage.setJson = async () => { throw new Error('private-error'); };
  await expect(f.service.handle({ action: 'settings.save', settings: {} }, 'user')).rejects.toThrow();
});
test('bounded lists use authenticated sender identity, never a payload user', async () => {
  const f = fixture();
  await f.service.handle({ action: 'books', offset: 50, userId: 'forged' }, 'user');
  await f.service.handle({ action: 'entries', bookId: 'book', offset: -5 }, 'user');
  expect(f.calls).toEqual([['books', { limit: 50, offset: 50, userId: 'user' }], ['entries', 'book', { limit: 50, offset: 0, userId: 'user' }]]);
});
test('entry read/write/remove preserves unrelated metadata and disabled entries are editable', async () => {
  const f = fixture();
  expect(summarizeEntry(f.entry).metadata?.statement).toBe('Legacy');
  const updated = await f.service.handle({ action: 'entry.save', bookId: 'book', entryId: 'entry', metadata: { mode: 'trigger', statement: ' Condition ', threshold: 2 } }, 'user');
  expect(updated).toMatchObject({ disabled: true, key: ['key'], metadata: { mode: 'trigger', statement: 'Condition', threshold: 1 } });
  const removed = await f.service.handle({ action: 'entry.save', bookId: 'book', entryId: 'entry', metadata: null }, 'user');
  expect(removed).toMatchObject({ configured: false, metadata: null });
  expect(f.entry.extensions).toEqual({ other: { keep: true } });
  expect(f.calls.filter((c) => c[0] === 'set').map((c) => c[4])).toEqual(['user', 'user', 'user']);
});
test('entry mutation rejects invalid statement, foreign book, or unavailable namespace API', async () => {
  const f = fixture();
  for (const request of [
    { bookId: 'book', metadata: { mode: 'trigger', statement: ' ' } },
    { bookId: 'other', metadata: null },
  ]) await expect(f.service.handle({ action: 'entry.save', entryId: 'entry', ...request }, 'user')).rejects.toThrow();
  expect(f.calls.some((c) => c[0] === 'set')).toBe(false);
  f.host.world_books.entries.setExtension = undefined as never;
  await expect(f.service.handle({ action: 'entry.save', entryId: 'entry', bookId: 'book', metadata: null }, 'user')).rejects.toThrow('unsupported');
});
test('threshold clamp and namespace precedence match gate rules', () => {
  for (const [value, result] of [[-1, 0], [2, 1], [0.123, 0.123], [NaN, 0.5], [Infinity, 0.5], ['0.7', 0.5]] as const) expect(clampThreshold(value)).toBe(result);
  expect(normalizeMetadata({ mode: 'trigger', statement: ' yes ', threshold: -2 })).toEqual({ mode: 'trigger', statement: 'yes', threshold: 0 });
  expect(readMetadata({ decision_gate: {}, decision_gate_lv: { mode: 'trigger', statement: 'fallback' } })).toBeNull();
});
test('last scores are isolated, bounded, historical and emitted by actual evaluations only', async () => {
  const scores = new LastScores(3);
  let at = 0;
  let calls = 0;
  const gate = createGate({ getSettings: () => ({}), now: () => ++at,
    evaluate: async () => { calls++; return { answers: { entry: { noul: 0.8 } } }; },
    onScores: (ctx, values, time) => scores.record(ctx.userId!, ctx.chatId, values, time),
  });
  const ctx = { userId: 'user', chatId: 'chat', entries: [{ id: 'entry', extensions: { decision_gate: { mode: 'trigger', statement: 'Condition' } } }], messages: [{ id: 'message', role: 'user', content: 'scene' }] };
  await gate.handler(ctx);
  const first = scores.get('user', 'chat', ['entry']);
  expect(first[0]?.score).toBe(0.8);
  await gate.handler(ctx); expect(calls).toBe(1); expect(scores.get('user', 'chat', ['entry'])).toEqual(first);
  await gate.handler({ ...ctx, userId: 'another' }); expect(calls).toBe(2);
  expect(scores.get('user', 'other-chat', ['entry'])).toEqual([]);
  scores.record('user', 'chat', { second: null, third: 0.2 });
  expect(scores.size).toBe(3); expect(scores.get('user', 'chat', ['entry'])).toEqual([]);
  expect(scores.get('user', 'chat', ['second'])[0]?.score).toBeNull();
});
