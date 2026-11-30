import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { normalizeSettings } from '../src/settings';

for (const scope of ['operator', 'user'] as const) {
  test(`built backend enforces ${scope} settings access and returns only safe errors`, async () => {
    let listener!: (raw: unknown, userId: string, sessionId: string) => void;
    let deliver!: (reply: any) => void;
    let saved = normalizeSettings({ connection_id: 'shared-connection' });
    let failWrite = false;
    const roles = new Map([['alice', 'admin'], ['bob', 'user']]);
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'spindle');
    const host = {
      storage: {
        getJson: async () => saved,
        setJson: async (_path: string, value: typeof saved) => {
          if (failWrite) throw new Error('private-storage-error');
          saved = value;
        },
      },
      users: { getRole: async (userId?: string) => {
        if (scope === 'user') return 'user';
        if (!userId) throw new Error('userId is required for operator-scoped extensions');
        return roles.get(userId);
      } },
      onFrontendMessage: (fn: typeof listener) => { listener = fn; },
      sendToFrontend: (reply: unknown, userId: string, options: unknown) => deliver({ reply, userId, options }),
      registerWorldInfoInterceptor: () => {},
      log: { info: () => {} },
    };
    let sequence = 0;
    function save(userId: string) {
      const requestId = `request-${++sequence}`;
      const response = new Promise<any>((resolve) => { deliver = resolve; });
      listener({ channel: 'decision-gate', requestId, action: 'settings.save',
        settings: { enabled: false }, userId: 'alice', role: 'admin' }, userId, 'session');
      return response.then((value) => {
        expect(value).toMatchObject({ userId, options: { frontendSessionId: 'session' }, reply: { requestId } });
        return value.reply;
      });
    }
    try {
      Object.defineProperty(globalThis, 'spindle', { configurable: true, value: host });
      const code = readFileSync(new URL('../dist/backend.js', import.meta.url), 'utf8');
      await import(`data:text/javascript;base64,${Buffer.from(`${code}\n// ${scope}`).toString('base64')}`);
      const reply = await save('bob');
      if (scope === 'operator') {
        expect(reply).toMatchObject({ ok: false, data: null, error: 'settings-admin-only' });
        expect(saved).toMatchObject({ enabled: true, connection_id: 'shared-connection' });
      } else {
        expect(reply).toMatchObject({ ok: true, data: { enabled: false } });
      }
      expect(await save('alice')).toMatchObject({ ok: true, data: { enabled: false } });
      failWrite = true;
      const failed = await save('alice');
      expect(failed).toMatchObject({ ok: false, data: null });
      expect(failed.error).toBeUndefined();
      expect(JSON.stringify(failed)).not.toContain('private-storage-error');
    } finally {
      if (previous) Object.defineProperty(globalThis, 'spindle', previous);
      else Reflect.deleteProperty(globalThis, 'spindle');
    }
  });
}
