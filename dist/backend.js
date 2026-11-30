// @bun
// src/state.ts
var MAX_PER_MESSAGE = 1500;
var MAX_TOTAL = 8000;
var WI_EXCLUDE_BLOCK = /<([A-Za-z][\w:-]*)\b[^>]*\swi-exclude(?=[\s=>/])[^>]*>[\s\S]*?<\/\1\s*>/gi;
var DETAILS_BLOCK = /<details\b[^>]*>[\s\S]*?<\/details\s*>/gi;
function stripExcluded(text) {
  return text.replace(WI_EXCLUDE_BLOCK, "").replace(DETAILS_BLOCK, "").replace(/\n{3,}/g, `

`).trim();
}
function buildState(messages, n) {
  const picked = messages.filter((m) => !m.is_greeting).slice(-Math.max(1, n));
  const lines = [];
  let total = 0;
  for (let i = picked.length - 1;i >= 0; i--) {
    const m = picked[i];
    let body = stripExcluded(String(m.content ?? ""));
    if (!body)
      continue;
    if (body.length > MAX_PER_MESSAGE)
      body = body.slice(body.length - MAX_PER_MESSAGE);
    let line = `${m.role}: ${body}`;
    const remain = MAX_TOTAL - total;
    if (remain <= 0)
      break;
    if (line.length > remain) {
      if (remain < 200)
        break;
      line = line.slice(line.length - remain);
    }
    lines.unshift(line);
    total += line.length + 1;
  }
  return lines.join(`
`);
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
    ready: "[decision-gate] \uC900\uBE44\uB428",
    emptyScene: (count) => `[decision-gate] \uBE48 \uC7A5\uBA74, \uD638\uCD9C \uC0DD\uB7B5 (\uD56D\uBAA9 ${count}\uAC1C)`,
    cacheHit: (count) => `[decision-gate] \uCE90\uC2DC \uC801\uC911 (\uD56D\uBAA9 ${count}\uAC1C)`,
    internalError: (name) => `[decision-gate] \uB0B4\uBD80 \uC624\uB958, \uD1B5\uACFC: ${name}`,
    decision: decision("\uC2E4\uD328")
  }
};

// src/entry.ts
var NAMESPACES = ["decision_gate", "decision_gate_lv"];
function clampThreshold(value) {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0.5;
}
function normalizeMetadata(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    return null;
  const r = raw;
  if (r.mode !== "trigger" && r.mode !== "require" || typeof r.statement !== "string" || !r.statement.trim())
    return null;
  return { mode: r.mode, statement: r.statement.trim(), threshold: clampThreshold(r.threshold) };
}
function readMetadata(extensions = {}) {
  for (const ns of NAMESPACES) {
    if (extensions[ns] && typeof extensions[ns] === "object")
      return normalizeMetadata(extensions[ns]);
  }
  return null;
}
var PAGE_SIZE = 50;
// src/gate.ts
function parseEntryConfig(e) {
  if (e.disabled)
    return null;
  const config = readMetadata(e.extensions);
  return config ? { id: e.id, name: String(e.comment ?? e.id), ...config } : null;
}
function hashText(s) {
  return Bun.hash(s).toString(36);
}
function cacheKey(chatId, state, configs, s) {
  const cfg = configs.map((c) => [c.id, c.mode, c.statement, c.threshold]);
  const sh = [s.connection_id, s.history_messages, s.fail_open_require];
  return [chatId, hashText(state), hashText(JSON.stringify([cfg, sh]))].join("|");
}
function scoreOf(answer) {
  if (!answer || typeof answer !== "object")
    return null;
  const n = answer.noul;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
}
function buildQuestions(configs) {
  const q = {};
  for (const c of configs)
    q[c.id] = { type: "noul", instructions: c.statement };
  return q;
}
function decide(configs, answers, failOpenRequire) {
  const forced = [];
  const disabled = [];
  const scores = {};
  for (const c of configs) {
    const score = answers ? scoreOf(answers[c.id]) : null;
    scores[c.id] = score;
    if (score === null) {
      if (c.mode === "require" && !failOpenRequire)
        disabled.push(c.id);
      continue;
    }
    const yes = score >= c.threshold;
    if (c.mode === "trigger" && yes)
      forced.push(c.id);
    if (c.mode === "require" && !yes)
      disabled.push(c.id);
  }
  const result = {};
  if (forced.length)
    result.forced = forced;
  if (disabled.length)
    result.disabled = disabled;
  return { result, scores };
}

