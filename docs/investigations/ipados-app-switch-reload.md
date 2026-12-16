# Investigation: the app reloads after Cmd+Tab on iPad Safari

Investigated 2026-12-16 against `main` at `1b0be02`. This is a report only.
No implementation changes were made.

**Evidence labels used below**

- **Confirmed (code)**: read in this repository or in the installed
  dependency. The path and line are cited.
- **Confirmed (doc)**: recorded in this repository's own docs.
- **External**: a third-party report. It was not reproduced here.
- **Hypothesis**: needs the on-iPad test in §9 to settle it.

---

## 1. Executive summary and preliminary verdict

**Verdict (high confidence on the mechanism, medium on the trigger):** the
reloads you see on the **dev site** most likely come from the Vite dev
client. The cause is not iPadOS memory pressure or anything in our app code.
The Vite client installed here (**7.3.8**) runs this sequence:

1. Any drop of its HMR WebSocket that the page did not cause itself makes it
   start polling the server.
2. As soon as one ping succeeds, it calls `location.reload()`
   unconditionally.

The first ping goes out immediately and ignores page visibility. The dev
server is normally still running when the socket dies, so that first ping
succeeds and the page reloads at once. In Vite's design, **any socket loss
means a full reload**. It never asks whether the server restarted or whether
code changed.

So the question narrows to one thing: does backgrounding Safari kill that
WebSocket? It very probably does (§3, H1). A suspended WebKit content
process loses its sockets, and the Replit proxy can drop a silent connection
as well. Both are inferred, not observed. The on-iPad test in §9 settles it
in one session.

**What our application does (confirmed in code):**

- None of our code reloads, remounts or re-authenticates when you return to
  the app.
- Every `visibilitychange` handler we have only re-reads data.
- React Query's `refetchOnWindowFocus` is off globally.
- There is no service worker and no app-level WebSocket or EventSource.

**Production is not affected by the main cause.** The Vite client does not
ship in a build. On the published site, the only reload you should see from
Cmd+Tab is a genuine WebKit process kill. That is rarer, and a lighter page
makes it rarer still.

**The cheapest fix needs no Vite patch.** Vite waits for our own listeners to
finish before it reloads (§2.1, finding D4). A small dev-only listener,
opt-in per device, can therefore stop the reload and show a "dev link
dropped — tap to reload" notice. Desktop behaviour stays unchanged.

**Second objective (recovering from a reload):** the admin moderation
screen keeps nearly everything in React memory. That includes the selected
submission, the filters, the page number, the search, the moderator's note,
the rejection reason and the wording edits. Any reload loses all of it,
whatever the cause. One comment in the code says moderation autosaves
through the shared draft hook, but no moderation component calls that hook
(§2.4).

---

## 2. Findings from the codebase

### 2.1 The Vite dev client (installed version 7.3.8)

| # | Finding | Evidence |
|---|---|---|
| D1 | **Vite 7.3.8** is installed. The workspace catalog pins `vite: ^7.3.8`. | `artifacts/overhype-me/node_modules/vite/package.json`; `pnpm-workspace.yaml:30` |
| D2 | **The socket close event is the only trigger.** It fires `vite:ws:disconnect` only for a socket that had opened. | `vite/dist/client/client.mjs:421-431` |
| D3 | **On `vite:ws:disconnect`, the reload is unconditional:** `if (hasDocument && !willUnload) { console.log("[vite] server connection lost. Polling for restart..."); … await waitForSuccessfulPing(url.href); location.reload(); }`. | `client.mjs:862-871` |
| D4 | **Vite waits for app listeners before that block:** `await hmrClient.notifyListeners(payload.event, payload.data)`, and `notifyListeners` is `await Promise.allSettled(cbs.map((cb) => cb(data)))`. A listener registered with `import.meta.hot.on("vite:ws:disconnect", …)` runs first, and the reload waits until its promise settles. | `client.mjs:861`, `client.mjs:152-155` |
| D5 | **The first ping ignores visibility.** `if (await ping()) return;` runs before the loop that waits while the page is hidden. If the server answers, the reload happens right away. | `client.mjs:1042-1047` |
| D6 | **`willUnload` is set only by `beforeunload`.** A socket killed by the operating system is not an unload, so the reload is not skipped. | `client.mjs:784-787` |
| D7 | **The keep-alive ping runs every `server.hmr.timeout`, default 30 s.** It is a JavaScript timer, so it does not run while the page is suspended. | `client.mjs:440-442`; `vite/dist/node/chunks/config.js:27666` |
| D8 | **Our config sets no `server.hmr` or `server.ws`, so the defaults apply.** The socket host comes from the page URL, which gives `wss://<dev host>:443`. Replit's router carries it. | `artifacts/overhype-me/vite.config.ts` (the `server:` block) |
| D9 | **The dev page is heavy.** `optimizeDeps.noDiscovery: true` serves most modules one file at a time ("over a thousand requests on the home page"). That means many module records plus per-module source maps in the WebKit heap. | `vite.config.ts`, the `optimizeDeps` comment |

