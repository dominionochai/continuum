import { describe, expect, it, vi } from 'vitest';
import { defaultRules, isSensitive, SensitiveBlocked, sensitive, type Gen, type GenResult } from '../src/sensitive.js';

const ok = (text = 'cloud answer'): Gen => {
  const fn = vi.fn(async (_source: any, _prompt: string): Promise<GenResult> => ({ text, via: _source === 'device' ? 'on_device' : 'in_cloud' }));
  return Object.assign(fn, { stream: vi.fn(async () => ({ text, via: 'in_cloud' })) }) as Gen;
};

describe('sensitive', () => {
  it('refuses a cloud dispatch whose prompt matches a rule, and sends nothing', async () => {
    const log = vi.fn();
    const gen = ok();
    const g = sensitive(gen, undefined, { log });
    await expect(g('cloud', 'Summarize this medical letter: the patient has a diagnosis.')).rejects.toMatchObject({ name: 'SensitiveBlocked', rules: ['medical'] });
    expect(gen).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(expect.stringContaining('cloud dispatch BLOCKED (medical)'));
  });

  it('lets the same prompt through on the device, and passes non-matching prompts either way', async () => {
    const gen = ok();
    const g = sensitive(gen);
    await expect(g('device', 'Summarize this medical letter.')).resolves.toMatchObject({ via: 'on_device' });
    await expect(g('cloud', 'Summarize: the meeting moved to Thursday.')).resolves.toMatchObject({ via: 'in_cloud' });
    expect(gen).toHaveBeenCalledTimes(2);
  });

  it('guards stream the same way', async () => {
    const gen = ok();
    const g = sensitive(gen);
    await expect(g.stream('cloud', 'his bank statement shows account number 1')).rejects.toMatchObject({ name: 'SensitiveBlocked' });
    expect(gen.stream).not.toHaveBeenCalled();
    await expect(g.stream('cloud', 'Hello world.')).resolves.toMatchObject({ via: 'in_cloud' });
  });

  it('accepts custom rule functions and reports which matched', async () => {
    const g = sensitive(ok(), [{ name: 'acme', test: (p: string) => p.includes('Project Falcon') }]);
    await expect(g('cloud', 'Notes from Project Falcon')).rejects.toMatchObject({ rules: ['acme'] });
  });

  it('isSensitive mirrors the rules without wrapping', () => {
    expect(isSensitive('bank statement attached')).toBe(true);
    expect(isSensitive('weather today')).toBe(false);
    expect(defaultRules.length).toBeGreaterThan(0);
  });

  it('SensitiveBlocked carries the matched rule names', () => {
    expect(SensitiveBlocked(['medical']).message).toContain('medical');
  });
});
