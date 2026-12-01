// src/bridge.ts
function createBridge(ctx) {
  const prefix = Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) => n.toString(16)).join("-");
  let sequence = 0;
  let disposed = false;
  const pending = new Map;
  const off = ctx.onBackendMessage((raw) => {
    if (!raw || typeof raw !== "object")
      return;
    const r = raw;
    if (r.channel !== "decision-gate" || !r.requestId)
      return;
    const p = pending.get(r.requestId);
    if (!p)
      return;
    clearTimeout(p.timer);
    pending.delete(r.requestId);
    if (r.ok)
      p.resolve(r.data);
    else
      p.reject(new Error(r.error === "settings-admin-only" ? r.error : "request-failed"));
  });
  return {
    request(action, data = {}) {
      if (disposed || pending.size >= 100)
        return Promise.reject(new Error("unavailable"));
      const requestId = `${prefix}-${++sequence}`;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(requestId);
          reject(new Error("timeout"));
        }, 15000);
        pending.set(requestId, { resolve, reject, timer });
        try {
          ctx.sendToBackend({ ...data, channel: "decision-gate", requestId, action });
        } catch {
          clearTimeout(timer);
          pending.delete(requestId);
          reject(new Error("send-failed"));
        }
      });
    },
    dispose() {
      disposed = true;
      off();
      for (const p of pending.values()) {
        clearTimeout(p.timer);
        p.reject(new Error("disposed"));
      }
      pending.clear();
    }
  };
}

// src/entry.ts
function clampThreshold(value) {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0.5;
}
var PAGE_SIZE = 50;

// src/connections.ts
async function listConnections(offset, signal) {
  const response = await fetch(`/api/v1/decision-connections?limit=${PAGE_SIZE}&offset=${Math.max(0, Math.floor(offset))}`, {
    credentials: "include",
    cache: "no-store",
    headers: { Accept: "application/json" },
    signal
  });
  if (!response.ok)
    throw new Error("connections");
  const page = await response.json();
  if (!Array.isArray(page.data) || !Number.isFinite(page.total))
    throw new Error("connections");
  return { data: page.data.slice(0, PAGE_SIZE).map(({ id, name, model }) => ({ id, name, model })), total: page.total };
}