### 2.2 Dev infrastructure that can also kill the socket (each one goes through D3)

| # | Finding | Evidence |
|---|---|---|
| I1 | **The dev app stops itself after a few idle minutes and boots in about 30 s.** If you come back to a sleeping server, the ping loop waits and then reloads once the server is up. | `docs/ai-context/replit-environment.md`, *The dev app can be stopped…* (confirmed, doc) |
| I2 | **`dev-supervisor.sh` restarts Vite after a crash.** The documented crash is esbuild thread exhaustion. Every restart drops every client's socket, and each client reloads. | `scripts/dev-supervisor.sh`; `known-failure-patterns.md:745-760` |
| I3 | **The Replit edge proxy sits between Safari and Vite on `*.replit.dev`.** Its idle timeout for WebSockets is not documented in this repo. | Hypothesis. Unable to verify the timeout; the §4 instrumentation would measure it. |
| I4 | **`lazyWithRetry` can force a reload.** It reloads when a lazy route chunk fails twice, with a 10 s cooldown in `sessionStorage`. That can happen in dev if you navigate while Vite is restarting, and in prod if a deploy left stale chunks. It is a second, rarer reload path. | `artifacts/overhype-me/src/lib/lazy-retry.ts` |

### 2.3 Application lifecycle: all reviewed, none reloads on resume

| Mechanism | What it does | Evidence |
|---|---|---|
| React Query defaults | `retry: 1, refetchOnWindowFocus: false`. `refetchOnReconnect` keeps its default (`true`), so an `online` event refetches active queries. That is a refetch, not a remount. | `src/App.tsx:91-98` |
| `visibilitychange` handlers (4) | All re-read data when the page becomes visible: the read-only switch, the support-viewing state, the costs pause, the operations page. | `ReadOnlyNotice.tsx:47`, `SupportViewingBar.tsx:149`, `admin/costsPause.tsx:115`, `admin/operations.tsx:472` |
| Polling | Credits chip and card, AI-picture job status, Library in-flight pictures (3–5 s, only while a job runs), read-only switch, entitlement-version probe. | `CreditsChip.tsx:20`, `AiPictureFlow.tsx:227-289`, `Library.tsx:249`, `lib/replit-auth-web/src/use-auth.ts:216-227` |
| Auth | Loads `/api/auth/user` once at mount and then polls only the entitlement version. Nothing runs on focus or visibility. Its only redirects are the explicit login and logout. | `use-auth.ts:207-265` |
| `focus` / `pageshow` / `pagehide` / `freeze` / `resume` | None registered. (`admin/facts.tsx:137` is a `?focus=` URL parameter, not the event.) | grep across `src/` |
| Service worker | None. | grep `serviceWorker`: no hits |
| App WebSockets / SSE | None. All live data is polled. | grep `new WebSocket`, `EventSource`: no hits |
| `location.reload()` call sites | All are user-initiated or error paths: the Sentry fallback button, AcceptTerms "Reload", leaving admin's view-as-user, support-viewing exit on a 5xx, the photo dialog's load-failure button, and `lazyWithRetry` (I4). | the six files listed in §2.3's grep |
| `beforeunload` | The unsaved-changes guard. Safari on iPadOS generally does not show the leave-page prompt (external, unable to verify here), so it would not protect against D3 in any case. | `src/lib/unsavedChanges.tsx:194` |
| Error monitoring | Sentry with `browserTracingIntegration` at `tracesSampleRate` 1.0 in dev (0.1 in prod), no session replay. This adds a little memory, mostly in dev. | `src/lib/sentry.ts:66-79` |

### 2.4 What survives a reload today

