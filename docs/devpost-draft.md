# Devpost submission — Continuum (short version; full detail lives in README.md)

## Inspiration

You ask a friend to carry your bag. He says "Yes!" — and drops it. Twenty times. That's Firebase AI Logic's
hybrid inference: the device AI says "available," Firebase believes it every single time, and the error lands
in your user's lap. Five open tracker threads say we're not the only ones — one reporter literally asks for
"routing to a fallback **before** hitting the wall" (mlkit#1070).

## What it does

Continuum makes hybrid inference recoverable:

- Probes the device with a tiny real inference instead of trusting `available` (mlkit#1078: it lies).
- One failed device attempt → everything after goes to the cloud.
- A 429 opens a quota window from the server's own retry hint (mlkit#1070).
- Every stage checkpoints to IndexedDB — a reload resumes instead of starting over.
- A stream that dies mid-sentence continues on the cloud from the exact word (prompt-api#50: the platform has
  no session persistence).
- Offline work waits and finishes by itself. Another device picks the task up via Firestore.
- Sensitive input (that medical-letter PDF, js-sdk#10690) is refused before it leaves the device.
- Every decision lands in one trace, labeled `observed` or `inferred`.

Continuum is infrastructure: an npm package that wraps Firebase AI Logic, plus an MCP server so it can be
driven from Claude or any MCP client — real tasks, real faults, the real library. Three lines to install.
The hosted page is the 30-second proof of the same library, not the product.

## How we built it

A thin TypeScript layer that wraps — never forks — Firebase AI Logic: `getGenerativeModel` with the mode
chosen per attempt, `inferenceSource` verifying who answered, App Check guarding the project, Remote Config
tuning policy without a new release. 99 tests against the real `@firebase/ai` 3.1.0 **browser build**, with
faults injected below the SDK so stock Firebase and Continuum receive the identical failure — plus one real
Gemini Nano run, same way. An MCP server exposes the same library to Claude or any MCP client: run a task,
break the device mid-run, resume, read the log.

## Challenges we ran into

Three undocumented SDK behaviors (silent cloud fallback in `ONLY_ON_DEVICE`, session destruction, no device
timeout) had to be found in the SDK source and proven before relying on them. Node tests of hybrid mode
silently run in the cloud, so everything tests against the browser build. And honesty without hardware: the
device is simulated and labeled as such everywhere; the real-Nano run was fault-injected below the SDK so
neither side gets an advantage.

## Accomplishments that we're proud of

The repeat board — stock Firebase 0/20, Continuum 20/20 with one device attempt. 99 tests against the real
SDK. A dispatch-time privacy policy shipped in days that two other developers hand-rolled the same month.
Honesty as a feature: what's simulated, observed, or inferred is labeled everywhere.

## What we learned

Availability is an opinion, not a fact — six independent reports say the SDK's readiness signal lies. When a
platform hides routing and visibility, developers hand-roll both; that's a library-shaped hole. And a
simulated device is only honest if it's labeled.

## What's next for Continuum

File the missing-fallback findings upstream (draft in the repo). Port the continuity layer to Android, where
the pain is sharpest and `inferenceSource` doesn't exist. Verify Firestore, Remote Config, and App Check
against a real project.

## Built with

TypeScript, Firebase AI Logic (`@firebase/ai`), Firebase App Check, Firebase Remote Config, Firebase
(Authentication + Firestore), IndexedDB, Web Locks API, Vite, Vitest.

## Try it

- Hosted page: [PENDING — Vercel URL after `npm run app:build` deploy]
- Repo: https://github.com/dominionochai/continuum
- Video: [PENDING — YouTube link]