// src/i18n.ts
var decision = (failed) => (failure, scores, elapsed, usage) => `[decision-gate] ${failure ? `${failed}(${failure}) ` : ""}${scores} ${elapsed}ms${usage}`;
var LOG_MESSAGES = {
  en: {
    ready: "[decision-gate] ready",
    emptyScene: (count) => `[decision-gate] empty scene, call skipped (entries ${count})`,
    cacheHit: (count) => `[decision-gate] cache hit (entries ${count})`,
    internalError: (name) => `[decision-gate] internal error, passed through: ${name}`,
    decision: decision("failed")
  },
  ko: {
    ready: "[decision-gate] 준비됨",
    emptyScene: (count) => `[decision-gate] 빈 장면, 호출 생략 (항목 ${count}개)`,
    cacheHit: (count) => `[decision-gate] 캐시 적중 (항목 ${count}개)`,
    internalError: (name) => `[decision-gate] 내부 오류, 통과: ${name}`,
    decision: decision("실패")
  }
};
var HOST_LANGUAGE_KEY = "lumiverse-ui-language";
function readHostLanguage() {
  try {
    return globalThis.localStorage?.getItem(HOST_LANGUAGE_KEY) ?? null;
  } catch {
    return null;
  }
}
function resolveLanguage(setting, hostLanguage = readHostLanguage()) {
  return setting === "auto" ? hostLanguage === "ko" ? "ko" : "en" : setting;
}
var messages = {
  en: {
    title: "Decision Gate",
    settings: "Settings",
    enabled: "Enable gate",
    connection: "Decision connection",
    defaultConnection: "Default Decision connection",
    history: "Recent messages (1–50)",
    timeout: "Timeout (ms)",
    failOpen: "Keep require entries on evaluation failure",
    logging: "Log decisions",
    logLanguage: "Log language",
    uiLanguage: "Interface language",
    auto: "Auto",
    english: "English",
    korean: "한국어",
    save: "Save",
    saved: "Saved",
    loading: "Loading…",
    error: "Could not complete the request. Check permissions and retry.",
    settingsAdminOnly: "Only administrators can change shared settings.",
    books: "World books",
    chooseBook: "Choose a world book",
    entries: "Entries",
    keys: "Keys",
    on: "Enabled",
    off: "Disabled",
    mode: "Mode",
    trigger: "Trigger — activate when passing",
    require: "Require — block when failing",
    statement: "Condition statement",
    threshold: "Threshold",
    remove: "Remove gate",
    removed: "Gate removed",
    empty: "No items on this page.",
    previous: "Previous",
    next: "Next",
    refresh: "Refresh",
    score: "Last score in current chat",
    noScore: "Not evaluated",
    failedScore: "Evaluation failed",
    invalid: "Enter a nonempty condition and a finite threshold.",
    pending: "Saving…",
    unavailable: "Saved connection (not on this page)",
    scoreHint: "Refresh after evaluation to reload scores. Cleared when the extension restarts.",
    entryHint: "Attach the book to the chat or character and enable the entry in Lumiverse. Only gate metadata is edited here.",
    page: "Page",
    total: "Total",
    settingsHint: "Saved settings apply to the next evaluation. Operator installations share settings."
  },
  ko: {
    title: "판단 게이트",
    settings: "설정",
    enabled: "게이트 사용",
    connection: "Decision 연결",
    defaultConnection: "기본 Decision 연결",
    history: "최근 메시지 수 (1–50)",
    timeout: "제한 시간 (ms)",
    failOpen: "판단 실패 시 require 항목 유지",
    logging: "판단 로그 기록",
    logLanguage: "로그 언어",
    uiLanguage: "화면 언어",
    auto: "자동",
    english: "English",
    korean: "한국어",
    save: "저장",
    saved: "저장됨",
    loading: "불러오는 중…",
    error: "요청을 완료하지 못했습니다. 권한을 확인하고 다시 시도하세요.",
    settingsAdminOnly: "공유 설정은 관리자만 바꿀 수 있어요.",
    books: "월드북",
    chooseBook: "월드북 선택",
    entries: "항목",
    keys: "키워드",
    on: "활성",
    off: "비활성",
    mode: "모드",
    trigger: "Trigger — 통과 시 활성화",
    require: "Require — 실패 시 차단",
    statement: "판단 문장",
    threshold: "임계값",
    remove: "게이트 제거",
    removed: "게이트 제거됨",
    empty: "이 페이지에 항목이 없습니다.",
    previous: "이전",
    next: "다음",
    refresh: "새로 고침",
    score: "현재 채팅의 최근 점수",
    noScore: "판단 기록 없음",
    failedScore: "판단 실패",
    invalid: "비어 있지 않은 판단 문장과 유효한 임계값을 입력하세요.",
    pending: "저장 중…",
    unavailable: "저장된 연결 (현재 페이지에 없음)",
    scoreHint: "판단 후 새로 고침으로 점수를 불러오세요. 확장 재시작 시 초기화됩니다.",
    entryHint: "Lumiverse에서 월드북을 채팅이나 캐릭터에 연결하고 항목을 활성화하세요. 여기서는 게이트 메타데이터만 편집합니다.",
    page: "페이지",
    total: "전체",
    settingsHint: "저장한 설정은 다음 판단부터 적용됩니다. 운영자 설치는 설정을 공유합니다."
  }
};
function translate(language, key) {
  return messages[language][key];
}

