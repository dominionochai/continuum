import { describe, expect, it } from 'vitest';
import { budget, CHARS_PER_TOKEN, fit, marker } from '../src/budget.js';

describe('fit', () => {
  it('leaves short text alone', () => {
    const r = fit('short', 100);
    expect(r).toEqual({ text: 'short', omittedChars: 0, fitted: false });
  });

  it('trims long text to the budget, keeping head and tail and marking the omitted middle', () => {
    const text = 'A'.repeat(5000) + 'B'.repeat(5000);
    const r = fit(text, 500);
    expect(r.fitted).toBe(true);
    expect(r.text.length).toBeLessThanOrEqual(500 * CHARS_PER_TOKEN);
    expect(r.text.startsWith('A')).toBe(true);
    expect(r.text.endsWith('B')).toBe(true);
    expect(r.text).toContain(marker(r.omittedChars));
    expect(r.omittedChars).toBe(10_000 - (r.text.length - marker(r.omittedChars).length));
  });

  it('never exceeds the budget even with a long marker', () => {
    const r = fit('x'.repeat(100_000), 10);
    expect(r.text.length).toBeLessThanOrEqual(10 * CHARS_PER_TOKEN);
  });

  it('handles a zero budget', () => {
    expect(fit('hello', 0).text.length).toBeLessThanOrEqual(marker(0).length + 24);
  });
});

describe('budget', () => {
  it('reads contextWindow minus the reserve', () => {
    expect(budget({ contextWindow: 6000 })).toBe(4976);
    expect(budget({ inputQuota: 4096 }, { reserve: 96 })).toBe(4000);
  });

  it('is undefined when the session exposes no budget', () => {
    expect(budget(undefined)).toBeUndefined();
    expect(budget({})).toBeUndefined();
  });
});
