# Devpost submission — Continuum

## Inspiration

It starts like a joke for five-year-olds. You ask a friend, "can you carry my bag?" He says "Yes!" You hand it
over — and he drops it. You ask again. "Yes!" Dropped. Twenty times. That's Firebase AI Logic's hybrid
inference: the device AI says it's available, Firebase believes it every single time, hands it real work, and
the error lands in your user's lap.

And we're not the only ones carrying that bag. Five verified, still-open threads:

- **googlesamples/mlkit#1070** — an undocumented per-app quota kills back-to-back inference after ~40 requests;
  the reporter explicitly asks for quota exposure "so apps can route to a fallback **before** hitting the wall."
- **firebase/firebase-js-sdk#10690** — with `PREFER_ON_DEVICE`, a PDF of a medical letter, contract, or bank
  statement is silently uploaded to the cloud even when Gemini Nano is available, with nothing above debug level
  to say so.
- **googlesamples/mlkit#1078** — `checkStatus()` reports `AVAILABLE`, every inference fails. One of **six**
  independent reports of "the SDK says it should work; it doesn't."
- Developers reduced to **asking the model itself** which backend ran their request — Android has no
  `inferenceSource` equivalent, and Firebase console monitoring shows no data for on-device inference.
- **webmachinelearning/prompt-api#50** — no save/restore primitive for sessions; Firebase AI Logic layers on
  this API and inherits the gap.

Every one of those is a job for an orchestration layer the SDK doesn't ship. So we built it.

## What it does

Continuum sits between your app and Firebase AI Logic and makes hybrid inference recoverable:

- **Probes the device** with a tiny real inference instead of trusting `available`, trusts the answer for a
  limited time, and distrusts a repeated failure longer each time. It never trusts a single `checkStatus()`.
- **Falls back per attempt.** One lost device attempt sends the rest of the task to the cloud, with bounded
  retries. A cloud 429 opens a quota window set from the server's own `RetryInfo` hint, doubling on repeats —
  the routing-before-failure signal mlkit#1070 asks for.
- **Checkpoints every stage** to IndexedDB, so a reload or a crash resumes instead of starting over.
- **Continues a streamed answer on the cloud** from the exact word where the device died. The user never
  notices anything happened.
- **Waits offline**: cloud-only stages are recorded, and the task finishes by itself when the network returns.
  No button, no reload.
- **Resumes across devices** through Firestore with a lease, so only one device ever works a task at a time.
- **Refuses to leak sensitive input**: a dispatch-time policy inspects the request before it leaves and throws
  (warn-logging the refusal) instead of silently uploading — the mitigation js-sdk#10690 asks for.
- **Compresses context** to fit the ~6,000-token on-device window: head and tail kept, the omitted middle
  marked, so old context survives a small window.
- **Writes down every decision** in one trace — routing choice, path taken (verified via `inferenceSource`),
  fallback reason, latency, errors — labeled `observed` or `inferred`.
- **Tunes policy from Remote Config** (`continuumPrefer`, health TTL, quota base/cap) without shipping an SDK
  update. Missing keys and failed fetches fall back to code defaults.

**Digest** is the app built on it: paste long text, get a summary — sections read on-device, the summary
streamed and continued on the cloud if the device dies, polish on a cloud-only stage that waits out outages.

## How we built it

A dependency-free TypeScript library that **wraps, never forks** Firebase AI Logic (hybrid is Preview/GA-new —
versions are pinned). All inference goes through `getGenerativeModel` with `ONLY_ON_DEVICE` or `ONLY_IN_CLOUD`
chosen per attempt; `inferenceSource` confirms what actually served every call; App Check guards the project.
Stages checkpoint to IndexedDB (works fully offline), sync to Firestore opportunistically, and Web Locks keep
one writer per task across tabs.

We test against the **real `@firebase/ai` 3.1.0 browser build** (109 tests): faults are injected *below* the
SDK — a proxy over `window.LanguageModel` and `fetch` — so stock Firebase and Continuum receive the identical
failure, and the mock 429 returns the SDK's real error shape including its `RetryInfo` details.

