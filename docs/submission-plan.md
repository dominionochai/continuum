# Submission plan, with no on-device model

Deadline: Nov 30, 2:00 pm PST (11:00 pm in Lagos). Aim to submit Nov 29.

## What is real without Nano
Real Firebase AI Logic on the cloud, real App Check, real Firestore cross-device resume, real offline waiting,
and one real SDK gap that needs no Nano: with no Prompt API, `ONLY_ON_DEVICE` silently sends the prompt to the
cloud (compare page, "Privacy" section). What stays simulated: the device, and only when `?sim` is on. The page
says so in a banner. Mid-stream failover and the "available, then fails" gap are shown against that simulated
device only, and must be described that way.

## What I need from you (about 15 minutes in the Firebase console)
1. **A Firebase project** (new or existing). Add a **Web app** and send me three values from its config:
   `apiKey`, `projectId`, `appId`.
2. **Firebase AI Logic**: Build > AI Logic > Get started, choose the **Gemini Developer API**.
3. **App Check**: register the web app with **reCAPTCHA Enterprise**, send me the **site key**. Add your hosted
   domain to the key's allowed domains. (For local runs, a debug token instead: see docs/real-run.md.)
4. **Authentication**: Sign-in method > enable **Anonymous**.
5. **Firestore**: create a database, then paste the contents of `docs/firestore.rules` into its Rules tab and publish.
6. **Say "make it public"**: I'll make the repo public with the token you gave me and deploy the demo to GitHub
   Pages (it is a public site: `https://dominionochai.github.io/continuum/`). Add that domain to the reCAPTCHA key.
   Or do it yourself: Settings > General > Change visibility, then Settings > Pages > Source: GitHub Actions.
7. **Record the video** (I cannot). The shot list below.
8. **Submit on Devpost** with the text from `docs/devpost-draft.md`.

Not needed for the hackathon: publishing to npm, a real-device run, a Firebase CLI login.

## Video, 3 minutes or less
Record the stage page (`/stage.html`) at 1920 by 1080, with `?clean`. The device on it is simulated unless you open it
with `?real` on a machine whose model works, and the header says so: say "simulated" out loud. The cloud is real once
the Firebase values are in.
1. Problem, 20s, voice only: the three SDK behaviors in one breath (verified in the SDK source).
2. Repeat, 35s: "the device passes its health check, then rejects every request". Stock: 0 of 20. Continuum: 20 of 20.
3. Failover, 40s: press `K` mid-answer. Stock stops at the red cut. Continuum finishes in green from the same word.
4. Offline, 35s: press `O` mid-task, then `O` again. Stock loses the task. Continuum waits, hatched, and resumes.
5. Handoff, 35s: `K` closes device A, `B` opens device B. B takes over from A's checkpoint.
6. Log and results, 20s: observed vs inferred, then the table.
7. Real, no device needed, 20s: the Digest page in Firefox or Safari, or the compare page's privacy section
   (`ONLY_ON_DEVICE` silently using the cloud). This is the one beat that needs no simulated device.
8. Close, 10s: repo, license, link.

## Claims
You can say: found and reproduced three SDK behaviors; all inference goes through Firebase AI Logic; resumes after
reload, offline, and across devices; the on-device paths are tested against a simulated device.
You cannot say: measured on Gemini Nano, anything about real on-device errors, latency numbers, or "production-ready".
