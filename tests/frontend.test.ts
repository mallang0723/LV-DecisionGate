import { afterEach, beforeEach, expect, test } from 'bun:test';
import { setup } from '../src/frontend';
import { installTestDOM, TestElement } from './dom';
import { installTestClock } from './clock';
import { normalizeSettings } from '../src/settings';
import { HOST_LANGUAGE_KEY, messages } from '../src/i18n';

const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const originalFetch = globalThis.fetch;
beforeEach(() => {
  globalThis.fetch = (async () => Response.json({ data: [{ id: 'connection', name: 'Decision', model: 'model' }], total: 1 })) as unknown as typeof fetch;
});
afterEach(() => { globalThis.fetch = originalFetch; });
function harness(saveError?: string, hasActivationHook = true) {
  const root = new TestElement('root');
  let activate = () => {}, locale = () => {}, chat = () => {};
  let listener: (data: unknown) => void = () => {};
  let activeChat = 'chat';
  let title = '';
  const cleanup: string[] = [];
  const requests: any[] = [];
  let saved = normalizeSettings({});
  const row = { id: 'entry', comment: 'Entry', key: ['key'], keysecondary: [], disabled: false, configured: false, metadata: null as any };
  const ctx = {
    ui: { registerDrawerTab: (options: any) => {
      title = options.title;
      return { root, setTitle: (s: string) => { title = s; }, setShortName: () => {}, destroy: () => { cleanup.push('tab'); },
        onActivate: hasActivationHook ? (cb: () => void) => { activate = cb; return () => { cleanup.push('activate'); }; } : undefined };
    } },
    locale: { subscribe: (cb: () => void) => { locale = cb; return () => { cleanup.push('locale'); }; } },
    state: { subscribe: (selector: string, cb: () => void) => { expect(selector).toBe('chat.active'); chat = cb; return () => { cleanup.push('chat'); }; } },
    getActiveChat: () => ({ chatId: activeChat }),
    onBackendMessage: (cb: (data: unknown) => void) => { listener = cb; return () => { cleanup.push('backend'); }; },
    sendToBackend: (request: any) => {
      requests.push(request);
      if (request.action === 'settings.save' && saveError) {
        queueMicrotask(() => listener({ channel: 'decision-gate', requestId: request.requestId, ok: false, error: saveError }));
        return;
      }
      let data: unknown;
      switch (request.action) {
        case 'settings.get': data = saved; break;
        case 'settings.save': data = saved = normalizeSettings(request.settings); break;
        case 'books': data = { data: [{ id: 'book', name: 'Book' }], total: 1 }; break;
        case 'entries': data = { data: [structuredClone(row)], total: 1 }; break;
        case 'entry.save': row.metadata = request.metadata; row.configured = request.metadata !== null; data = structuredClone(row); break;
        case 'scores': data = request.chatId === 'chat' ? [{ entryId: 'entry', score: 0.812, at: 1 }] : []; break;
      }
      queueMicrotask(() => listener({ channel: 'decision-gate', requestId: request.requestId, ok: true, data }));
    },
  };
  return { ctx, root, cleanup, requests, activate: () => activate(), locale: () => locale(), switchChat: () => { activeChat = 'next'; chat(); }, get title() { return title; } };
}
const buttons = (root: TestElement, text: string) => root.querySelectorAll('button').filter((b) => b.textContent === text);

for (const [width, height] of [[390, 844], [1440, 900]]) {
  for (const hasActivationHook of [true, false]) {
    test(`drawer loads first pages without an activation event at ${width}x${height}, hook=${hasActivationHook}`, async () => {
      const restore = installTestDOM(); let dispose = () => {};
      const calls: string[] = [];
      try {
        Object.assign(window, { innerWidth: width, innerHeight: height });
        globalThis.fetch = (async (url: string, init: RequestInit) => {
          calls.push(url);
          expect(init.credentials).toBe('include');
          return Response.json({ data: [{ id: 'connection', name: 'Decision', model: 'model' }], total: 1 });
        }) as typeof fetch;
        const h = harness(undefined, hasActivationHook);
        dispose = setup(h.ctx as never); await settle();
        expect(calls).toEqual(['/api/v1/decision-connections?limit=50&offset=0']);
        const settings = h.root.querySelector('form')!;
        expect(settings.textContent).toContain('Decision (model)');
        expect(settings.textContent).toContain('Page 1 · Total 1');
        expect(h.requests.filter((r) => r.action === 'books')).toHaveLength(1);
        expect(h.root.textContent).toContain('Book');
        h.activate(); h.activate(); await settle();
        expect(calls).toHaveLength(1);
        expect(h.requests.filter((r) => r.action === 'books')).toHaveLength(1);
      } finally { dispose(); restore(); }
    });
  }
}

