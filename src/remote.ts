import type { FirebaseApp } from '@firebase/app';
import { fetchAndActivate, getRemoteConfig, getValue } from '@firebase/remote-config';
import type { Source } from './runner.js';

/** Routing-policy knobs that can be tuned from Remote Config without shipping an SDK update. */
export interface PolicyDefaults {
  /** Which source `policy` tries first. */
  prefer: Source;
  /** How long a health assessment stays valid (`health`'s `ttl`). */
  ttlMs: number;
  /** First cloud-quota window (`quota`'s `base`). */
  baseMs: number;
  /** Longest cloud-quota window (`quota`'s `cap`). */
  capMs: number;
}

export const policyDefaults: PolicyDefaults = { prefer: 'device', ttlMs: 60_000, baseMs: 30_000, capMs: 600_000 };

/** Parses raw config strings (missing, empty, or invalid entries fall back). Pure, so tests run without the SDK. */
export const readDefaults = (get: (key: string) => string | undefined, fallback: PolicyDefaults = policyDefaults): PolicyDefaults => {
  const num = (key: string, d: number) => {
    const v = get(key);
    const n = v == null || v.trim() === '' ? NaN : Number(v);
    return Number.isFinite(n) && n >= 0 ? n : d;
  };
  const raw = get('continuumPrefer');
  return {
    prefer: raw === 'device' || raw === 'cloud' ? raw : fallback.prefer,
    ttlMs: num('continuumHealthTtlMs', fallback.ttlMs),
    baseMs: num('continuumQuotaBaseMs', fallback.baseMs),
    capMs: num('continuumQuotaCapMs', fallback.capMs),
  };
};

/**
 * Fetches and activates Remote Config, then reads Continuum's policy keys (`continuumPrefer`,
 * `continuumHealthTtlMs`, `continuumQuotaBaseMs`, `continuumQuotaCapMs`). If the fetch fails, the keys are unset,
 * or no project is configured, the passed-in defaults win — so offline behavior and the demo are unchanged.
 */
export async function remoteDefaults(app: FirebaseApp, fallback: PolicyDefaults = policyDefaults): Promise<PolicyDefaults> {
  try {
    const rc = getRemoteConfig(app);
    rc.settings = { minimumFetchIntervalMillis: 3_600_000, fetchTimeoutMillis: 5_000 };
    rc.defaultConfig = {
      continuumPrefer: fallback.prefer,
      continuumHealthTtlMs: fallback.ttlMs,
      continuumQuotaBaseMs: fallback.baseMs,
      continuumQuotaCapMs: fallback.capMs,
    };
    await fetchAndActivate(rc);
    return readDefaults(key => getValue(rc, key).asString(), fallback);
  } catch {
    return fallback;
  }
}