// src/language-events.ts
function watchHostLanguage(locale, update) {
  let timers = [];
  let disposed = false;
  const cancelRetries = () => {
    timers.forEach(clearTimeout);
    timers = [];
  };
  const onLocale = () => {
    if (disposed)
      return;
    cancelRetries();
    const before = readHostLanguage();
    timers = [0, 150, 500].map((delay) => setTimeout(() => {
      if (disposed)
        return;
      update();
      if (readHostLanguage() !== before || delay === 500)
        cancelRetries();
    }, delay));
  };
  let offLocale;
  try {
    offLocale = locale?.subscribe?.(onLocale);
  } catch {}
  const onStorage = (event) => {
    if (event.key === HOST_LANGUAGE_KEY || event.key === null)
      update();
  };
  const onVisible = () => {
    if (document.visibilityState === "visible")
      update();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener("focus", update);
  window.addEventListener("languagechange", update);
  document.addEventListener("visibilitychange", onVisible);
  return () => {
    disposed = true;
    cancelRetries();
    offLocale?.();
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("focus", update);
    window.removeEventListener("languagechange", update);
    document.removeEventListener("visibilitychange", onVisible);
  };
}

// src/settings.ts
var DEFAULT_SETTINGS = {
  language: "en",
  ui_language: "auto",
  enabled: true,
  connection_id: null,
  history_messages: 6,
  timeout_ms: 6000,
  fail_open_require: false,
  log_decisions: true
};
var TIMEOUT_MIN = 500;
var TIMEOUT_MAX = 9500;
function int(v, def, min, max) {
  if (typeof v !== "number" || !Number.isFinite(v))
    return def;
  return Math.min(max, Math.max(min, Math.round(v)));
}
function normalizeSettings(raw) {
  const r = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const d = DEFAULT_SETTINGS;
  return {
    language: r.language === "ko" ? "ko" : d.language,
    ui_language: r.ui_language === "en" || r.ui_language === "ko" ? r.ui_language : "auto",
    enabled: typeof r.enabled === "boolean" ? r.enabled : d.enabled,
    connection_id: typeof r.connection_id === "string" && r.connection_id.trim() ? r.connection_id.trim() : null,
    history_messages: int(r.history_messages, d.history_messages, 1, 50),
    timeout_ms: int(r.timeout_ms, d.timeout_ms, TIMEOUT_MIN, TIMEOUT_MAX),
    fail_open_require: typeof r.fail_open_require === "boolean" ? r.fail_open_require : d.fail_open_require,
    log_decisions: typeof r.log_decisions === "boolean" ? r.log_decisions : d.log_decisions
  };
}

// src/frontend.ts
var CSS = `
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
function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null)
      continue;
    if (key === "class")
      node.className = String(value);
    else if (key.startsWith("on") && typeof value === "function")
      node.addEventListener(key.slice(2).toLowerCase(), value);
    else if (key in node)
      node[key] = value;
    else
      node.setAttribute(key, String(value));
  }
  node.append(...children);
  return node;
}
function setup(ctx) {
  if (typeof ctx.ui?.registerDrawerTab !== "function")
    return () => {};
  const bridge = createBridge(ctx);
  let disposed = false;
  let settings = normalizeSettings({});
  let settingsLoaded = false;
  let settingsSaving = false;
  let language = resolveLanguage(settings.ui_language);
  const t = (key) => translate(language, key);
  let status = null;
  let connections = { data: [], total: 0 };
  let books = { data: [], total: 0 };
  let entries = { data: [], total: 0 };
  let connectionOffset = 0, bookOffset = 0, entryOffset = 0;
  let selectedBook = "";
  let selectedBookName = "";
  let entryLoading = false, bookLoading = false, connectionLoading = false;
  let entryEpoch = 0, bookEpoch = 0, connectionEpoch = 0, scoreEpoch = 0;
  let connectionAbort;
  const drafts = new Map;
  const saving = new Set;
  let scores = new Map;
  const scoreLabels = new Map;
  const tab = ctx.ui.registerDrawerTab({
    id: "decision-gate",
    title: t("title"),
    shortName: t("title"),
    description: `${messages.en.title} / ${messages.ko.title}`,
    keywords: ["Decision Gate", "판단 게이트", "world book", "월드북"],
    iconSvg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 21V3h14v18M9 12l2 2 4-4"/></svg>'
  });
  const style = el("style", {}, [CSS]);
  const panel = el("div", { class: "dg-panel" });
  tab.root.replaceChildren(style, panel);
  const button = (key, click, disabled = false) => el("button", { type: "button", disabled, onClick: click }, [t(key)]);
  const field = (key, input) => el("label", { class: "dg-field" }, [t(key), input]);
  function select(value, options, change, disabled = false) {
    const input = el("select", { disabled }, options.map(([v, label]) => el("option", { value: v, selected: value === v }, [label])));
    input.value = value;
    input.addEventListener("change", () => change(input.value));
    return input;
  }
  function pager(offset, total, change, disabled) {
    return el("div", { class: "dg-row" }, [
      button("previous", () => change(Math.max(0, offset - PAGE_SIZE)), disabled || offset === 0),
      el("span", { class: "dg-muted" }, [`${t("page")} ${Math.floor(offset / PAGE_SIZE) + 1} · ${t("total")} ${total}`]),
      button("next", () => change(offset + PAGE_SIZE), disabled || offset + PAGE_SIZE >= total)
    ]);
  }
  function updateLanguage() {
    const next = resolveLanguage(settings.ui_language);
    if (language === next)
      return;
    language = next;
    tab.setTitle(t("title"));
    tab.setShortName(t("title"));
    render();
  }
  function failed() {
    if (!disposed) {
      status = "error";
      render();
    }
  }
  async function loadSettings() {
    try {
      settings = normalizeSettings(await bridge.request("settings.get"));
      if (disposed)
        return;
      settingsLoaded = true;
      updateLanguage();
      render();
    } catch {
      failed();
    }
  }
  async function loadConnections(offset = connectionOffset) {
    const epoch = ++connectionEpoch;
    connectionAbort?.abort();
    connectionAbort = new AbortController;
    const controller = connectionAbort;
    const timer = setTimeout(() => controller.abort(), 15000);
    connectionLoading = true;
    render();
    try {
      const page = await listConnections(offset, controller.signal);
      if (disposed || epoch !== connectionEpoch)
        return;
      connections = page;
      connectionOffset = offset;
    } catch {
      if (epoch === connectionEpoch && !disposed)
        status = "error";
    } finally {
      clearTimeout(timer);
      if (epoch === connectionEpoch && !disposed) {
        connectionLoading = false;
        render();
      }
    }
  }
  async function loadBooks(offset = bookOffset) {
    const epoch = ++bookEpoch;
    bookLoading = true;
    render();
    try {
      const page = await bridge.request("books", { offset });
      if (disposed || epoch !== bookEpoch)
        return;
      books = page;
      bookOffset = offset;
    } catch {
      if (epoch === bookEpoch)
        failed();
    } finally {
      if (epoch === bookEpoch && !disposed) {
        bookLoading = false;
        render();
      }
    }
  }
  async function loadEntries(offset = entryOffset) {
    const epoch = ++entryEpoch;
    const bookId = selectedBook;
    entryLoading = true;
    render();
    try {
      const page = await bridge.request("entries", { bookId, offset });
      if (disposed || epoch !== entryEpoch)
        return;
      entries = page;
      entryOffset = offset;
      drafts.clear();
      scores.clear();
      for (const entry of page.data)
        drafts.set(entry.id, { ...entry.metadata ?? { mode: "trigger", statement: "", threshold: 0.5 } });
      loadScores();
    } catch {
      if (epoch === entryEpoch)
        failed();
    } finally {
      if (epoch === entryEpoch && !disposed) {
        entryLoading = false;
        render();
      }
    }
  }
  async function loadScores() {
    const epoch = ++scoreEpoch;
    const chatId = ctx.getActiveChat?.().chatId ?? null;
    const version = entryEpoch;
    try {
      const result = await bridge.request("scores", { chatId, entryIds: entries.data.map((entry) => entry.id) });
      if (disposed || epoch !== scoreEpoch || version !== entryEpoch || chatId !== (ctx.getActiveChat?.().chatId ?? null))
        return;
      scores = new Map(result.map((score) => [score.entryId, score]));
      for (const entry of entries.data) {
        const label = scoreLabels.get(entry.id);
        if (label)
          label.textContent = scoreText(entry.id);
      }
    } catch {
      failed();
    }
  }
  function scoreText(id) {
    const score = scores.get(id);
    return `${t("score")}: ${!score ? t("noScore") : score.score === null ? t("failedScore") : score.score.toFixed(3)}${score ? ` · ${new Date(score.at).toLocaleString(language)}` : ""}`;
  }
  async function saveSettings() {
    settingsSaving = true;
    status = "pending";
    render();
    try {
      settings = normalizeSettings(await bridge.request("settings.save", { settings }));
      if (!disposed) {
        status = "saved";
        updateLanguage();
      }
    } catch (error) {
      if (!disposed)
        status = error instanceof Error && error.message === "settings-admin-only" ? "settingsAdminOnly" : "error";
    } finally {
      settingsSaving = false;
      render();
    }
  }
  async function saveEntry(entry, remove) {
    const draft = drafts.get(entry.id);
    if (!remove && (!draft.statement.trim() || !Number.isFinite(draft.threshold))) {
      status = "invalid";
      render();
      return;
    }
    const epoch = entryEpoch;
    saving.add(entry.id);
    status = "pending";
    render();
    try {
      const updated = await bridge.request("entry.save", {
        bookId: selectedBook,
        entryId: entry.id,
        metadata: remove ? null : { ...draft, threshold: clampThreshold(draft.threshold) }
      });
      if (disposed || epoch !== entryEpoch)
        return;
      entries.data = entries.data.map((old) => old.id === entry.id ? updated : old);
      drafts.set(entry.id, { ...updated.metadata ?? { mode: "trigger", statement: "", threshold: 0.5 } });
      status = remove ? "removed" : "saved";
    } catch {
      if (!disposed)
        status = "error";
    } finally {
      saving.delete(entry.id);
      render();
    }
  }
  function settingsCard() {
    const disabled = !settingsLoaded || settingsSaving;
    const card = el("fieldset", { class: "dg-card", disabled }, [el("legend", {}, [t("settings")])]);
    card.append(el("p", { class: "dg-muted" }, [t("settingsHint")]));
    const languageOptions = [["en", t("english")], ["ko", t("korean")]];
    card.append(field("uiLanguage", select(settings.ui_language, [["auto", t("auto")], ...languageOptions], (v) => {
      settings.ui_language = v;
      updateLanguage();
    })));
    for (const [key, label] of [["enabled", "enabled"], ["fail_open_require", "failOpen"], ["log_decisions", "logging"]]) {
      const input = el("input", { type: "checkbox", checked: settings[key], onChange: () => {
        settings[key] = input.checked;
      } });
      card.append(el("label", { class: "dg-check" }, [input, el("span", {}, [t(label)])]));
    }
    const choices = [["", t("defaultConnection")], ...connections.data.map((c) => [c.id, c.model ? `${c.name} (${c.model})` : c.name])];
    if (settings.connection_id && !connections.data.some((c) => c.id === settings.connection_id))
      choices.push([settings.connection_id, t("unavailable")]);
    card.append(field("connection", select(settings.connection_id ?? "", choices, (v) => {
      settings.connection_id = v || null;
    })), pager(connectionOffset, connections.total, (n) => {
      loadConnections(n);
    }, connectionLoading));
    for (const [key, label, min, max] of [["history_messages", "history", 1, 50], ["timeout_ms", "timeout", TIMEOUT_MIN, TIMEOUT_MAX]]) {
      const input = el("input", { type: "number", min, max, step: 1, required: true, value: String(settings[key]), onInput: () => {
        settings[key] = input.valueAsNumber;
      } });
      card.append(field(label, input));
    }
    card.append(field("logLanguage", select(settings.language, languageOptions, (v) => {
      settings.language = v;
    })));
    const form = el("form", { onSubmit: (event) => {
      event.preventDefault();
      saveSettings();
    } }, [card]);
    card.append(el("button", { type: "submit" }, [t(settingsSaving ? "pending" : "save")]));
    return form;
  }
  function entryCard(entry) {
    const draft = drafts.get(entry.id);
    const busy = saving.has(entry.id);
    const scoreLabel = el("p", { class: "dg-muted" }, [scoreText(entry.id)]);
    scoreLabels.set(entry.id, scoreLabel);
    const card = el("fieldset", { class: "dg-card", disabled: busy || entryLoading }, [
      el("legend", {}, [entry.comment || entry.id]),
      el("p", { class: "dg-muted" }, [entry.disabled ? t("off") : t("on")]),
      el("p", { class: "dg-muted" }, [`${t("keys")}: ${[...entry.key, ...entry.keysecondary].join(", ")}`]),
      scoreLabel
    ]);
    card.append(field("mode", select(draft.mode, [["trigger", t("trigger")], ["require", t("require")]], (v) => {
      draft.mode = v;
    })));
    const statement = el("textarea", { value: draft.statement, required: true, onInput: () => {
      draft.statement = statement.value;
    } });
    card.append(field("statement", statement));
    const slider = el("input", { type: "range", min: 0, max: 1, step: 0.01, value: String(draft.threshold), "aria-label": t("threshold") });
    const number = el("input", { type: "number", min: 0, max: 1, step: "any", required: true, value: String(draft.threshold), "aria-label": t("threshold") });
    slider.addEventListener("input", () => {
      draft.threshold = clampThreshold(slider.valueAsNumber);
      number.value = String(draft.threshold);
    });
    number.addEventListener("input", () => {
      draft.threshold = number.valueAsNumber;
      if (Number.isFinite(draft.threshold))
        slider.value = String(clampThreshold(draft.threshold));
    });
    number.addEventListener("change", () => {
      draft.threshold = clampThreshold(number.valueAsNumber);
      number.value = slider.value = String(draft.threshold);
    });
    card.append(field("threshold", el("div", { class: "dg-row" }, [slider, number])), el("div", { class: "dg-row" }, [
      el("button", { type: "submit" }, [t(busy ? "pending" : "save")]),
      button("remove", () => {
        saveEntry(entry, true);
      }, busy || !entry.configured)
    ]));
    return el("form", { onSubmit: (event) => {
      event.preventDefault();
      saveEntry(entry, false);
    } }, [card]);
  }
  function render() {
    if (disposed)
      return;
    scoreLabels.clear();
    const editor = el("section", { class: "dg-card" }, [el("h2", {}, [t("books")]), el("p", { class: "dg-muted" }, [t("entryHint")])]);
    const bookOptions = [["", t("chooseBook")], ...books.data.map((b) => [b.id, b.name])];
    if (selectedBook && !books.data.some((b) => b.id === selectedBook))
      bookOptions.push([selectedBook, selectedBookName]);
    editor.append(select(selectedBook, bookOptions, (value) => {
      selectedBook = value;
      selectedBookName = books.data.find((b) => b.id === value)?.name ?? selectedBookName;
      ++entryEpoch;
      ++scoreEpoch;
      entries = { data: [], total: 0 };
      drafts.clear();
      scores.clear();
      entryOffset = 0;
      if (value)
        loadEntries(0);
      else {
        entryLoading = false;
        render();
      }
    }, saving.size > 0), pager(bookOffset, books.total, (n) => {
      loadBooks(n);
    }, bookLoading));
    if (bookLoading)
      editor.append(el("p", {}, [t("loading")]));
    if (selectedBook) {
      editor.append(el("h2", {}, [t("entries")]), button("refresh", () => {
        loadEntries();
      }, entryLoading || saving.size > 0), el("p", { class: "dg-muted" }, [t("scoreHint")]), pager(entryOffset, entries.total, (n) => {
        loadEntries(n);
      }, entryLoading || saving.size > 0));
      if (entryLoading)
        editor.append(el("p", {}, [t("loading")]));
      else if (!entries.data.length)
        editor.append(el("p", {}, [t("empty")]));
      for (const entry of entries.data)
        editor.append(entryCard(entry));
    }
    panel.lang = language;
    panel.replaceChildren(el("h2", {}, [t("title")]), el("p", { role: "status", "aria-live": "polite", class: "dg-status" }, [status ? t(status) : !settingsLoaded ? t("loading") : ""]), button("refresh", () => {
      status = null;
      if (!settingsLoaded)
        loadSettings();
      loadConnections();
      loadBooks();
      loadScores();
    }, settingsSaving || saving.size > 0), settingsCard(), editor);
  }
  const offLanguage = watchHostLanguage(ctx.locale, updateLanguage);
  const offActivate = tab.onActivate?.(() => {
    scores.clear();
    render();
    loadScores();
  });
  let offChat;
  try {
    offChat = ctx.state?.subscribe("chat.active", () => {
      ++scoreEpoch;
      scores.clear();
      render();
      loadScores();
    });
  } catch {}
  render();
  loadSettings();
  loadConnections(0);
  loadBooks(0);
  return () => {
    disposed = true;
    connectionAbort?.abort();
    offActivate?.();
    offChat?.();
    offLanguage();
    bridge.dispose();
    tab.destroy();
    style.remove();
    panel.remove();
  };
}
export {
  setup
};