And we ran it on **real Gemini Nano**: on a Chrome laptop with the on-device model, with the same
below-the-SDK fault injection so both routes hit the exact same device error. Stock Firebase surfaced the
error to the page; Continuum probed, routed around it, and completed the task.

The demo follows the video's story in one page (`/story.html`): the twenty-request repeat board (Firebase
0/20, Continuum 20/20 — one device attempt, "then it stopped trying"), the five complaint receipts with live
tracker metadata, live demos of the quota wall and the sensitive-input block, the mid-answer failover, the
decision log, and the 6k-token window. `/stage.html` draws every scene as lanes on one time axis built only
from the attempt log, so the picture can only show what Continuum recorded.

## Challenges we ran into

- **Finding the truth in the SDK source.** Three behaviors were undocumented: `ONLY_ON_DEVICE` silently uses
  the cloud when `LanguageModel` is absent; every on-device call destroys the previous session, aborting any
  still running; the on-device path has no timeout. Each is proven against the real SDK in tests before we
  relied on it.
- **The SDK's Node build never wires up the on-device adapter** — a Node test of hybrid mode silently runs in
  the cloud. All hybrid tests run against the browser build.
- **Being honest without owning hardware.** Our test device is simulated, and the app says so in a banner on
  every page. The real-Nano run used a friend's device, with faults injected below the SDK so both sides saw
  the same failure — nothing is special-cased for Continuum.
- **Streaming failover accounting.** Continuing an answer mid-stream means deciding, cell by cell, what was
  saved, what is kept, and what counts as an attempt — off by one and the story lies.
- **The evidence had to be verbatim.** Every quote, author, and date in the receipts was pulled from the live
  trackers and re-verified this week; the pages mark what is observed versus inferred, in the traces too.

## Accomplishments that we're proud of

- **The repeat board**: same request, twenty times — stock Firebase fails all twenty, Continuum fails once and
  never asks that device again. It is one picture of the whole thesis.
- **109 tests** against the real Firebase SDK, plus a real-Gemini-Nano confirmation run.
- **A dispatch-time privacy policy shipped in days** — the same month two other developers hand-rolled the
  identical layer (Local Means Local, phishlocal), which tells us the hole is real and library-shaped.
- **Three lines to install**: `runner`, `idbStore`, `policy` — everything else is opt-in.
- **Honesty as a feature**: simulated vs. real is labeled everywhere, observed vs. inferred is labeled in every
  trace, and what isn't verified is written down (the Firestore adapter and Remote Config have not run against
  a real project).

## What we learned

- **Availability is an opinion, not a fact.** Six independent reports say the SDK's own readiness signal lies.
  Probe with real work; expire the answer; distrust repeat offenders.
- **When a platform doesn't expose routing or visibility, developers hand-roll it** — consent policies,
  self-reporting models, hand-documented inference modes. That is what a library is for.
- **The SDK's Node build never wires up the on-device adapter** — testing in Node proves less than it looks like.
- **A simulated device is only honest if it is labeled.** The banner does that work on every page.
- **Wrap, don't fork.** Firebase is closing gaps fast (GA promotion, `inferenceSource`, `initializeDeviceModel`).
  Continuum stays a thin layer on pinned public APIs, so it can absorb the churn instead of causing it.

## What's next for Continuum

- **File the findings upstream**: the missing on-device fallback in `PREFER_ON_DEVICE` (draft in
  `docs/upstream-issue-draft.md`), confirmed on more real hardware first.
- **Android (Kotlin) port** of the continuity layer — the sharpest, best-evidenced pain (six ML Kit threads)
  is on Android, where `inferenceSource` doesn't even exist.
- **Cross-platform parity**: one capability probe and error taxonomy across web/Android/iOS; structured-output
  normalization (`responseSchema` vs `responseConstraint`); download lifecycle management.
- **Real-project verification** of the Firestore adapter, Remote Config defaults, and App Check end-to-end.

## Built with

TypeScript, Firebase AI Logic (`@firebase/ai`), Firebase App Check, Firebase Remote Config, Firebase
(Authentication + Firestore), IndexedDB, Web Locks API, Vite, Vitest.

## Try it

- Hosted demo: [PENDING — GitHub Pages URL]
- Repo: https://github.com/dominionochai/continuum
- Video: [PENDING — YouTube link]
