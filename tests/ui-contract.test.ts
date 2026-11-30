import { expect, test } from 'bun:test';
import { messages, resolveLanguage } from '../src/i18n';
import { createBridge } from '../src/bridge';
import { listConnections } from '../src/connections';
import { readFileSync } from 'node:fs';

test('English/Korean key coverage and exact Auto/manual precedence', () => {
  expect(Object.keys(messages.en).sort()).toEqual(Object.keys(messages.ko).sort());
  for (const table of Object.values(messages)) for (const value of Object.values(table)) expect(value.length).toBeGreaterThan(0);
  expect(resolveLanguage('auto', 'ko')).toBe('ko');
  for (const lang of ['en', 'ja', 'ko-KR', null, '']) expect(resolveLanguage('auto', lang)).toBe('en');
  expect(resolveLanguage('en', 'ko')).toBe('en'); expect(resolveLanguage('ko', 'en')).toBe('ko');
});
test('frontend module graph has no secure-context-only UUID calls', () => {
  for (const file of ['frontend', 'bridge', 'connections', 'entry', 'settings', 'i18n', 'language-events']) {
    expect(readFileSync(new URL(`../src/${file}.ts`, import.meta.url), 'utf8')).not.toContain('randomUUID');
  }
  expect(readFileSync(new URL('../dist/frontend.js', import.meta.url), 'utf8')).not.toContain('randomUUID');
});
test('bridge correlates replies, rejects errors, and tears down pending work', async () => {
  let listener: (data: unknown) => void = () => {};
  let off = false;
  const sent: any[] = [];
  const bridge = createBridge({ onBackendMessage: (fn) => { listener = fn; return () => { off = true; }; }, sendToBackend: (data) => { sent.push(data); } });
  const first = bridge.request('settings.get');
  const second = bridge.request('books');
  listener({ ...sent[1], ok: true, data: 'second' });
  listener({ ...sent[0], ok: true, data: 'first' });
  expect(await first).toBe('first'); expect(await second).toBe('second');
  const failure = bridge.request('entries');
  listener({ ...sent[2], ok: false }); await expect(failure).rejects.toThrow();
  const pending = bridge.request('scores'); bridge.dispose();
  await expect(pending).rejects.toThrow('disposed'); expect(off).toBe(true);
  await expect(bridge.request('books')).rejects.toThrow();
});
test('connection REST request is bounded and returns only display fields', async () => {
  const previous = globalThis.fetch;
  try {
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      expect(url).toBe('/api/v1/decision-connections?limit=50&offset=50');
      expect(init.credentials).toBe('include'); expect(init.signal).toBeDefined();
      return Response.json({ data: [{ id: 'connection', name: 'Decision', model: 'model', api_key: 'omitted' }], total: 51 });
    }) as typeof fetch;
    expect(await listConnections(50, new AbortController().signal)).toEqual({ data: [{ id: 'connection', name: 'Decision', model: 'model' }], total: 51 });
  } finally { globalThis.fetch = previous; }
});