class TimeoutError extends Error {
}
function createGate(deps) {
  const cache = new Map;
  const CACHE_MAX = 50;
  const now = deps.now ?? Date.now;
  let evaluateCalls = 0;
  async function handler(ctx) {
    if (ctx.purpose === "query")
      return;
    const configs = ctx.entries.map(parseEntryConfig).filter((c) => c !== null);
    if (configs.length === 0)
      return;
    const settings = normalizeSettings(await deps.getSettings());
    const messages = LOG_MESSAGES[settings.language];
    if (!settings.enabled)
      return;
    const state = buildState(ctx.messages, settings.history_messages);
    if (!state) {
      const { result } = decide(configs, null, settings.fail_open_require);
      if (settings.log_decisions)
        deps.log?.(messages.emptyScene(configs.length));
      return result;
    }
    const key = JSON.stringify([ctx.userId ?? "", cacheKey(ctx.chatId, state, configs, settings)]);
    const hit = cache.get(key);
    if (hit) {
      cache.delete(key);
      cache.set(key, hit);
      if (settings.log_decisions)
        deps.log?.(messages.cacheHit(configs.length));
      return hit;
    }
    const started = now();
    let answers = null;
    let failure = "";
    let usageNote = "";
    const ac = new AbortController;
    let timer;
    const onCtxAbort = () => ac.abort();
    try {
      if (ctx.signal) {
        if (ctx.signal.aborted)
          ac.abort();
        else
          ctx.signal.addEventListener("abort", onCtxAbort, { once: true });
      }
      const aborted = new Promise((_, reject) => {
        timer = setTimeout(() => {
          ac.abort();
          reject(new TimeoutError("timeout"));
        }, settings.timeout_ms);
        ac.signal.addEventListener("abort", () => reject(new TimeoutError("aborted")), { once: true });
      });
      aborted.catch(() => {});
      evaluateCalls++;
      const res = await Promise.race([
        deps.evaluate({
          ...settings.connection_id ? { connection_id: settings.connection_id } : {},
          state,
          questions: buildQuestions(configs),
          ...ctx.userId ? { userId: ctx.userId } : {}
        }, { signal: ac.signal }),
        aborted
      ]);
      answers = res && typeof res === "object" && res.answers && typeof res.answers === "object" ? res.answers : null;
      if (!answers)
        failure = "bad-response";
      const u = res && typeof res === "object" ? res.usage : undefined;
      if (u && typeof u === "object") {
        const f = (v) => typeof v === "number" && Number.isFinite(v) ? String(v) : null;
        const bits = [["in", f(u.input_tokens)], ["out", f(u.output_tokens)], ["cost", f(u.cost)]].filter(([, v]) => v !== null).map(([k, v]) => `${k}=${v}`);
        if (bits.length)
          usageNote = ` ${bits.join(" ")}`;
      }
    } catch (err) {
      failure = err instanceof TimeoutError ? "timeout" : "error";
    } finally {
      if (timer)
        clearTimeout(timer);
      ctx.signal?.removeEventListener("abort", onCtxAbort);
    }
    const elapsed = now() - started;
    const { result, scores } = decide(configs, answers, settings.fail_open_require);
    deps.onScores?.(ctx, scores, now());
    if (settings.log_decisions) {
      const parts = configs.map((c) => `"${c.name}"=${scores[c.id] === null ? "n/a" : scores[c.id].toFixed(2)}`);
      deps.log?.(messages.decision(failure, parts.join(" "), elapsed, usageNote));
    }
    if (!failure) {
      cache.set(key, result);
      if (cache.size > CACHE_MAX)
        cache.delete(cache.keys().next().value);
    }
    return result;
  }
  return { handler, cacheSize: () => cache.size, evaluateCalls: () => evaluateCalls };
}

// src/scores.ts
class LastScores {
  limit;
  rows = new Map;
  constructor(limit = 500) {
    this.limit = limit;
  }
  record(userId, chatId, scores, at = Date.now()) {
    for (const [entryId, score] of Object.entries(scores)) {
      const key = JSON.stringify([userId, chatId, entryId]);
      this.rows.delete(key);
      this.rows.set(key, { userId, chatId, entryId, score, at });
      if (this.rows.size > this.limit)
        this.rows.delete(this.rows.keys().next().value);
    }
  }
  get(userId, chatId, entryIds) {
    return entryIds.slice(0, 50).flatMap((entryId) => {
      const row = this.rows.get(JSON.stringify([userId, chatId, entryId]));
      return row ? [{ entryId, score: row.score, at: row.at }] : [];
    });
  }
  get size() {
    return this.rows.size;
  }
}

// src/service.ts
var SETTINGS_PATH = "settings.json";

