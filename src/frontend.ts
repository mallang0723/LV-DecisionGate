import type { SpindleFrontendContext } from 'lumiverse-spindle-types';
import { createBridge } from './bridge';
import { listConnections, type Connection } from './connections';
import { clampThreshold, PAGE_SIZE, type EntryMetadata, type EntrySummary, type Page, type Score } from './entry';
import { messages, resolveLanguage, translate, type MessageKey } from './i18n';
import { watchHostLanguage } from './language-events';
import { normalizeSettings, TIMEOUT_MAX, TIMEOUT_MIN, type GateSettings } from './settings';

const CSS = `
.dg-panel { padding:12px; display:flex; flex-direction:column; gap:14px; color:var(--lumiverse-text,inherit); max-width:100%; box-sizing:border-box; }
.dg-panel * { box-sizing:border-box; }
.dg-card { display:flex; flex-direction:column; gap:10px; border:1px solid var(--lumiverse-border,#7776); border-radius:8px; padding:10px; min-width:0; }
.dg-panel h2,.dg-panel h3,.dg-panel p { margin:0; overflow-wrap:anywhere; }
.dg-panel h2 { font-size:1.1em; } .dg-panel h3 { font-size:1em; }
.dg-field { display:flex; flex-direction:column; gap:4px; min-width:0; }
.dg-panel input:not([type=checkbox]),.dg-panel select,.dg-panel textarea { width:100%; min-width:0; font:inherit; color:inherit; background:var(--lumiverse-fill-subtle,#8882); border:1px solid var(--lumiverse-border,#7776); border-radius:5px; padding:6px; }
.dg-panel textarea { min-height:80px; resize:vertical; }
.dg-panel button { font:inherit; color:inherit; background:var(--lumiverse-fill-subtle,#8882); border:1px solid var(--lumiverse-border,#7776); border-radius:5px; min-height:36px; padding:6px 10px; cursor:pointer; }
.dg-panel button:disabled { opacity:.5; cursor:default; }
.dg-row { display:flex; gap:8px; align-items:center; flex-wrap:wrap; }
.dg-check { display:flex; gap:8px; align-items:flex-start; flex-wrap:nowrap; min-width:0; }
.dg-check input[type=checkbox] { flex:0 0 auto; margin:3px 0 0; }
.dg-check span { flex:1 1 auto; min-width:0; overflow-wrap:anywhere; }
.dg-muted { opacity:.8; font-size:.85em; overflow-wrap:anywhere; }
.dg-status { white-space:pre-wrap; overflow-wrap:anywhere; }
`;
function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, children: Array<Node | string> = []): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null) continue;
    if (key === 'class') node.className = String(value);
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2).toLowerCase(), value as EventListener);
    else if (key in node) (node as unknown as Record<string, unknown>)[key] = value;
    else node.setAttribute(key, String(value));
  }
  node.append(...children);
  return node;
}
type Draft = EntryMetadata;
export function setup(ctx: SpindleFrontendContext): () => void {
  if (typeof ctx.ui?.registerDrawerTab !== 'function') return () => {};
  const bridge = createBridge(ctx);
  let disposed = false;
  let settings = normalizeSettings({});
  let settingsLoaded = false;
  let settingsSaving = false;
  let language = resolveLanguage(settings.ui_language);
  const t = (key: MessageKey) => translate(language, key);
  let status: MessageKey | null = null;
  let connections: Page<Connection> = { data: [], total: 0 };
  let books: Page<{ id: string; name: string }> = { data: [], total: 0 };
  let entries: Page<EntrySummary> = { data: [], total: 0 };
  let connectionOffset = 0, bookOffset = 0, entryOffset = 0;
  let selectedBook = '';
  let selectedBookName = '';
  let entryLoading = false, bookLoading = false, connectionLoading = false;
  let entryEpoch = 0, bookEpoch = 0, connectionEpoch = 0, scoreEpoch = 0;
  let connectionAbort: AbortController | undefined;
  const drafts = new Map<string, Draft>();
  const saving = new Set<string>();
  let scores = new Map<string, Score>();
  const scoreLabels = new Map<string, HTMLElement>();
  const tab = ctx.ui.registerDrawerTab({
    id: 'decision-gate', title: t('title'), shortName: t('title'),
    description: `${messages.en.title} / ${messages.ko.title}`,
    keywords: ['Decision Gate', '판단 게이트', 'world book', '월드북'],
    iconSvg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 21V3h14v18M9 12l2 2 4-4"/></svg>',
  });
  const style = el('style', {}, [CSS]);
  const panel = el('div', { class: 'dg-panel' });
  tab.root.replaceChildren(style, panel);
  const button = (key: MessageKey, click: () => void, disabled = false) => el('button', { type: 'button', disabled, onClick: click }, [t(key)]);
  const field = (key: MessageKey, input: HTMLElement) => el('label', { class: 'dg-field' }, [t(key), input]);
  function select(value: string, options: Array<[string, string]>, change: (value: string) => void, disabled = false) {
    const input = el('select', { disabled }, options.map(([v, label]) => el('option', { value: v, selected: value === v }, [label])));
    input.value = value;
    input.addEventListener('change', () => change(input.value));
    return input;
  }
  function pager(offset: number, total: number, change: (offset: number) => void, disabled: boolean) {
    return el('div', { class: 'dg-row' }, [
      button('previous', () => change(Math.max(0, offset - PAGE_SIZE)), disabled || offset === 0),
      el('span', { class: 'dg-muted' }, [`${t('page')} ${Math.floor(offset / PAGE_SIZE) + 1} · ${t('total')} ${total}`]),
      button('next', () => change(offset + PAGE_SIZE), disabled || offset + PAGE_SIZE >= total),
    ]);
  }
  function updateLanguage() {
    const next = resolveLanguage(settings.ui_language);
    if (language === next) return;
    language = next;
    tab.setTitle(t('title')); tab.setShortName(t('title')); render();
  }
  function failed() { if (!disposed) { status = 'error'; render(); } }
  async function loadSettings() {
    try {
      settings = normalizeSettings(await bridge.request('settings.get'));
      if (disposed) return;
      settingsLoaded = true; updateLanguage(); render();
    } catch { failed(); }
  }
  async function loadConnections(offset = connectionOffset) {
    const epoch = ++connectionEpoch;
    connectionAbort?.abort(); connectionAbort = new AbortController();
    const controller = connectionAbort;
    const timer = setTimeout(() => controller.abort(), 15000);
    connectionLoading = true; render();
    try {
      const page = await listConnections(offset, controller.signal);
      if (disposed || epoch !== connectionEpoch) return;
      connections = page; connectionOffset = offset;
    } catch { if (epoch === connectionEpoch && !disposed) status = 'error'; }
    finally { clearTimeout(timer); if (epoch === connectionEpoch && !disposed) { connectionLoading = false; render(); } }
  }
  async function loadBooks(offset = bookOffset) {
    const epoch = ++bookEpoch;
    bookLoading = true; render();
    try {
      const page = await bridge.request<typeof books>('books', { offset });
      if (disposed || epoch !== bookEpoch) return;
      books = page; bookOffset = offset;
    } catch { if (epoch === bookEpoch) failed(); }
    finally { if (epoch === bookEpoch && !disposed) { bookLoading = false; render(); } }
  }
  async function loadEntries(offset = entryOffset) {
    const epoch = ++entryEpoch;
    const bookId = selectedBook;
    entryLoading = true; render();
    try {
      const page = await bridge.request<typeof entries>('entries', { bookId, offset });
      if (disposed || epoch !== entryEpoch) return;
      entries = page; entryOffset = offset; drafts.clear(); scores.clear();
      for (const entry of page.data) drafts.set(entry.id, { ...(entry.metadata ?? { mode: 'trigger', statement: '', threshold: 0.5 }) });
      void loadScores();
    } catch { if (epoch === entryEpoch) failed(); }
    finally { if (epoch === entryEpoch && !disposed) { entryLoading = false; render(); } }
  }
  async function loadScores() {
    const epoch = ++scoreEpoch;
    const chatId = ctx.getActiveChat?.().chatId ?? null;
    const version = entryEpoch;
    try {
      const result = await bridge.request<Score[]>('scores', { chatId, entryIds: entries.data.map((entry) => entry.id) });
      if (disposed || epoch !== scoreEpoch || version !== entryEpoch || chatId !== (ctx.getActiveChat?.().chatId ?? null)) return;
      scores = new Map(result.map((score) => [score.entryId, score]));
      // Update only score labels so a refresh never interrupts text editing.
      for (const entry of entries.data) {
        const label = scoreLabels.get(entry.id);
        if (label) label.textContent = scoreText(entry.id);
      }
    } catch { failed(); }
  }
  function scoreText(id: string) {
    const score = scores.get(id);
    return `${t('score')}: ${!score ? t('noScore') : score.score === null ? t('failedScore') : score.score.toFixed(3)}${score ? ` · ${new Date(score.at).toLocaleString(language)}` : ''}`;
  }
  async function saveSettings() {
    settingsSaving = true; status = 'pending'; render();
    try {
      settings = normalizeSettings(await bridge.request('settings.save', { settings }));
      if (!disposed) { status = 'saved'; updateLanguage(); }
    } catch (error) {
      if (!disposed) status = error instanceof Error && error.message === 'settings-admin-only' ? 'settingsAdminOnly' : 'error';
    }
    finally { settingsSaving = false; render(); }
  }
  async function saveEntry(entry: EntrySummary, remove: boolean) {
    const draft = drafts.get(entry.id)!;
    if (!remove && (!draft.statement.trim() || !Number.isFinite(draft.threshold))) { status = 'invalid'; render(); return; }
    const epoch = entryEpoch;
    saving.add(entry.id); status = 'pending'; render();
    try {
      const updated = await bridge.request<EntrySummary>('entry.save', {
        bookId: selectedBook, entryId: entry.id, metadata: remove ? null : { ...draft, threshold: clampThreshold(draft.threshold) },
      });
      if (disposed || epoch !== entryEpoch) return;
      entries.data = entries.data.map((old) => old.id === entry.id ? updated : old);
      drafts.set(entry.id, { ...(updated.metadata ?? { mode: 'trigger', statement: '', threshold: 0.5 }) });
      status = remove ? 'removed' : 'saved';
    } catch { if (!disposed) status = 'error'; }
    finally { saving.delete(entry.id); render(); }
  }
  function settingsCard() {
    const disabled = !settingsLoaded || settingsSaving;
    const card = el('fieldset', { class: 'dg-card', disabled }, [el('legend', {}, [t('settings')])]);
    card.append(el('p', { class: 'dg-muted' }, [t('settingsHint')]));
    const languageOptions: Array<[string, string]> = [['en', t('english')], ['ko', t('korean')]];
    card.append(field('uiLanguage', select(settings.ui_language, [['auto', t('auto')], ...languageOptions], (v) => { settings.ui_language = v as GateSettings['ui_language']; updateLanguage(); })));
    for (const [key, label] of [['enabled', 'enabled'], ['fail_open_require', 'failOpen'], ['log_decisions', 'logging']] as const) {
      const input = el('input', { type: 'checkbox', checked: settings[key], onChange: () => { settings[key] = input.checked; } });
      card.append(el('label', { class: 'dg-check' }, [input, el('span', {}, [t(label)])]));
    }
    const choices: Array<[string, string]> = [['', t('defaultConnection')], ...connections.data.map((c): [string, string] => [c.id, c.model ? `${c.name} (${c.model})` : c.name])];
    if (settings.connection_id && !connections.data.some((c) => c.id === settings.connection_id)) choices.push([settings.connection_id, t('unavailable')]);
    card.append(field('connection', select(settings.connection_id ?? '', choices, (v) => { settings.connection_id = v || null; })), pager(connectionOffset, connections.total, (n) => { void loadConnections(n); }, connectionLoading));
    for (const [key, label, min, max] of [['history_messages', 'history', 1, 50], ['timeout_ms', 'timeout', TIMEOUT_MIN, TIMEOUT_MAX]] as const) {
      const input = el('input', { type: 'number', min, max, step: 1, required: true, value: String(settings[key]), onInput: () => { settings[key] = input.valueAsNumber; } });
      card.append(field(label, input));
    }
    card.append(field('logLanguage', select(settings.language, languageOptions, (v) => { settings.language = v as GateSettings['language']; })));
    const form = el('form', { onSubmit: (event: Event) => { event.preventDefault(); void saveSettings(); } }, [card]);
    card.append(el('button', { type: 'submit' }, [t(settingsSaving ? 'pending' : 'save')]));
    return form;
  }
  function entryCard(entry: EntrySummary) {
    const draft = drafts.get(entry.id)!;
    const busy = saving.has(entry.id);
    const scoreLabel = el('p', { class: 'dg-muted' }, [scoreText(entry.id)]);
    scoreLabels.set(entry.id, scoreLabel);
    const card = el('fieldset', { class: 'dg-card', disabled: busy || entryLoading }, [
      el('legend', {}, [entry.comment || entry.id]),
      el('p', { class: 'dg-muted' }, [entry.disabled ? t('off') : t('on')]),
      el('p', { class: 'dg-muted' }, [`${t('keys')}: ${[...entry.key, ...entry.keysecondary].join(', ')}`]),
      scoreLabel,
    ]);
    card.append(field('mode', select(draft.mode, [['trigger', t('trigger')], ['require', t('require')]], (v) => { draft.mode = v as Draft['mode']; })));
    const statement = el('textarea', { value: draft.statement, required: true, onInput: () => { draft.statement = statement.value; } });
    card.append(field('statement', statement));
    const slider = el('input', { type: 'range', min: 0, max: 1, step: 0.01, value: String(draft.threshold), 'aria-label': t('threshold') });
    const number = el('input', { type: 'number', min: 0, max: 1, step: 'any', required: true, value: String(draft.threshold), 'aria-label': t('threshold') });
    slider.addEventListener('input', () => { draft.threshold = clampThreshold(slider.valueAsNumber); number.value = String(draft.threshold); });
    number.addEventListener('input', () => { draft.threshold = number.valueAsNumber; if (Number.isFinite(draft.threshold)) slider.value = String(clampThreshold(draft.threshold)); });
    number.addEventListener('change', () => { draft.threshold = clampThreshold(number.valueAsNumber); number.value = slider.value = String(draft.threshold); });
    card.append(field('threshold', el('div', { class: 'dg-row' }, [slider, number])), el('div', { class: 'dg-row' }, [
      el('button', { type: 'submit' }, [t(busy ? 'pending' : 'save')]),
      button('remove', () => { void saveEntry(entry, true); }, busy || !entry.configured),
    ]));
    return el('form', { onSubmit: (event: Event) => { event.preventDefault(); void saveEntry(entry, false); } }, [card]);
  }
  function render() {
    if (disposed) return;
    scoreLabels.clear();
    const editor = el('section', { class: 'dg-card' }, [el('h2', {}, [t('books')]), el('p', { class: 'dg-muted' }, [t('entryHint')])]);
    const bookOptions: Array<[string, string]> = [['', t('chooseBook')], ...books.data.map((b): [string, string] => [b.id, b.name])];
    if (selectedBook && !books.data.some((b) => b.id === selectedBook)) bookOptions.push([selectedBook, selectedBookName]);
    editor.append(select(selectedBook, bookOptions, (value) => {
      selectedBook = value; selectedBookName = books.data.find((b) => b.id === value)?.name ?? selectedBookName; ++entryEpoch; ++scoreEpoch; entries = { data: [], total: 0 }; drafts.clear(); scores.clear(); entryOffset = 0;
      if (value) void loadEntries(0); else { entryLoading = false; render(); }
    }, saving.size > 0), pager(bookOffset, books.total, (n) => { void loadBooks(n); }, bookLoading));
    if (bookLoading) editor.append(el('p', {}, [t('loading')]));
    if (selectedBook) {
      editor.append(el('h2', {}, [t('entries')]), button('refresh', () => { void loadEntries(); }, entryLoading || saving.size > 0), el('p', { class: 'dg-muted' }, [t('scoreHint')]), pager(entryOffset, entries.total, (n) => { void loadEntries(n); }, entryLoading || saving.size > 0));
      if (entryLoading) editor.append(el('p', {}, [t('loading')]));
      else if (!entries.data.length) editor.append(el('p', {}, [t('empty')]));
      for (const entry of entries.data) editor.append(entryCard(entry));
    }
    panel.lang = language;
    panel.replaceChildren(el('h2', {}, [t('title')]), el('p', { role: 'status', 'aria-live': 'polite', class: 'dg-status' }, [status ? t(status) : !settingsLoaded ? t('loading') : '']),
      button('refresh', () => { status = null; if (!settingsLoaded) void loadSettings(); void loadConnections(); void loadBooks(); void loadScores(); }, settingsSaving || saving.size > 0), settingsCard(), editor);
  }
  const offLanguage = watchHostLanguage(ctx.locale, updateLanguage);
  const offActivate = tab.onActivate?.(() => {
    scores.clear(); render(); void loadScores();
  });
  let offChat: (() => void) | undefined;
  try { offChat = ctx.state?.subscribe('chat.active', () => { ++scoreEpoch; scores.clear(); render(); void loadScores(); }); } catch { /* Older hosts: refresh/activation still resolves the active chat. */ }
  // Activation reports tab switches; an already-active drawer may never emit it.
  render(); void loadSettings(); void loadConnections(0); void loadBooks(0);
  return () => {
    disposed = true; connectionAbort?.abort(); offActivate?.(); offChat?.(); offLanguage(); bridge.dispose();
    tab.destroy(); style.remove(); panel.remove();
  };
}
