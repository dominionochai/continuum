import { initializeApp, type FirebaseApp } from '@firebase/app';
import { getAI, GoogleAIBackend } from '@firebase/ai';
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from '@firebase/app-check';
import { fakeLanguageModel, health, quota, type Sim } from '../src/index.js';
import { firebaseGenerate, firebaseWarm } from '../src/firebase.js';
import type { PolicyDefaults } from '../src/remote.js';

const env = { ...(import.meta as any).env, ...(globalThis as any).__CONTINUUM_ENV__ };
const hasConfig = !!env.VITE_FIREBASE_PROJECT_ID;

/** The device is simulated unless Chrome exposes a real Prompt API and no ?sim is passed. */
const query = new URLSearchParams(location.search);
export const deviceSimulated = query.has('sim') || !('LanguageModel' in window) || !!(globalThis as any).__CONTINUUM_SIM_DEFAULT__ && !query.has('real');
/** The cloud is stubbed only when no Firebase project is configured; otherwise every cloud call is real. */
export const cloudSimulated = !hasConfig;
export const simulated = deviceSimulated || cloudSimulated;

export const banner = deviceSimulated && cloudSimulated
  ? 'SIMULATED. The on-device model and the cloud are stand-ins. The orchestration is the real library.'
  : deviceSimulated ? 'Device simulated. Cloud calls are real.'
  : cloudSimulated ? "No on-device model in this browser: everything runs on the cloud (Firebase AI Logic)."
  : "Using Chrome's built-in model when this device has one, with the cloud as backup.";

export const sim: Sim = { availability: 'available', prompt: 'ok' };
if (deviceSimulated) (window as any).LanguageModel = fakeLanguageModel(sim);

if (cloudSimulated) {
  const body = (text: string) => ({ candidates: [{ index: 0, finishReason: 'STOP', content: { role: 'model', parts: [{ text }] } }] });
  window.fetch = async url =>
    String(url).includes('streamGenerateContent')
      ? new Response(['cloud ', 'answer'].map(t => `data: ${JSON.stringify(body(t))}\n\n`).join(''))
      : new Response(JSON.stringify(body('cloud answer')));
}

const app: FirebaseApp = initializeApp({
  apiKey: env.VITE_FIREBASE_API_KEY ?? 'sim',
  projectId: env.VITE_FIREBASE_PROJECT_ID ?? 'sim',
  appId: env.VITE_FIREBASE_APP_ID ?? 'sim',
});
if (!cloudSimulated) {
  if (env.VITE_APPCHECK_DEBUG) (self as any).FIREBASE_APPCHECK_DEBUG_TOKEN = true;
  if (env.VITE_APPCHECK_SITE_KEY || env.VITE_APPCHECK_DEBUG)
    initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(env.VITE_APPCHECK_SITE_KEY ?? 'debug'), isTokenAutoRefreshEnabled: true });
}
export const ai = getAI(app, { backend: new GoogleAIBackend() });

const cfg: Partial<PolicyDefaults> = await (cloudSimulated
  ? Promise.resolve({})
  : import('../src/remote.js').then(m => m.remoteDefaults(app)).catch(() => ({})));

/** `forcedOffline` lets the fault panel cut the network; the browser's own online state still counts. */
export const net = {
  forcedOffline: false,
  online: () => !net.forcedOffline && navigator.onLine !== false,
  whenOnline: () => new Promise<void>(res => { const t = setInterval(() => net.online() && (clearInterval(t), res()), 300); }),
};

/** The 429 wall: on, the fetch wrapper answers the real SDK with a real-shaped quota error. */
export const wall = { on: false };
const realFetch = window.fetch.bind(window);
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  if (/enerateContent/.test(url)) {
    if (net.forcedOffline) throw new TypeError('Failed to fetch (simulated offline)');
    if (wall.on) {
      return new Response(JSON.stringify({
        error: {
          code: 429, message: 'Resource has been exhausted (e.g. check quota).', status: 'RESOURCE_EXHAUSTED',
          details: [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '4s' }],
        },
      }), { status: 429, headers: { 'Content-Type': 'application/json' } });
    }
  }
  return realFetch(input, init);
};

export const gen = firebaseGenerate(ai, { deviceTimeoutMs: 20_000 });
/** Factories, so the demo can forget what it learned when you change a fault. */
export const makeHealth = () => health((window as any).LanguageModel, { ...(cfg.ttlMs ? { ttl: cfg.ttlMs } : {}), probe: () => gen('device', 'Reply with: ok', { timeoutMs: 5000 }), download: firebaseWarm(ai) });
export const makeQuota = () => quota({ ...(cfg.baseMs ? { base: cfg.baseMs } : {}), ...(cfg.capMs ? { cap: cfg.capMs } : {}) });
