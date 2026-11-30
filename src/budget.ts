/** Chrome's Prompt API budgets in tokens; prose is roughly 4 characters per token. */
export const CHARS_PER_TOKEN = 4;

export const marker = (chars: number) => `[… ${chars} characters of earlier context omitted …]`;

export interface Fit { text: string; omittedChars: number; fitted: boolean }

/**
 * Trims `text` to `tokens`: keeps the head (where the instructions are) and the tail (the recent turns), omits the
 * middle. Without it, a 6k-token on-device window drops long history on the floor with a QuotaExceededError.
 */
export function fit(text: string, tokens: number, { charsPerToken = CHARS_PER_TOKEN, keepHead = 0.3 }: { charsPerToken?: number; keepHead?: number } = {}): Fit {
  const max = Math.max(0, Math.floor(tokens * charsPerToken));
  if (text.length <= max) return { text, omittedChars: 0, fitted: false };
  const room = Math.max(0, max - marker(0).length - 24);
  if (room === 0) {
    const compact = `[…+${text.length} chars omitted…]`;
    return { text: compact, omittedChars: text.length, fitted: true };
  }
  const head = Math.floor(room * keepHead);
  const tail = room - head;
  const omitted = text.length - head - tail;
  return { text: text.slice(0, head) + marker(omitted) + text.slice(text.length - tail), omittedChars: omitted, fitted: true };
}

/** The usable input budget of a Prompt API session (or its options), minus what the answer itself needs. */
export function budget(session: unknown, { reserve = 1024 }: { reserve?: number } = {}): number | undefined {
  const s = session as { contextWindow?: number; inputQuota?: number } | undefined;
  const n = s?.contextWindow ?? s?.inputQuota;
  return typeof n === 'number' ? Math.max(0, n - reserve) : undefined;
}