class SettingsAdminRequiredError extends Error {
  constructor() {
    super("settings-admin-only");
  }
}
var id = (v) => {
  if (typeof v !== "string" || !v || v.length > 256)
    throw new Error("invalid-id");
  return v;
};
var offset = (v) => typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : 0;
function summarizeEntry(entry) {
  const extensions = entry.extensions ?? {};
  return {
    id: entry.id,
    comment: entry.comment ?? "",
    key: entry.key ?? [],
    keysecondary: entry.keysecondary ?? [],
    disabled: !!entry.disabled,
    metadata: readMetadata(extensions),
    configured: NAMESPACES.some((ns) => extensions[ns] != null)
  };
}
function createService(host, scores = new LastScores) {
  async function canSaveSettings(userId) {
    if (typeof host.users?.getRole !== "function")
      return false;
    try {
      const role = await host.users.getRole();
      if (["owner", "operator", "admin", "user"].includes(role))
        return true;
    } catch {}
    try {
      const role = await host.users.getRole(userId);
      return role === "owner" || role === "operator" || role === "admin";
    } catch {
      return false;
    }
  }
  async function getSettings() {
    try {
      return normalizeSettings(await host.storage.getJson(SETTINGS_PATH, { fallback: {} }));
    } catch {
      return normalizeSettings({});
    }
  }
  let writes = Promise.resolve();
  function write(fn) {
    const next = writes.then(fn);
    writes = next.catch(() => {});
    return next;
  }
  async function handle(raw, userId) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw) || !userId)
      throw new Error("invalid-request");
    const r = raw;
    switch (r.action) {
      case "settings.get":
        return getSettings();
      case "settings.save":
        return write(async () => {
          if (!await canSaveSettings(userId))
            throw new SettingsAdminRequiredError;
          const settings = normalizeSettings(r.settings);
          await host.storage.setJson(SETTINGS_PATH, settings);
          return settings;
        });
      case "books": {
        const page = await host.world_books.list({ limit: PAGE_SIZE, offset: offset(r.offset), userId });
        return { data: page.data.slice(0, PAGE_SIZE).map((b) => ({ id: b.id, name: b.name })), total: page.total };
      }
      case "entries": {
        const page = await host.world_books.entries.list(id(r.bookId), { limit: PAGE_SIZE, offset: offset(r.offset), userId });
        return { data: page.data.slice(0, PAGE_SIZE).map(summarizeEntry), total: page.total };
      }
      case "entry.save":
        return write(async () => {
          const entries = host.world_books.entries;
          if (typeof entries.setExtension !== "function")
            throw new Error("unsupported");
          const entryId = id(r.entryId);
          const current = await entries.get(entryId, userId);
          if (!current || current.world_book_id !== id(r.bookId))
            throw new Error("missing-entry");
          const metadata = r.metadata === null ? null : normalizeMetadata(r.metadata);
          if (r.metadata !== null && !metadata)
            throw new Error("invalid-metadata");
          if (metadata === null && current.extensions?.decision_gate_lv != null) {
            await entries.setExtension(entryId, "decision_gate_lv", null, userId);
          }
          await entries.setExtension(entryId, "decision_gate", metadata, userId);
          const updated = await entries.get(entryId, userId);
          if (!updated)
            throw new Error("missing-entry");
          return summarizeEntry(updated);
        });
      case "scores": {
        const ids = Array.isArray(r.entryIds) ? r.entryIds.slice(0, PAGE_SIZE).map(id) : [];
        return r.chatId ? scores.get(userId, id(r.chatId), ids) : [];
      }
      default:
        throw new Error("unknown-action");
    }
  }
  return { getSettings, handle };
}

// src/backend.ts
var scores = new LastScores;
var service = createService(spindle, scores);
var getSettings = service.getSettings;
spindle.onFrontendMessage?.((raw, userId, frontendSessionId) => {
  if (!raw || typeof raw !== "object")
    return;
  const message = raw;
  if (message.channel !== "decision-gate" || typeof message.requestId !== "string" || message.requestId.length > 128)
    return;
  const reply = (data, ok, error) => spindle.sendToFrontend({
    channel: "decision-gate",
    requestId: message.requestId,
    ok,
    data,
    error
  }, userId, { frontendSessionId });
  service.handle(raw, userId).then((data) => reply(data, true), (error) => reply(null, false, error instanceof SettingsAdminRequiredError ? "settings-admin-only" : undefined));
});
var gate = createGate({
  evaluate: (input, options) => spindle.decisions.evaluate(input, options),
  getSettings,
  onScores: (ctx, values, at) => {
    if (ctx.userId)
      scores.record(ctx.userId, ctx.chatId, values, at);
  },
  log: (m) => spindle.log.info(m)
});
spindle.registerWorldInfoInterceptor(async (ctx) => {
  try {
    return await gate.handler(ctx);
  } catch (e) {
    const settings = await getSettings();
    spindle.log.warn(LOG_MESSAGES[settings.language].internalError(e instanceof Error ? e.name : "error"));
  }
}, 100);
spindle.log.info(LOG_MESSAGES[(await getSettings()).language].ready);
