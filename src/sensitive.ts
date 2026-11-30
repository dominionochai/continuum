import type { Source } from './runner.js';

export interface GenResult { text: string; via: string; continued?: boolean }

/** The shape Continuum's adapters return: `(source, prompt) -> Promise`, with `.stream` for mid-stream continuation. */
export interface Gen {
  (source: Source, prompt: string, opts?: { timeoutMs?: number }): Promise<GenResult>;
  stream(source: Source, prompt: string, opts?: { saved?: unknown; save?: (text: string) => void; timeoutMs?: number }): Promise<GenResult>;
}

export interface SensitiveRule { name: string; test: RegExp | ((prompt: string) => boolean) }

/** A starter set. Pass your own for anything stricter; every match is enforced before the request is built. */
export const defaultRules: SensitiveRule[] = [
  { name: 'medical', test: /\b(patient|diagnos[ei]s|medical (letter|record|report)|prescription)\b/i },
  { name: 'financial', test: /\b(bank statement|iban|account number|routing number|sort code|credit card)\b/i },
  { name: 'id-number', test: /\b(ssn|social security|national insurance|passport (number|no\.?))\b/i },
  { name: 'legal', test: /\b(non-disclosure agreement|power of attorney|last will|settlement agreement)\b/i },
];

export const SensitiveBlocked = (rules: string[]) =>
  Object.assign(new Error(`Sensitive input matched: ${rules.join(', ')}`), { name: 'SensitiveBlocked', rules });

/**
 * Inspects every call before it leaves: a cloud dispatch whose prompt matches a rule is refused here, with nothing
 * sent and a warn-level line instead of a silent upload that only `inferenceSource` would reveal afterwards.
 * Wrap `firebaseGenerate` with this and hand the wrapper to your stages; the device path is untouched.
 */
export function sensitive(gen: Gen, rules: SensitiveRule[] = defaultRules, { log = (m: string) => console.warn(m) }: { log?: (m: string) => void } = {}) {
  const matches = (prompt: string) => rules.filter(r => (r.test instanceof RegExp ? r.test.test(prompt) : r.test(prompt))).map(r => r.name);
  const check = (source: Source, prompt: string) => {
    if (source !== 'cloud') return;
    const hit = matches(prompt);
    if (!hit.length) return;
    log(`[continuum] cloud dispatch BLOCKED (${hit.join(', ')}): nothing was sent.`);
    throw SensitiveBlocked(hit);
  };
  const wrapped = async (source: Source, prompt: string, opts?: { timeoutMs?: number }) => (check(source, prompt), gen(source, prompt, opts));
  return Object.assign(wrapped, {
    stream: async (source: Source, prompt: string, opts?: { saved?: unknown; save?: (text: string) => void; timeoutMs?: number }) =>
      (check(source, prompt), gen.stream(source, prompt, opts)),
  });
}

/** True when the prompt matches a rule; use it to route a sensitive stage to the device instead of failing it. */
export const isSensitive = (prompt: string, rules: SensitiveRule[] = defaultRules) =>
  rules.some(r => (r.test instanceof RegExp ? r.test.test(prompt) : r.test(prompt)));