| State | Survives a reload? | Where |
|---|---|---|
| Fact submission draft | ✅ localStorage, 24 h TTL, versioned | `pages/SubmitFact.tsx:128` via `hooks/use-form-draft.ts` |
| Comment draft | ✅ | `components/facts/FactComments.tsx:195` |
| Meme-builder wizard | ✅ sessionStorage, 1 h, versioned. Generation status is rebuilt from the server. | `meme-builder/wizard/state/wizardStorage.ts` |
| Gag edits (admin) | ✅ localStorage `{base, draft}`. Conflict-aware: it compares against the version it started from. | `components/admin/gags/GagsPanel.tsx:532-555` |
| Moderation `stage` / `view` filters | ✅ in the URL | `pages/admin/moderation.tsx:127-132, 1249-1250` |
| Admin facts: the fact a link opens | ✅ `?focus=` in the URL | `pages/admin/facts.tsx:137` |
| **Moderation: selected submission, status filter, page, search** | ❌ `useState` only | `moderation.tsx:1230-1236` |
| **Moderation: note, rejection reason, wording edits, wizard step** | ❌ `useState` only | `moderation.tsx:417-498` |
| **Admin facts: page, search** | ❌ | `facts.tsx` (`useState`) |
| **Visual concept / bubble / strategy edits** | ❌ No storage use found in `VisualConceptCard.tsx` or `BubbleEditor.tsx` | grep for `Storage` |
| Scroll position | ❌ Nothing restores it on a full reload | none |

**The code and its comment disagree.** `components/admin/useEnrichmentJobs.ts:4-22` says autosave for "note, rejection reason, enrichment" goes through `useFormDraft`, "identical for both the moderation modal and the facts admin page". Across `src/`, `useFormDraft` is called only in `SubmitFact.tsx` and `FactComments.tsx`. The comment is stale: either the moderation drafts were removed, or they were never wired.

---

## 3. Ranked root-cause hypotheses

