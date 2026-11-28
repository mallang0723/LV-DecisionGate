// 판단 게이트 — 로어북 항목 판단 활성화와 드로어 메시지 처리.
declare const spindle: import('lumiverse-spindle-types').SpindleAPI;

import { createGate, type EvaluateFn, type GateCtx } from './gate';
import { LOG_MESSAGES } from './i18n';
import { createService } from './service';
import { LastScores } from './scores';

const scores = new LastScores();
const service = createService(spindle, scores);
const getSettings = service.getSettings;

spindle.onFrontendMessage?.((raw, userId, frontendSessionId) => {
  if (!raw || typeof raw !== 'object') return;
  const message = raw as { channel?: string; requestId?: string };
  if (message.channel !== 'decision-gate' || typeof message.requestId !== 'string' || message.requestId.length > 128) return;
  const reply = (data: unknown, ok: boolean) => spindle.sendToFrontend({
    channel: 'decision-gate', requestId: message.requestId, ok, data,
  }, userId, { frontendSessionId });
  void service.handle(raw, userId).then((data) => reply(data, true), () => reply(null, false));
});

const gate = createGate({
  evaluate: ((input, options) => spindle.decisions.evaluate(input as never, options) as never) as EvaluateFn,
  getSettings,
  onScores: (ctx, values, at) => {
    if (ctx.userId) scores.record(ctx.userId, ctx.chatId, values, at);
  },
  log: (m) => spindle.log.info(m),
});

spindle.registerWorldInfoInterceptor(async (ctx) => {
  try {
    return await gate.handler(ctx as unknown as GateCtx);
  } catch (e) {
    const settings = await getSettings();
    spindle.log.warn(LOG_MESSAGES[settings.language].internalError(e instanceof Error ? e.name : 'error'));
  }
}, 100);

spindle.log.info(LOG_MESSAGES[(await getSettings()).language].ready);
