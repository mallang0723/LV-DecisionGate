import type { SpindleFrontendContext } from 'lumiverse-spindle-types';
/** Correlation ids only; getRandomValues also works on HTTP/LAN origins. */
export function createBridge(ctx: Pick<SpindleFrontendContext, 'onBackendMessage' | 'sendToBackend'>) {
  const prefix = Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) => n.toString(16)).join('-');
  let sequence = 0;
  let disposed = false;
  const pending = new Map<string, { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  const off = ctx.onBackendMessage((raw) => {
    if (!raw || typeof raw !== 'object') return;
    const r = raw as { channel?: string; requestId?: string; ok?: boolean; data?: unknown; error?: string };
    if (r.channel !== 'decision-gate' || !r.requestId) return;
    const p = pending.get(r.requestId);
    if (!p) return;
    clearTimeout(p.timer); pending.delete(r.requestId);
    if (r.ok) p.resolve(r.data);
    else p.reject(new Error(r.error === 'settings-admin-only' ? r.error : 'request-failed'));
  });
  return {
    request<T>(action: string, data: Record<string, unknown> = {}): Promise<T> {
      if (disposed || pending.size >= 100) return Promise.reject(new Error('unavailable'));
      const requestId = `${prefix}-${++sequence}`;
      return new Promise<unknown>((resolve, reject) => {
        const timer = setTimeout(() => { pending.delete(requestId); reject(new Error('timeout')); }, 15000);
        pending.set(requestId, { resolve, reject, timer });
        try { ctx.sendToBackend({ ...data, channel: 'decision-gate', requestId, action }); }
        catch { clearTimeout(timer); pending.delete(requestId); reject(new Error('send-failed')); }
      }) as Promise<T>;
    },
    dispose() {
      disposed = true; off();
      for (const p of pending.values()) { clearTimeout(p.timer); p.reject(new Error('disposed')); }
      pending.clear();
    },
  };
}
