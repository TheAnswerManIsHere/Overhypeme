/**
 * A whole pretend server for one fact's gags screen (prototype, Issue #2235;
 * plan docs/plans/PLAN_FACT_GAG_WORKSPACE.md): the fact in Facts, the same fact
 * as a submission in Moderation, its picture gags, and its video gags with
 * their takes, saved and counted as the real server would. Everything that
 * would be paid for is only counted here (`calls`).
 */
import type { Page } from "@playwright/test";
import { EMPTY_VISUAL_STRATEGY_OVERRIDE, resolveIdentityForms, type FactGagsView, type GagExampleKind, type GagView, type RenderHistoryEntry, type RenderScenarioCard } from "@workspace/api-zod";
import { emptyReelDirection, type ReelDirection, type ReelGagView, type ReelTakeView } from "@workspace/api-zod/reelDirection";
import { reelLineWords, reelScript, type ReelMark, type ReelReadingView } from "@workspace/api-zod/reelVoice";
import { adminFactRow, factSheetOf } from "./adminStubs";

export const FACT = 4101;
export const REVIEW = 501;
const AT = "2026-12-01T12:00:00.000Z";
const long = (words: string, max: number) => `${words} `.repeat(Math.ceil(max / (words.length + 1))).slice(0, max).trim();

/** Every part filled to its limit: the longest direction there can be. */
export function longestDirection(): ReelDirection {
  const d = emptyReelDirection();
  const beat = (n: number) => ({
    happens: long(`STAR drives the ground down and beat ${n} sinks a foot`, 1200), camera: long("Pushes in low along the grass", 600), cut: n === 2, pace: "steady" as const,
    characters: Array.from({ length: 6 }, (_, i) => ({ who: i ? `Bystander ${i}` : "STAR", does: long("hangs on to the bench as it tips", 800), says: i ? "Whoa!" : "Down, Earth", voice: "a dry American accent" })),
  });
  return {
    ...d, setup: { place: long("A city park", 400), time: "Golden hour", weather: "Clear", look: long("Warm", 300), others: long("A jogger and a dog", 600) },
    outfit: { id: null, words: long("a red tracksuit", 400) }, turnedUp: long("Every push sends a shockwave", 800), beats: [beat(1), beat(2), beat(3)],
    sound: { effects: long("a deep boom", 800), music: long("pounding drums", 500) },
  };
}
const shortDirection = (happens: string): ReelDirection => { const d = emptyReelDirection(); return { ...d, setup: { ...d.setup, place: "A park" }, beats: d.beats.map((b) => ({ ...b, happens, camera: "Pushes in." })) }; };

const scene = (text: string) => ({ ...EMPTY_VISUAL_STRATEGY_OVERRIDE, coreSceneOverride: text });
const card = (key: GagExampleKind, attemptId: number, over: Partial<RenderScenarioCard> = {}): RenderScenarioCard => ({
  key: "i2i_male_default", label: key, purpose: "", referenceIdentityType: null, required: key === "male", status: "done", stale: false, latestAttemptId: attemptId, imageUrl: `/api/pretend/picture/${attemptId}`, message: null, ...over,
});

/** A plain hum, `seconds` long, as a sound file. */
function hum(seconds: number): Buffer {
  const rate = 8000, n = rate * seconds, b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(9000 * Math.sin((2 * Math.PI * 120 * i) / rate)), 44 + i * 2);
  return b;
}

export interface WorkspaceStub {
  calls: { renders: Array<{ gagId: number; kinds: string[] }>; approvals: number[]; saves: unknown[]; takes: Array<{ key: string; gagId: number; direction: ReelDirection }>; rejects: unknown[]; approved: unknown[]; asks: unknown[]; ovals: number[]; readings: ReelMark[][] };
  videos: ReelGagView[];
  takes: ReelTakeView[];
  /** The next POST of a take reaches the server and its reply is lost. */
  loseNextTakeReply: () => void;
  finishTakes: () => void;
}

