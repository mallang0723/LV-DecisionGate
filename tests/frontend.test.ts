import { expect, test } from 'bun:test';
import { setup } from '../src/frontend';
import { installTestDOM, TestElement } from './dom';
import { installTestClock } from './clock';
import { normalizeSettings } from '../src/settings';
import { HOST_LANGUAGE_KEY, messages } from '../src/i18n';

const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
function harness(saveError?: string) {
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
        onActivate: (cb: () => void) => { activate = cb; return () => { cleanup.push('activate'); }; } };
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
    expect(h.requests.map((r) => r.action)).toEqual(['settings.get']);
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
