import { cloudSimulated, deviceSimulated, net } from './setup.js';

/**
 * Presenter-controlled faults, injected BELOW the Firebase SDK (at `LanguageModel` and `fetch`), so the stock call and
 * Continuum hit exactly the same failure. Nothing here changes how either side behaves.
 *  - `throw`: the device passes the tiny health probe, then every real prompt rejects (reports available, then fails).
 *  - `killed`: a running stream errors on its next chunk.
 *  - `net.forcedOffline`: every cloud request rejects like a lost connection.
 */
export type Mode = 'none' | 'throw';
export const fault = { mode: 'none' as Mode, killed: false };
export const PROBE = 'Reply with: ok';

/** One answer, used wherever a stream is simulated (a simulated device, a stubbed cloud). */
export const LONG = `The launch moved from Tuesday to Thursday so design could finish onboarding. Ana owns the checklist and Kemi covers support for the first week. The team agreed nothing ships on Friday afternoon. Budget was approved at the lower figure, mostly for a small paid trial in two cities, with the remainder released if sign-ups beat target by week two. The main risk is the payment provider's new verification step, so Tunde will confirm a fallback by Monday. Until then the public date stays unannounced and waiting-list customers get a short note, not a promise.`;

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
const crash = () => new DOMException('injected device fault', 'UnknownError');
const isProbe = (input: unknown) => JSON.stringify(input ?? '').includes(PROBE);

/** SIMULATED device only: words at a steady pace, so there is a long answer to kill partway through. */
const paced = () => {
  const words = LONG.split(' ');
  let i = 0;
  return new ReadableStream<string>({
    async pull(c) {
      if (i >= words.length) return c.close();
      await sleep(45);
      c.enqueue((i ? ' ' : '') + words[i++]);
    },
  });
};

/** SIMULATED cloud only: continues from the words already written, like a real model given the cut-off answer. */
const cloudStream = (body: unknown) => {
  let sent = '';
  try { sent = JSON.stringify(JSON.parse(String(body)).contents ?? ''); } catch { /* not JSON: a fresh prompt */ }
  const prefix = sent.split('This is what you had written so far:\\n')[1]?.split('\\n\\nContinue from')[0] ?? '';
  const rest = LONG.split(' ').slice(prefix ? prefix.trim().split(/\s+/).length : 0);
  const pieces: string[] = [];
  for (let i = 0; i < rest.length; i += 6) pieces.push((i || prefix ? ' ' : '') + rest.slice(i, i + 6).join(' '));
  const enc = new TextEncoder();
  const frame = (text: string) => `data: ${JSON.stringify({ candidates: [{ index: 0, finishReason: 'STOP', content: { role: 'model', parts: [{ text }] } }] })}\n\n`;
  return new Response(new ReadableStream({
    async start(c) { for (const p of pieces) { await sleep(140); c.enqueue(enc.encode(frame(p))); } c.close(); },
  }), { headers: { 'Content-Type': 'text/event-stream' } });
};

export function installFaults() {
  const lm = (window as any).LanguageModel;
  if (lm && !lm.__faults) {
    const session = (s: any) => new Proxy(s, {
      get(t, k) {
        if (k === 'prompt') return (input: unknown) => (!isProbe(input) && fault.mode === 'throw' ? Promise.reject(crash()) : t.prompt(input));
        if (k === 'promptStreaming') return (input: unknown) => {
          if (isProbe(input)) return t.promptStreaming(input);
          if (fault.mode === 'throw') return new ReadableStream({ start: c => c.error(crash()) });
          const reader = (deviceSimulated ? paced() : t.promptStreaming(input)).getReader();
          return new ReadableStream({
            async pull(c) {
              if (fault.killed) { reader.cancel().catch(() => {}); return c.error(crash()); }
              const { value, done } = await reader.read();
              if (done) c.close(); else c.enqueue(value);
            },
            cancel: () => reader.cancel(),
          });
        };
        const v = t[k];
        return typeof v === 'function' ? v.bind(t) : v;
      },
    });
    (window as any).LanguageModel = new Proxy(lm, {
      get(t, k) {
        if (k === '__faults') return true;
        if (k === 'create') return async (opts?: unknown) => session(await t.create(opts));
        const v = t[k];
        return typeof v === 'function' ? v.bind(t) : v;
      },
    });
  }

  const real = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    if (net.forcedOffline) throw new TypeError('Failed to fetch');
    if (cloudSimulated) {
      await sleep(300); // stand-in for network latency
      if (String(input instanceof Request ? input.url : input).includes('streamGenerateContent')) return cloudStream(init?.body);
    }
    return real(input, init);
  };
}