export async function stubWorkspace(page: Page, opts: { text?: string; devSite?: boolean; clip?: Buffer; voice?: { sound: Buffer; words: Array<[from: number, to: number]> }; picture?: Buffer; gags?: number; videos?: number } = {}): Promise<WorkspaceStub> {
  const { text = "{NAME} doesn't do pushups. {SUBJ} {pushes|push} the Earth down.", devSite = true } = opts;
  const calls: WorkspaceStub["calls"] = { renders: [], approvals: [], saves: [], takes: [], rejects: [], approved: [], asks: [], ovals: [], readings: [] };
  const readings: ReelReadingView[] = [];
  const ovals = new Map<number, unknown>();
  let attempt = 910;
  const gags: GagView[] = Array.from({ length: opts.gags ?? 3 }, (_, i) => ({
    id: 11 + i, slot: i + 1, ordinal: i + 1, state: "new", availableToUsers: false, isDefault: i === 0, approvedContent: null, approvedExamples: { male: null, female: null, pet: null },
    grandfathered: false, approvedAt: null, pendingContent: scene(["{NAME} pushes a park down into the ground.", "{NAME} seen from below, holding up the planet.", long("{NAME} does one pushup and the lawn drops", 1500)][i]!),
    pendingExamples: { male: null, female: null, pet: null }, draftRemoved: false, prefilledUntouched: false,
    roles: { male: { live: null, approvedNext: null, working: i === 1 ? null : card("male", 901 + i) }, female: { live: null, approvedNext: null, working: null }, pet: { live: null, approvedNext: null, working: null } },
    descriptions: { published: null, draft: { contentFingerprint: `f${i}`, text: "{NAME} pushes the park down.", reviewed: false, drafting: null, lastError: null, earlierText: null } },
  } as unknown as GagView));
  const history = new Map<number, RenderHistoryEntry[]>(gags.map((g, i) => [g.id, i === 1 ? [] : [901 + i, 801 + i].map((id, k) => entry(id, "male", k ? scene("{NAME} pushes a whole mountain down.") : g.pendingContent!, k))]));
  function entry(attemptId: number, kind: GagExampleKind, gag: NonNullable<GagView["pendingContent"]>, back = 0): RenderHistoryEntry {
    return {
      attemptId, kind, createdAt: new Date(Date.parse(AT) - back * 3_600_000).toISOString(), drawnBy: { userId: "a", name: "Admin" }, roles: back ? [] : ["working"], status: "done", error: null, imageUrl: `/api/pretend/picture/${attemptId}`, gag,
      reference: { identityType: "male", assetVersion: "1" }, engine: { engineId: "gpt-image", fallback: null }, prompt: { compiled: null, requests: [] }, approval: "not_approved", cost: { state: "not_recorded" },
    } as unknown as RenderHistoryEntry;
  }
  let stage = "gags";
  const view = (): FactGagsView => {
    const ready = gags.every((g) => g.pendingExamples.male);
    return { factId: FACT, isActive: false, review: { id: REVIEW, stage } as FactGagsView["review"], gags, maxGags: 3, draftReady: ready ? { ok: true, reason: null } : { ok: false, reason: "Gag 1 needs its male render approved." }, filling: false, fillFailed: false };
  };

  const videos: ReelGagView[] = [longestDirection(), shortDirection("STAR lifts a bus."), shortDirection("STAR folds a sheet.")].slice(0, opts.videos ?? 3)
    .map((direction, i) => ({ id: 31 + i, star: "male", direction, version: 1, chosenTakeId: null, finish: null, removed: false, takes: i ? 0 : 2, latest: i ? null : "done" }));
  const take = (id: number, gagId: number, direction: ReelDirection, over: Partial<ReelTakeView> = {}): ReelTakeView =>
    ({ id, gagId, star: "male", direction, prompt: "One continuous take.", seconds: direction.seconds, priceUsd: 0.48, status: "done", error: null, hasVideo: true, createdAt: AT, ...over });
  const takes: ReelTakeView[] = videos.length ? [take(52, 31, videos[0]!.direction), take(51, 31, { ...videos[0]!.direction, turnedUp: "Nothing is bigger than life." })] : [];
  let lose = false;

  const row = adminFactRow({ id: FACT, text });
  const review = {
    id: REVIEW, submittedText: text, matchingFactId: null, matchingSimilarity: 0, status: "pending", workflowStage: stage, stagingFactId: FACT,
    stagingFact: { id: FACT, isActive: false, enrichmentStatus: "ok", visualConceptStatus: "ok" }, reason: null, adminNote: null, createdAt: AT, reviewedAt: null, submitter: null, matchingFact: null,
    approvedFactId: null, hashtags: ["legend"], enrichment: null, enrichmentStatus: "ok", rendersRunning: false, renderReviewState: null,
  };
  const ideas = {
    status: "ok", current: true, generatedAt: AT, humorNote: null,
    candidates: ["The bench tips", "The city sinks", "The dog flies"].map((title) => ({ title, coreScene: `{NAME} pushes and ${title.toLowerCase()}.`, bubbles: [], whyFunny: "The ground gives way before {OBJ}." })),
  };

  await page.route("**/api/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const p = url.pathname.replace(/^\/api/, "");
    const method = req.method();
    const body = () => req.postDataJSON() as Record<string, unknown>;
    const json = (b: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(b) });
    let m: RegExpExecArray | null;
    if (p === "/auth/user") return json({ user: { id: "a", email: "a@example.test", firstName: "A", role: "admin", isAdmin: true, isRealAdmin: true, userRole: "admin", realUserRole: "admin", membershipTier: "legendary", legalAccepted: true }, role: "admin", realRole: "admin" });
    if (p === "/admin/dashboard/menu") return json({});
    if (/^\/pretend\/picture\//.test(p)) return opts.picture ? route.fulfill({ contentType: opts.picture.toString("utf8", 0, 4) === "<svg" ? "image/svg+xml" : "image/jpeg", body: opts.picture })
      : route.fulfill({ contentType: "image/svg+xml", body: `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><rect width="1024" height="1024" fill="#467"/></svg>` });

    // ── Facts and Moderation ──
    if (p === "/admin/facts") return json({ facts: [row, ...Array.from({ length: 24 }, (_, i) => adminFactRow({ id: 5000 + i, text: `{NAME} fact ${i}.` }))], total: 25, page: 1, limit: 25, attentionCounts: {} });
    if (p === "/admin/facts/ids") return json({ ids: [FACT], truncated: false });
    if (p === "/admin/facts/bulk") return json({ runs: [] });
    if (p === "/admin/reviews") return json({ reviews: [{ ...review, workflowStage: stage }], total: 1, page: 1, limit: 20 });
    if (p === `/admin/reviews/${REVIEW}`) return json({ ...review, workflowStage: stage, visualConcepts: ideas });
    if (p === `/admin/reviews/${REVIEW}/approve-visual-concept`) { stage = "test_renders"; return json({ workflowStage: stage }); }
    if (p === `/admin/reviews/${REVIEW}/reject`) { calls.rejects.push(body()); return json({}); }
    if (p === `/admin/reviews/${REVIEW}/approve-for-production`) { calls.approved.push(body()); return json({}); }
    if (p === `/admin/facts/${FACT}/sheet`) return json({ ...factSheetOf(row, null, null), hasUnpublishedChanges: true });
    if (p === `/admin/facts/${FACT}/history`) return json({ history: [], limit: 500 });
    if (p === `/admin/facts/${FACT}/gag-ideas`) return json(ideas);
    if (p === `/admin/facts/${FACT}/render-history/removed-gags`) return json({ gags: [] });

    // ── Picture gags ──
    if (p === `/admin/facts/${FACT}/gags`) return json(view());
    if (p === `/admin/facts/${FACT}/gags/cast`) return json({ cast: [], castExtraction: null, unboundSpeakers: [] });
    if (p === "/ai/tokenize-enrichment") return json({ results: (body()["entries"] as { path: string; value: string }[]).map((e) => ({ ...e, changed: false, usedLlm: false })) });
    if ((m = /^\/admin\/facts\/\d+\/gags\/(\d+)(?:\/([a-z-]+))?$/.exec(p))) {
      const gag = gags.find((g) => g.id === Number(m![1]))!;
      if (m[2] === "render-history") return json({ gagId: gag.id, entries: history.get(gag.id), nextBefore: null });
      if (m[2] === "renders") {
        const kinds = body()["kinds"] as GagExampleKind[];
        calls.renders.push({ gagId: gag.id, kinds });
        for (const k of kinds) { const id = ++attempt; gag.roles[k] = { ...gag.roles[k], working: card(k, id) }; history.get(gag.id)!.unshift(entry(id, k, gag.pendingContent!)); }
      } else if (m[2] === "approve") {
        const id = Number(body()["attemptId"]);
        calls.approvals.push(id);
        for (const k of ["male", "female", "pet"] as const) if (gag.roles[k].working?.latestAttemptId === id) {
          const ex = { attemptId: id, imageUrl: `/api/pretend/picture/${id}`, outOfDate: null };
          gag.pendingExamples = { ...gag.pendingExamples, [k]: ex };
          gag.roles[k] = { ...gag.roles[k], approvedNext: ex };
        }
      } else if (m[2] === "description") {
        gag.descriptions = { published: null, draft: { ...gag.descriptions!.draft!, text: String(body()["text"]), reviewed: true } } as GagView["descriptions"];
      } else if (method === "PUT") { calls.saves.push(body()["content"]); gag.pendingContent = body()["content"] as GagView["pendingContent"]; }
      return json(view());
    }

    // ── The oval over an example's face ──
    if ((m = /^\/admin\/example-face-masks\/(\d+)$/.exec(p))) {
      const id = Number(m[1]);
      if (method === "PUT") { ovals.set(id, body()); calls.ovals.push(id); }
      return json({ faceMask: ovals.get(id) ?? null });
    }

    // ── Video gags: the dev site's only ──
    if (p.startsWith("/admin/reels/")) {
      if (!devSite) return json({ error: "Not found" }, 404);
      if (p === "/admin/reels/options") return json({ outfits: [] });
      if (p === "/admin/reels/place") return json({ path: `/admin/facts?focus=${FACT}&tab=gags` });
      if (p === "/admin/reels/gags" && method === "GET") return json({ gags: videos, template: text });
      if (p === "/admin/reels/gags") {
        if (videos.filter((v) => !v.removed).length >= 3) return json({ error: "A fact can have 3 video gags. Remove one first." }, 400);
        const made: ReelGagView = { id: 31 + videos.length, star: "male", direction: emptyReelDirection(), version: 1, chosenTakeId: null, finish: null, removed: false, takes: 0, latest: null };
        videos.push(made);
        return json({ gag: made }, 201);
      }
      if ((m = /^\/admin\/reels\/gags\/(\d+)$/.exec(p))) {
        const g = videos.find((v) => v.id === Number(m![1]))!;
        const b = body();
        if (method === "PUT") {
          if (b["version"] !== g.version) return json({ error: "This video gag was changed in another window.", gag: g }, 409);
          Object.assign(g, { star: b["star"], direction: b["direction"], version: g.version + 1 });
        } else Object.assign(g, b);
        return json({ gag: g });
      }
      if ((m = /^\/admin\/reels\/gags\/(\d+)\/finish$/.exec(p))) {
        const g = videos.find((v) => v.id === Number(m![1]))!;
        g.finish = body()["finish"] as ReelGagView["finish"];
        return json({ gag: g });
      }
      if (p === "/admin/reels/readings" && method === "GET") return json({ readings });
      if (p === "/admin/reels/readings") {
        const marks = body()["marks"] as ReelMark[];
        calls.readings.push(marks);
        const script = reelScript(reelLineWords(text, resolveIdentityForms("Alex", "he/him")), marks);
        // Each word half a second, unless real times were given.
        const made: ReelReadingView = {
          id: 70 + readings.length, gagId: Number(body()["gagId"]), marks, text: script.text, status: "done", error: null, createdAt: AT,
          words: script.spoken.map((w, i) => ({ ...w, from: opts.voice?.words[i]?.[0] ?? i * 0.5 + 0.1, to: opts.voice?.words[i]?.[1] ?? i * 0.5 + 0.45 })),
        };
        readings.unshift(made);
        return json({ reading: { ...made, status: "asking" } }, 202);
      }
      if (p.endsWith("/audio")) return route.fulfill({ contentType: "audio/mpeg", body: opts.voice?.sound ?? hum(10) });
      if (p === "/admin/reels/takes" && method === "GET") return json({ takes: takes.filter((t) => t.gagId === Number(url.searchParams.get("gagId"))) });
      if (p === "/admin/reels/takes") {
        const b = body() as unknown as WorkspaceStub["calls"]["takes"][number];
        let made = takes.find((t) => (t as ReelTakeView & { key?: string }).key === b.key);
        if (!made) { calls.takes.push(b); made = { ...take(60 + takes.length, b.gagId, b.direction, { status: "rendering", hasVideo: false }), key: b.key } as ReelTakeView; takes.unshift(made); }
        if (lose) { lose = false; return route.abort("connectionreset"); }
        return json({ take: made }, 202);
      }
      if (p.endsWith("/video")) {
        if (!opts.clip) return json({}, 404);
        // In ranges, as the real server answers: a clip without them cannot be skipped through.
        const from = Number(/^bytes=(\d+)-/.exec(req.headers()["range"] ?? "")?.[1] ?? 0);
        const size = opts.clip.length;
        return route.fulfill({ status: 206, contentType: "video/mp4", headers: { "Accept-Ranges": "bytes", "Content-Range": `bytes ${from}-${size - 1}/${size}` }, body: opts.clip.subarray(from) });
      }
      if (p === "/admin/reels/asks") { calls.asks.push(body()); return json({ state: "done", reading: { pictures: "A man in a park.", unclear: [] }, direction: shortDirection("STAR moves the moon.") }, 202); }
    }
    return json({});
  });
  return {
    calls, videos, takes, loseNextTakeReply: () => { lose = true; },
    finishTakes: () => { for (const t of takes) if (t.status === "rendering") Object.assign(t, { status: "done", hasVideo: true }); },
  };
}