test('activation during the initial connection request neither aborts nor duplicates it, and pagination still works', async () => {
  const restore = installTestDOM(); let dispose = () => {};
  const calls: Array<{ url: string; signal: AbortSignal; resolve: (response: Response) => void }> = [];
  try {
    globalThis.fetch = ((url: string, init: RequestInit) => new Promise<Response>((resolve) => {
      calls.push({ url, signal: init.signal!, resolve });
    })) as typeof fetch;
    const h = harness(); dispose = setup(h.ctx as never); await settle();
    expect(calls).toHaveLength(1);
    h.activate(); h.activate(); await settle();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.signal.aborted).toBe(false);
    expect(buttons(h.root.querySelector('form')!, 'Next')[0]!.disabled).toBe(true);
    calls[0]!.resolve(Response.json({ data: [{ id: 'first', name: 'First connection', model: '' }], total: 51 }));
    await settle();
    expect(h.root.querySelector('form')!.textContent).toContain('Page 1 · Total 51');
    buttons(h.root.querySelector('form')!, 'Next')[0]!.click();
    expect(calls).toHaveLength(2);
    expect(calls[1]!.url).toBe('/api/v1/decision-connections?limit=50&offset=50');
    calls[1]!.resolve(Response.json({ data: [{ id: 'last', name: 'Last connection', model: '' }], total: 51 }));
    await settle();
    expect(h.root.querySelector('form')!.textContent).toContain('Page 2 · Total 51');
    expect(h.root.querySelector('form')!.textContent).toContain('Last connection');
    expect(buttons(h.root.querySelector('form')!, 'Next')[0]!.disabled).toBe(true);
    buttons(h.root.querySelector('form')!, 'Previous')[0]!.click();
    expect(calls[2]!.url).toBe('/api/v1/decision-connections?limit=50&offset=0');
    dispose();
    expect(calls[2]!.signal.aborted).toBe(true);
    calls[2]!.resolve(Response.json({ data: [], total: 0 })); await settle();
    expect(h.root.textContent).toBe('');
  } finally { dispose(); restore(); }
});

for (const language of ['en', 'ko'] as const) {
  test(`settings permission denial displays the administrator notice in ${language}`, async () => {
    const restore = installTestDOM(); let dispose = () => {};
    try {
      localStorage.setItem(HOST_LANGUAGE_KEY, language);
      const h = harness('settings-admin-only'); dispose = setup(h.ctx as never); await settle();
      h.root.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true })); await settle();
      const status = h.root.querySelectorAll('p').find((node) => node.className === 'dg-status');
      expect(status?.textContent).toBe(messages[language].settingsAdminOnly);
      expect(buttons(h.root, messages[language].save)).toHaveLength(1);
    } finally { dispose(); restore(); }
  });
}

test('drawer settings round trip, entry editor and current-chat scores work without floating UI', async () => {
  const restore = installTestDOM(); const previous = globalThis.fetch;
  let dispose = () => {};
  try {
    globalThis.fetch = (async () => Response.json({ data: [{ id: 'connection', name: 'Decision', model: 'model' }], total: 1 })) as unknown as typeof fetch;
    const h = harness(); dispose = setup(h.ctx as never); await settle();
    expect(h.title).toBe('Decision Gate');
    expect(h.requests.map((r) => r.action)).toEqual(['settings.get', 'books']);
    expect(document.body.textContent).toBe('');
    h.activate(); await settle();
    const connection = h.root.querySelectorAll('select').find((s) => s.textContent.includes('Default Decision connection'))!;
    connection.value = 'connection'; connection.dispatchEvent(new Event('change'));
    const form = h.root.querySelector('form')!; form.dispatchEvent(new Event('submit', { cancelable: true })); await settle();
    expect(h.requests.find((r) => r.action === 'settings.save').settings.connection_id).toBe('connection');
    const books = h.root.querySelectorAll('select').find((s) => s.textContent.includes('Choose a world book'))!;
    books.value = 'book'; books.dispatchEvent(new Event('change')); await settle();
    expect(h.root.textContent).toContain('0.812');
    const statement = h.root.querySelector('textarea')!; statement.value = 'The scene matches'; statement.dispatchEvent(new Event('input'));
    const threshold = h.root.querySelectorAll('input').find((input) => input.type === 'number' && input.attributes.get('aria-label') === 'Threshold')!;
    threshold.value = '1.2'; threshold.dispatchEvent(new Event('input')); threshold.dispatchEvent(new Event('change'));
    expect(threshold.value).toBe('1');
    h.root.querySelectorAll('form')[1]!.dispatchEvent(new Event('submit', { cancelable: true })); await settle();
    expect(h.requests.find((r) => r.action === 'entry.save').metadata).toEqual({ mode: 'trigger', statement: 'The scene matches', threshold: 1 });
    buttons(h.root, 'Remove gate')[0]!.click(); await settle();
    expect(h.requests.filter((r) => r.action === 'entry.save').at(-1).metadata).toBeNull();
    h.switchChat(); await settle(); expect(h.root.textContent).not.toContain('0.812');
    dispose(); expect(h.cleanup.sort()).toEqual(['activate', 'backend', 'chat', 'locale', 'tab']);
    expect(h.root.textContent).toBe('');
  } finally { globalThis.fetch = previous; restore(); }
});
test('drawer follows delayed host preference and manual override survives live locale events', async () => {
  const restore = installTestDOM(), clock = installTestClock(); let dispose = () => {};
  try {
    localStorage.setItem(HOST_LANGUAGE_KEY, 'en');
    const h = harness(); dispose = setup(h.ctx as never); await settle();
    h.locale(); clock.advance(0); localStorage.setItem(HOST_LANGUAGE_KEY, 'ko'); clock.advance(150);
    expect(h.title).toBe('판단 게이트');
    const language = h.root.querySelectorAll('select')[0]!;
    language.value = 'en'; language.dispatchEvent(new Event('change'));
    expect(h.title).toBe('Decision Gate');
    h.locale(); clock.advance(500); expect(h.title).toBe('Decision Gate');
    h.root.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true })); await settle();
    expect(h.requests.find((r) => r.action === 'settings.save').settings).toMatchObject({ ui_language: 'en', language: 'en' });
    h.locale(); dispose(); clock.advance(1000); expect(clock.pending).toBe(0);
  } finally { clock.restore(); restore(); }
});
test('older host without drawer registration is a clean no-op', () => {
  expect(() => setup({ ui: {} } as never)()).not.toThrow();
});