| Rank | Hypothesis | Confidence | Supporting evidence | What would refute it |
|---|---|---|---|---|
| **H1** | **A Vite HMR reload after iPadOS drops the socket while Safari is in the background.** | **High (~75%)** | D3–D6 are confirmed: any socket drop leads to an immediate reload. Dev only. The trigger is external: WebKit content processes are suspended in the background, and WebKit has open reports of WebSockets misbehaving after a background/resume cycle ([WebKit bug 308073](https://bugs.webkit.org/show_bug.cgi?id=308073)). Vite has long-standing reports of Safari/iOS reload loops tied to this path ([vite#4259 mirror](https://fixgraph.netlify.app/issue/gh-vitejs-vite-4259), [vite#9007 mirror](https://github-redirect.dependabot.com/vitejs/vite/issues/9007)). | The published site reloads just as often as dev after short switches; or the breadcrumb in §4 is never written before a reload. |
| H2 | **The same Vite path, triggered by the dev app sleeping (I1) or Vite restarting (I2).** | Medium for longer absences | Confirmed (doc) that the dev app sleeps within minutes. Each event ends in D3. | Reloads happen only after very short absences, while `/api/healthz` stayed up throughout. |
| H3 | **iPadOS ends the WebKit content process (Jetsam) and Safari rebuilds the page.** | Low-medium on dev, low on prod | A general platform behaviour (external). D9 makes the dev page heavier, which raises the odds. | No reload without a Vite breadcrumb, even after long absences while other apps were heavy. |
| H4 | **An app-initiated reload or remount.** | Low | §2.3 found no resume-time reload or remount path. `lazyWithRetry` is possible only if a chunk fetch fails, which needs dev server trouble (H2). | A `lazy-retry` breadcrumb, or a remount without a document reload. |
| H5 | **A refetch, not a reload: data reloads with no state lost.** | Possible as a *perception* | `refetchOnReconnect` plus four visibility re-reads. They refresh lists, but local `useState` would survive. | If form state and the selected submission survive, nothing reloaded. That is a perception issue, not this bug. |

**Observation (David, 2026-12-16):** the reload is *instant*. It happens as
soon as he switches between Claude and Safari, so it does not depend on how
long Safari was away. This fits H1, which predicts an immediate reload (D5).
It argues against H2, since the dev app sleeps only after minutes idle, and
against H3, since iPadOS reclaiming memory would not reliably kill the page
after a few seconds. **The published site does not do it** (David, 2026-12-16). That confirms
H1's distinguishing prediction (§9.1). David chose the simplest response:
make dev behave like production and never reload on its own ("I'm perfectly
happy to reload a page when I need to"). `src/lib/devReloadHold.ts` does
this. Its listener's promise never settles, so Vite's reload never runs. It
has no bar and no switch.

The key distinguishing test needs no code at all. Run the same Cmd+Tab
routine (5 s, 30 s, 2 min, 10 min away) on the dev site and on the published
site.

- **If H1 is right:** dev reloads even after a 5 s absence, and the
  published site almost never does.
- **If H3 dominates:** both reload, mostly after long absences.

The instrumentation in §4 turns "almost never" into a classified record.

---

## 4. Recommended diagnostic instrumentation

### 4.1 Design

**Size and shape.** One small module, `src/lib/lifecycleLog.ts`, about 150
lines. It is imported first in `main.tsx`, it has no dependencies, and it is
on in dev and opt-in in production.

**Where the records go.** Records are written to a `localStorage` ring
buffer of the last ~300 events, about 30 KB. They therefore survive a
reload, a WebKit process kill and a closed tab. Each record holds:

- a timestamp
- the runtime instance ID
- the event
- the **route pattern** (never an ID or any user data)
- a few numbers

**What it records:**

1. **Instance identity.** `crypto.randomUUID()` when the module loads, and
   `performance.timeOrigin`. A new ID with the same tab means a new document.
2. **Navigation type.** `performance.getEntriesByType("navigation")[0].type`
   (`navigate`, `reload` or `back_forward`) on every boot.
3. **Breadcrumbs written just before a known reload.** These turn an
   inferred cause into a confirmed one.
   - **Vite:** `import.meta.hot.on("vite:ws:disconnect", …)` writes
     `{cause:"vite-hmr", hidden: document.hidden, sinceHiddenMs}`
     synchronously. By D4, this runs *before* Vite's reload, so the write is
     guaranteed. It also logs `vite:ws:connect`.
   - **App:** one wrapper `reloadPage(reason)` replaces the six direct
     `location.reload()` calls, including `lazyWithRetry`.
4. **Lifecycle events.** `visibilitychange`, `pagehide` / `pageshow`
   (`persisted`), `online` / `offline`. `freeze` and `resume` are recorded
   where the browser supports them; WebKit does not, so their absence is
   expected.
5. **Suspension measurement.** A heartbeat timestamp is written every 5 s
   while visible and once on `hidden`. On the next `visible`, the module
   records the gap between the last heartbeat and now. A gap much longer
   than 5 s while the page was visible means it was frozen.
6. **React remount.** A counter in the root component's mount effect, keyed
   by the instance ID. A second mount with the same ID is a remount without
   a reload.
7. **Refetch volume.** A `queryClient.getQueryCache().subscribe` counter of
   fetches in the 10 s after each `visible`.
8. **Auth reinitialisation.** A record each time `initialLoad` runs.
9. **Memory, where available.** `performance.memory` exists in Chrome only;
   WebKit has no heap API, so this is recorded as missing on Safari.

### 4.2 Classification on boot (confirmed vs inferred)

The module reads the ring buffer and writes one verdict per document:

| Condition | Verdict | Label |
|---|---|---|
| `vite-hmr` breadcrumb within 30 s before this boot | Vite HMR reload | **Confirmed** |
| `app:<reason>` breadcrumb | App-initiated reload | **Confirmed** |
| `pageshow.persisted === true` | Restored from the back-forward cache, no reload | **Confirmed** |
| Navigation `reload`, no breadcrumb, last record `visibility:hidden` | Reloaded while in the background with no JavaScript warning: **inferred** process kill or Safari restore | **Inferred** |
| Navigation `navigate` to the same URL, last record `hidden` | Same as above, **inferred** | **Inferred** |
| Same instance ID, mount counter > 1 | React remount without a reload | **Confirmed** |
| No new document, a refetch spike after `visible` | Data refetch only | **Confirmed** |

JavaScript gets no event before iPadOS kills a process. That is why the
"process kill" verdict is always an *inference by elimination*: a reload
whose last recorded state was hidden, with no known breadcrumb.

### 4.3 Where you read it on the iPad

Two places, both reachable without a Mac:

- **A "Diagnostics" section on the existing admin Operations page**
  (`pages/admin/operations.tsx`). It reads this browser's buffer and shows
  the per-document verdicts, counts by cause, and the absence gaps. It has
  **Copy report** and **Clear** buttons.
- **A "Send to server" button.** It POSTs the buffer to an admin-only
  endpoint, which logs it as one structured log line. I can then read it
  through the Replit connector's logs without you copying anything. The
  buffer holds route patterns and timings only, so it contains no personal
  data.

---

## 5. Development-specific mitigations

| # | Mitigation | Benefit | Cost | Trade-offs |
|---|---|---|---|---|
| **DM1 (recommended)** | **A per-device "keep page on dev-link loss" switch.** A dev-only `import.meta.hot.on("vite:ws:disconnect")` listener (D4). When `localStorage["dev:holdReload"]` is set on this device, it returns a promise that settles only when you tap a small banner: "Dev server link dropped — tap to reload for the latest code". The switch sits in the §4.3 Diagnostics panel. | Removes H1 and H2 reloads entirely on the iPad. | ~30 lines. No Vite patch; it uses Vite's public custom-event API. | **HMR stays dead until you tap**, so a code change merged meanwhile is not live until then. That is the right default for testing sessions. Desktop is untouched because the switch is per device and off by default. It relies on D4's `await`; a Vite upgrade could change that, and the §4 breadcrumb would show it (a reload with the switch on). |
| DM2 | `server.hmr.timeout` (ping interval) shortened | None for this case: suspended timers do not run (D7). | — | **Not recommended.** |
| DM3 | **A no-WebSocket dev mode.** An env flag sets `server.ws: false`. The client's first connection then fails, D2 never fires, and the page never reloads. | Strong | Small | It is **server-wide**: one Vite process serves desktop and iPad alike, so desktop HMR would be lost too. Only worth it as a separate run command. DM1 is strictly better. |
| DM4 | **A production-build preview** (`vite build` + `vite preview`, already scripted as `serve`) on its own Replit service. | Tests the real bundle and memory profile on the dev database. | Medium: a second artifact service, and a rebuild per change (tens of seconds). | Useful for UAT, not for live iteration. Defer until DM1 is shown to be insufficient. |
| DM5 | Keep the dev app awake (I1) | Avoids H2's 30 s cold boot | — | A platform behaviour; out of scope. DM1 already makes it harmless to an open page. |
| DM6 | Patch Vite's client (`pnpm patch`) to reconnect without a reload | — | High upkeep | **Not recommended.** Vite cannot know which file changes it missed while disconnected, so a silent reconnect would serve stale modules. DM1 makes the reload a deliberate choice instead. |

---

## 6. Production application improvements

| # | Improvement | Why | Cost |
|---|---|---|---|
| PM1 | **Moderation selection and list state in the URL**: `?review=<id>&status=&page=&q=` beside the existing `stage` and `view`. | Survives any reload. Makes links shareable. Costs nothing in storage. The URL is the natural home for "where am I". | Small–medium. Wouter `setLocation` with `replace`. Needs care with the unsaved-changes history guard, which already lets same-path writes through (`unsavedChanges.tsx`, `hold`). |
| PM2 | Same for the admin Facts list (`page`, `q`) | Same | Small |
| PM3 | **Moderation drafts** (note, rejection reason, wording edits) through the existing `useFormDraft`, with a **sessionStorage** adapter keyed by review ID. Use GagsPanel's `{base, draft}` check so a draft written against an older server version is offered, not silently applied. Also fixes §2.4's stale comment. | Recovers in-progress judgements, the highest-value transient state. | Medium |
| PM4 | Restore list scroll on reload: save `scrollY` per route in sessionStorage on `pagehide` and `hidden`, restore after the first data render. | A lost scroll position on long queues | Small |
| PM5 | Keep `refetchOnWindowFocus: false`, and keep `refetchOnReconnect` and the visibility re-reads. | They are correct: they keep stale state out without remounting. | None |
| PM6 | Lower the risk of process kills: nothing urgent in prod (already code-split, charts lazy). Re-check after §9 if H3 shows up on the published site. | — | — |
| PM7 | **Render jobs and AI-picture jobs: do not persist.** The server is authoritative, and the wizard already rebuilds generation status on mount (`wizardStorage.ts` header). | — | None |

---

## 7. State preservation and recovery: what goes where

| Category | Store | Reason |
|---|---|---|
| Location: selected record, filters, sort, page, search, active stage | **URL** | Authoritative and shareable. It survives a reload and a process kill, and needs no expiry or schema version. |
| In-progress text an admin typed (note, reason, wording, prompt or strategy override edits) | **sessionStorage**, keyed by record ID, `{base, draft, savedAt, schemaVersion}`, 24 h expiry | Scoped to the tab, gone when the tab closes, not shared across accounts on the device. A process kill keeps it. |
| Long-lived member drafts (submissions, comments) | **localStorage**, as today | Already in place, versioned and expiring |
| Scroll position | sessionStorage per route | Cheap; stale is harmless |
| Job and render status, moderation outcomes, credits, entitlements | **Server only**; refetch on mount | Persisting them risks showing state that is no longer true |
| Large or binary state (uploaded images before submission) | IndexedDB, *only if* a flow proves it needs it | Not needed today; avoid the complexity |
| Tokens, personal data, payment data | **Never added to storage.** (The existing `auth_token` bearer path is out of scope here.) | Sensitive |

**Rules for anything persisted:**

- a schema version, discarded on mismatch;
- an expiry;
- a base version or `updatedAt` compared with the server's on restore, and
  on conflict, offer it, never apply it automatically;
- cleared on save and on sign-out, as `AuthProfileSync` already does for
  wizard drafts.

---

## 8. Priorities, complexity, trade-offs

| Order | Item | Environment | Complexity | Why this order |
|---|---|---|---|---|
| 0 | **§9 test A**, no code: dev vs published site, same Cmd+Tab routine | both | None | Settles H1 vs H3 in about 15 minutes of your time |
| 1 | **§4 instrumentation** with the Operations panel and "send to server" | dev + prod (opt-in) | Small (one PR) | Turns every later decision into a measured one; also makes DM1 verifiable |
| 2 | **DM1** per-device hold switch | dev | Small | Directly removes the disruption, if H1 or H2 is confirmed |
| 3 | **PM1 + PM3** moderation URL state and drafts | prod | Medium | Recovery value beyond the iPad: crashes, accidental refreshes, deploys |
| 4 | PM2, PM4 | prod | Small | Polish |
| — | DM4 preview environment | dev | Medium | Only if a reload survives DM1 |

---

## 9. Testing and acceptance criteria

### 9.1 Test matrix

Run each cell with absences of **5 s, 30 s, 2 min and 10 min**, 5 switches
each. Record: reloaded yes/no, the §4 verdict, and whether a typed draft
survived.

| Environment | Browser | Prediction if H1 | Prediction if H3 |
|---|---|---|---|
| Ordinary website (a static page) | Safari | No reload at 5 s, rare later | Reloads after long absences |
| **Published Overhype.me** | Safari | Rarely or never | Reloads after long absences |
| **Dev Overhype.me** | Safari | **Reloads even at 5–30 s**, verdict "Vite HMR (confirmed)" | Reloads mostly after long absences, verdict "inferred kill" |
| Dev with DM1 on | Safari | **No reload**; banner on return | Still reloads after long absences |
| Published | Chrome (WebKit on iPadOS) | Same as Safari published | Same |
| Dev | Chrome | Same as Safari dev | Same |
| Production-build preview (if DM4 is built) | Safari | Like published | Like published |

### 9.2 Acceptance criteria

1. **Diagnostics.** After a reload on the iPad, the Operations panel shows a
   verdict for that document, labelled *confirmed* or *inferred*, without a
   Mac. The breadcrumb verdicts match the cause in a controlled test: force a
   Vite restart, press an app reload button, and reload manually.
2. **Avoidable reloads (DM1).** With the switch on, 20 consecutive Cmd+Tab
   round trips of 5 s to 2 min on the dev site cause **zero** reloads, and a
   typed but unsaved moderation note is still on screen. With the switch off
   (and on desktop), behaviour is unchanged: a code edit still hot-updates.
3. **Recoverable reloads (PM1/PM3).** On the published site and on dev, a
   manual reload mid-moderation returns to:
   - the same submission, filters, page and search;
   - the typed note and reason, offered back.

   A draft whose submission changed on the server meanwhile is offered with
   a "changed since" notice, not applied silently.
4. **No regressions.** Desktop HMR is unaffected. The unsaved-changes guard
   still asks on in-app navigation. Sign-out clears every persisted admin
   draft. No ID, name or text from a submission is written to the
   diagnostics buffer.

---

### Sources

- Installed Vite client: `artifacts/overhype-me/node_modules/vite/dist/client/client.mjs` (7.3.8), lines cited above
- [WebKit Bugzilla 308073: WebSocket stuck after background/resume on iOS](https://bugs.webkit.org/show_bug.cgi?id=308073)
- [vitejs/vite#4259, "server connection lost. Polling for restart" reload loop on iOS Safari (mirror)](https://fixgraph.netlify.app/issue/gh-vitejs-vite-4259)
- [lightrun summary of the same issue](https://lightrun.com/answers/vitejs-vite-app-keeps-refreshing-with-log-server-connection-lost-polling-for-restart)
- [vitejs/vite#9007, Safari/Firefox reloading on WebSocket failure (mirror)](https://github-redirect.dependabot.com/vitejs/vite/issues/9007)
