/**
 * The Reel prompt builder end to end on the server (prototype, Issue #2235;
 * plans PLAN_REEL_PROMPT_BUILDER.md and PLAN_FACT_GAG_WORKSPACE.md, *Done when*), with pretend AI and pretend
 * renders: the whole experiment on an inactive fact, that every paid press
 * pays once whatever is pressed twice or interrupted, and who is refused.
 */
import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import request from "supertest";
import { and, eq, inArray, like } from "drizzle-orm";
import { db } from "@workspace/db";
import { asyncJobsTable, factsTable, pendingReviewsTable, reelGagsTable, reelReadingsTable, reelTakesTable, usersTable } from "@workspace/db/schema";
import { compileReel, type ReelDirection, type ReelGagView, type ReelTakeView } from "@workspace/api-zod/reelDirection";
import { emptyReelFinish, withMark, type ReelReadingView } from "@workspace/api-zod/reelVoice";
import adminReelsRouter, { byteRange } from "../routes/adminReels.js";
import { REEL_TAKE_QUEUE, __setReelTimingForTest, runReelTake } from "../lib/reels/takes.js";
import { FalHttpError, __setRenderFalForTest, type RenderFal } from "../lib/renderFalTransport.js";
import { __getReferenceFalUploadForTest, __setReferenceFalUploadForTest } from "../lib/defaultReferenceResolver.js";
import { __setUtilityLLMClientForTest, llmMaxRetriesInScope } from "../lib/utilityLLM.js";
import { buildTestApp } from "./helpers/buildTestApp.js";

const PREFIX = "treel-";
const CLIP = Buffer.from("0123456789pretend-clip");
const ENV = ["STORAGE_BACKEND", "STORAGE_DOUBLE_DIR", "PRIVATE_OBJECT_DIR", "REPLIT_DEPLOYMENT"] as const;
const kept: Record<string, string | undefined> = {};
let dir: string;
let keptUpload: ReturnType<typeof __getReferenceFalUploadForTest>;

const beat = (happens: string, says = "") => ({ happens, characters: [{ who: "STAR", does: "drives down", says, voice: says ? "a dry American accent" : "" }], camera: "Pushes in.", cut: false, pace: "steady" });
const DRAFT = {
  setup: { place: "a park", time: "dawn", weather: "clear", look: "warm", others: "a dog" }, wardrobe: "a red tracksuit", turnedUp: "shockwaves",
  beat1: beat("STAR kneels."), beat2: beat("The Earth drops.", "Down, Earth"), beat3: { ...beat("The dog barks.", "Woah"), characters: [{ who: "STAR", does: "goes on", says: "Woah", voice: "loud" }, { who: "A jogger", does: "flies past", says: "Woah!", voice: "a startled American accent" }, { who: "A guard", does: "falls over", says: "a whole sentence nobody wrote", voice: "loud" }] },
  effects: "booms", music: "drums", seconds: 12,
};

/** The pretend AI: what it was asked, and what it answers. */
let asked: Array<{ name: string; user: string; retries: number | undefined }>;
let answer: (name: string) => unknown;
let hold: Promise<void> | null;
/** The pretend fal: every paid submission, and how it behaves. */
let sent: Array<Record<string, unknown>>;
let submit: () => Promise<string>;
let state: string;
let finished: () => unknown;

const ok = () => ({ video: { url: `data:video/mp4;base64,${CLIP.toString("base64")}` } });

describe("the Reels page's server", () => {
  let admin: string, member: string, factId: number, gagId: number;
  const app = (userId: string) => request(buildTestApp({ kind: "authenticated", userId }, adminReelsRouter));

  before(async () => {
    for (const k of ENV) kept[k] = process.env[k];
    dir = mkdtempSync(join(tmpdir(), "reels-"));
    Object.assign(process.env, { STORAGE_BACKEND: "local-double", STORAGE_DOUBLE_DIR: dir, PRIVATE_OBJECT_DIR: "/test-bucket/private" });
    keptUpload = __getReferenceFalUploadForTest();
    let n = 0;
    __setReferenceFalUploadForTest(async () => `https://pictures.test/${++n}.jpg`);
    __setReelTimingForTest({ pollMs: 1, waitLimitMs: 20 });
    __setUtilityLLMClientForTest({ chat: { completions: { create: async (req: { response_format: { json_schema: { name: string } }; messages: Array<{ content: string }> }) => {
      const name = req.response_format.json_schema.name;
      asked.push({ name, user: req.messages[1]!.content, retries: llmMaxRetriesInScope() });
      await hold;
      return { choices: [{ finish_reason: "stop", message: { content: JSON.stringify(answer(name)) } }] };
    } } } } as never);
    __setRenderFalForTest({
      submit: async (_e, input) => { sent.push(input); return submit(); },
      status: async () => state, result: async () => finished(), history: async () => [],
    } satisfies RenderFal);
    [admin, member] = await Promise.all([true, false].map(async (isAdmin) => {
      const id = `${PREFIX}${randomUUID()}`;
      await db.insert(usersTable).values({ id, email: `${id}@example.test`, profileImageUrl: null, isAdmin });
      return id;
    })) as [string, string];
    const [f] = await db.insert(factsTable).values({ text: `{NAME} {doesn't|don't} do pushups. {SUBJ} {says|say} "Down, Earth" zzreel${Date.now()}.`, isActive: false }).returning({ id: factsTable.id });
    factId = f!.id;
    gagId = (await addGag()).body.gag.id;
  });
  beforeEach(() => {
    asked = []; sent = []; hold = null; state = "COMPLETED"; finished = ok;
    submit = async () => `req-${sent.length}`;
    answer = (name) => ({ reel_direction: DRAFT, reel_reading: { pictures: "A man in a park.", unclear: ["Where the dog is."] } } as Record<string, unknown>)[name] ?? { text: "Races round STAR." };
  });
  after(async () => {
    __setReelTimingForTest(null);
    __setUtilityLLMClientForTest(null);
    __setRenderFalForTest(null);
    __setReferenceFalUploadForTest(keptUpload);
    for (const k of ENV) { if (kept[k] === undefined) delete process.env[k]; else process.env[k] = kept[k]; }
    const takes = await db.delete(reelTakesTable).where(eq(reelTakesTable.factId, factId)).returning({ id: reelTakesTable.id });
    if (takes.length) await db.delete(asyncJobsTable).where(and(eq(asyncJobsTable.queue, REEL_TAKE_QUEUE), inArray(asyncJobsTable.dedupeKey, takes.map((t) => `reel_take:${t.id}`))));
    await db.delete(reelReadingsTable).where(eq(reelReadingsTable.gagId, gagId));
    await db.delete(reelGagsTable).where(eq(reelGagsTable.factId, factId));
    await db.delete(factsTable).where(eq(factsTable.id, factId));
    await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`));
    rmSync(dir, { recursive: true, force: true });
  });

  const newKey = () => randomUUID();
  const addGag = () => app(admin).post("/api/admin/reels/gags").send({ factId });
  const gags = async (): Promise<ReelGagView[]> => (await app(admin).get(`/api/admin/reels/gags?factId=${factId}`)).body.gags;
  const save = (id: number, version: number, direction: ReelDirection, star = "male") => app(admin).put(`/api/admin/reels/gags/${id}`).send({ version, star, direction });
  const patch = (id: number, body: object) => app(admin).patch(`/api/admin/reels/gags/${id}`).send(body);
  const ask = async (body: object, key = newKey()) => {
    const first = await app(admin).post("/api/admin/reels/asks").send({ key, factId, star: "male", shape: "wide", ...body });
    assert.equal(first.status, 202, JSON.stringify(first.body));
    for (let i = 0; i < 200; i++) {
      const r = await app(admin).get(`/api/admin/reels/asks/${key}`);
      if (r.body.state !== "working") return r.body;
      await new Promise((x) => setTimeout(x, 5));
    }
    throw new Error("the ask never finished");
  };
  const render = async (direction: ReelDirection, key = newKey()): Promise<ReelTakeView> => {
    const r = await app(admin).post("/api/admin/reels/takes").send({ key, gagId, star: "male", direction });
    assert.equal(r.status, 202, JSON.stringify(r.body));
    return r.body.take;
  };
  const work = (id: number) => runReelTake({ takeId: id });
  const takes = async (): Promise<ReelTakeView[]> => (await app(admin).get(`/api/admin/reels/takes?gagId=${gagId}`)).body.takes;
  const take = async (id: number) => (await takes()).find((t) => t.id === id)!;

  it("runs the whole experiment on an inactive fact", async () => {
    const drafted: ReelDirection = (await ask({ kind: "draft" })).direction;
    assert.match(asked[0]!.user, /STAR doesn't do pushups/);
    assert.equal(drafted.beats[1]!.characters[0]!.says, "Down, Earth", "the fact's own words are spoken");
    assert.deepEqual(drafted.beats[2]!.characters.map((c) => c.says), ["", "Woah!", ""], "a bystander may shout; the star says only the fact's words, and nobody makes a speech");

    const read = await ask({ kind: "read", direction: drafted });
    assert.deepEqual(read.reading, { pictures: "A man in a park.", unclear: ["Where the dog is."] });
    assert.equal(asked[1]!.user, compileReel(drafted, "male", null).prompt, "the reader sees the prompt and nothing else");

    const suggested: ReelDirection = (await ask({ kind: "suggest", part: "beat1.camera", direction: drafted })).direction;
    assert.deepEqual(suggested, { ...drafted, beats: drafted.beats.map((b, i) => (i === 0 ? { ...b, camera: "Races round STAR." } : b)) });

    const one = await render(drafted);
    assert.equal((await work(one.id)).ok, true);
    const longer: ReelDirection = { ...suggested, seconds: 20, beats: suggested.beats.map((b, i) => ({ ...b, pace: i === 1 ? "linger" : "quick" })) };
    const two = await render(longer);
    assert.equal((await work(two.id)).ok, true);
    assert.equal(sent.length, 2);
    assert.equal(sent[1]!["duration"], 20);
    assert.match(String(sent[1]!["prompt"]), / to 20 seconds:/);
    assert.equal(two.priceUsd, 0.8);

    const list = await takes();
    assert.deepEqual(list.map((t) => [t.id, t.status, t.hasVideo]), [[two.id, "done", true], [one.id, "done", true]]);

    // A fresh start from the older take: a third take, and the older one as it was.
    const three = await render(list[1]!.direction);
    assert.notEqual(three.id, one.id);
    const { direction, prompt } = await take(one.id);
    assert.deepEqual({ direction, prompt }, { direction: drafted, prompt: one.prompt });
  });

  it("asks the AI once for a press however often it arrives, with the retries off", async () => {
    let release!: () => void;
    hold = new Promise((r) => { release = r; });
    const key = newKey();
    const body = { key, factId, star: "male", shape: "wide", kind: "draft" };
    await Promise.all([1, 2, 3].map(() => app(admin).post("/api/admin/reels/asks").send(body).expect(202)));
    release();
    assert.equal((await ask({ kind: "draft" }, key)).state, "done");
    assert.equal(asked.length, 1);
    assert.equal(asked[0]!.retries, 0);
  });

  it("does not ask again when the AI does not answer", async () => {
    answer = () => { throw new Error("timeout"); };
    const key = newKey();
    assert.equal((await ask({ kind: "draft" }, key)).state, "failed");
    assert.equal((await ask({ kind: "draft" }, key)).state, "failed");
    assert.equal(asked.length, 1);
    assert.equal((await app(admin).get(`/api/admin/reels/asks/${newKey()}`)).status, 404);
  });

  const direction = (): ReelDirection => ({
    setup: { place: "a park", time: "", weather: "", look: "", others: "" }, outfit: { id: null, words: "" }, turnedUp: "", seconds: 8, shape: "tall", sound: { effects: "", music: "" },
    beats: [1, 2, 3].map(() => ({ happens: "STAR waits.", characters: [], camera: "Pushes in.", cut: false, pace: "steady" as const })),
  });

  it("a double press is one take and one job; a new press with the same words is a new take", async () => {
    const key = newKey();
    const both = await Promise.all([render(direction(), key), render(direction(), key)]);
    assert.equal(both[0].id, both[1].id);
    const jobs = await db.select({ id: asyncJobsTable.id }).from(asyncJobsTable).where(eq(asyncJobsTable.dedupeKey, `reel_take:${both[0].id}`));
    assert.equal(jobs.length, 1);
    assert.notEqual((await render(direction())).id, both[0].id);
  });

  it("collects a render interrupted after its receipt without paying again", async () => {
    const t = await render(direction());
    state = "IN_PROGRESS";
    assert.equal((await work(t.id)).ok, false);
    assert.equal((await take(t.id)).status, "rendering");
    state = "COMPLETED";
    assert.equal((await work(t.id)).ok, true);
    assert.equal((await work(t.id)).ok, true, "a finished take has nothing left to do");
    assert.equal(sent.length, 1);
    assert.equal(sent[0]!["aspect_ratio"], "9:16");
  });

  it("leaves a take unresolved when nobody knows whether fal has it, and never sends it again", async () => {
    const stopped = await render(direction());
    await db.update(reelTakesTable).set({ status: "sending" }).where(eq(reelTakesTable.id, stopped.id));
    await work(stopped.id); await work(stopped.id);
    assert.equal(sent.length, 0);
    assert.equal((await take(stopped.id)).status, "unresolved");

    const lost = await render(direction());
    submit = async () => { throw new TypeError("fetch failed"); };
    await work(lost.id); await work(lost.id);
    assert.equal(sent.length, 1);
    assert.equal((await take(lost.id)).status, "unresolved");
    await app(admin).post(`/api/admin/reels/takes/${lost.id}/collect`).expect(202);
    await work(lost.id);
    assert.equal(sent.length, 1);
  });

  it("says why when fal turns a take down, before or after taking it", async () => {
    const refusal = new FalHttpError("no", 422, { detail: [{ type: "content_policy_violation", msg: "too violent" }] });
    const a = await render(direction());
    submit = async () => { throw refusal; };
    await work(a.id);
    assert.match((await take(a.id)).error!, /content policy \(too violent\)/);
    assert.equal((await take(a.id)).status, "failed");
    const b = await render(direction());
    submit = async () => "req-b";
    finished = () => { throw refusal; };
    await work(b.id);
    assert.equal((await take(b.id)).status, "failed");
  });

  it("sends a picked outfit as its own picture, and refuses one that does not fit the star", async () => {
    const dressed = { ...direction(), outfit: { id: "ringmaster", words: "ignored" } };
    const t = await render(dressed);
    await work(t.id);
    assert.equal((sent[0]!["reference_image_urls"] as string[]).length, 2);
    assert.match(String(sent[0]!["prompt"]), /@Image2 shows a costume/);
    const wrong = await app(admin).post("/api/admin/reels/takes").send({ key: newKey(), gagId, star: "nonhuman_animal", direction: dressed });
    assert.equal(wrong.status, 400);
    assert.match(wrong.body.error, /does not fit this star/);
  });

  it("serves the clip whole and in parts", async () => {
    const t = await render(direction());
    await app(admin).get(`/api/admin/reels/takes/${t.id}/video`).expect(404);
    await work(t.id);
    const whole = await app(admin).get(`/api/admin/reels/takes/${t.id}/video`).buffer(true).expect(200);
    assert.deepEqual(whole.body, CLIP);
    const part = await app(admin).get(`/api/admin/reels/takes/${t.id}/video`).set("Range", "bytes=2-5").buffer(true).expect(206);
    assert.equal(part.headers["content-range"], `bytes 2-5/${CLIP.length}`);
    assert.equal(part.body.toString(), "2345");
    await app(admin).get(`/api/admin/reels/takes/${t.id}/video`).set("Range", "bytes=9999-").expect(416);
    assert.deepEqual(byteRange("bytes=-4", 10), { start: 6, end: 9 });
  });

  it("saves a video gag with its fact, and one window never writes over another's newer words", async () => {
    const [gag] = await gags();
    const mine = direction();
    const first = await save(gag!.id, gag!.version, mine, "female").then((r) => r.body.gag as ReelGagView);
    assert.deepEqual([(await gags())[0]!.direction, first.star, first.version], [mine, "female", gag!.version + 1], "typed in one browser, there in another");
    const theirs = { ...mine, turnedUp: "from the other window" };
    const late = await save(gag!.id, gag!.version, theirs);
    assert.equal(late.status, 409);
    assert.deepEqual([late.body.gag.direction, (await gags())[0]!.direction], [mine, mine]);
    await save(gag!.id, first.version, theirs).expect(200);
    const again = await save(gag!.id, first.version, theirs).expect(200);
    assert.equal(again.body.gag.version, first.version + 1, "a save whose answer was lost is not a clash with itself");
  });

  it("holds three video gags, even added at once; a removed one frees its place and can come back with its takes", async () => {
    const added = await Promise.all([1, 2, 3].map(() => addGag().then((r) => r.status)));
    assert.deepEqual(added.sort(), [201, 201, 400]);
    const all = await gags();
    assert.equal(all.length, 3);
    assert.match((await addGag()).body.error, /can have 3 video gags/);
    await patch(all[0]!.id, { removed: true }).expect(200);
    assert.equal((await app(admin).post("/api/admin/reels/takes").send({ key: newKey(), gagId: all[0]!.id, star: "male", direction: direction() })).status, 404);
    const fourth = (await addGag().expect(201)).body.gag as ReelGagView;
    assert.equal((await patch(all[0]!.id, { removed: false })).status, 400);
    await patch(fourth.id, { removed: true }).expect(200);
    await patch(all[0]!.id, { removed: false }).expect(200);
    const back = (await gags()).find((g) => g.id === all[0]!.id)!;
    assert.deepEqual([back.removed, back.takes > 0], [false, true]);
  });

  it("chooses a finished take of its own gag, and a newer take never replaces it", async () => {
    const one = await render(direction());
    assert.equal((await patch(gagId, { chosenTakeId: one.id })).status, 400, "not finished yet");
    await work(one.id);
    const other = (await gags()).find((g) => g.id !== gagId && !g.removed)!;
    assert.equal((await patch(other.id, { chosenTakeId: one.id })).status, 400, "another gag's take");
    await patch(gagId, { chosenTakeId: one.id }).expect(200);
    await work((await render(direction())).id);
    assert.equal((await gags()).find((g) => g.id === gagId)!.chosenTakeId, one.id);
    assert.deepEqual((await app(admin).get(`/api/admin/reels/takes?gagId=${other.id}`)).body.takes, [], "a gag shows only its own takes");
  });

  it("reads the fact aloud once a press, keeps its sound and word times, and saves how it is finished", async () => {
    const letters = (script: string) => ({ characters: [...script], character_start_times_seconds: [...script].map((_, i) => i / 10), character_end_times_seconds: [...script].map((_, i) => (i + 1) / 10) });
    let script = "";
    finished = () => ({ audio: { url: `data:audio/mpeg;base64,${CLIP.toString("base64")}` }, timestamps: [letters(script)] });
    submit = async () => { script = String(sent.at(-1)!["text"]); return "voice-1"; };
    const marks = withMark([], 2, { stress: true, pause: "long" });
    const post = (key: string) => app(admin).post("/api/admin/reels/readings").send({ key, gagId, marks });
    const settled = async (id: number): Promise<ReelReadingView> => {
      for (let i = 0; i < 200; i++) {
        const r = (await app(admin).get(`/api/admin/reels/readings?gagId=${gagId}`)).body.readings.find((x: ReelReadingView) => x.id === id);
        if (r.status !== "asking") return r;
        await new Promise((x) => setTimeout(x, 5));
      }
      throw new Error("the reading never finished");
    };
    const key = newKey();
    const [a, b] = [await post(key), await post(key)];
    assert.equal(a.body.reading.id, b.body.reading.id);
    const done = await settled(a.body.reading.id);
    assert.equal(sent.length, 1, "one press, one reading");
    assert.equal(sent[0]!["voice"], "Brian");
    assert.match(script, /Alex doesn't \[strong emphasis\] DO\. \[long pause\] Pushups\. he says/);
    assert.equal(done.status, "done", done.error ?? "");
    assert.deepEqual(done.words.slice(0, 3).map((w) => w.text), ["Alex", "doesn't", "do"], "the captions get the fact's own words");
    assert.ok(done.words.every((w, i) => w.from < w.to && (i === 0 || w.from > done.words[i - 1]!.to - 1e-9)));
    assert.deepEqual((await app(admin).get(`/api/admin/reels/readings/${done.id}/audio`)).body, CLIP);

    // Times that do not fit the words are never guessed at.
    finished = () => ({ audio: { url: `data:audio/mpeg;base64,${CLIP.toString("base64")}` }, timestamps: [letters("something else")] });
    assert.match((await settled((await post(newKey())).body.reading.id)).error!, /did not match the fact/);
    submit = async () => { throw new FalHttpError("no", 402, {}); };
    assert.match((await settled((await post(newKey())).body.reading.id)).error!, /turned the request away/);

    const finish = { ...emptyReelFinish(), marks, readingId: done.id, pacing: { [done.id]: { waits: [0.5, 1.2], speeds: [1, 1.1] } } };
    assert.equal((await app(admin).put(`/api/admin/reels/gags/${gagId}/finish`).send({ finish })).status, 200);
    assert.deepEqual((await gags()).find((g) => g.id === gagId)!.finish, finish);
    assert.equal((await app(admin).put(`/api/admin/reels/gags/${gagId}/finish`).send({ finish: { ...finish, captions: { ...finish.captions, y: 400 } } })).status, 400);
  });

  it("leads the old page's address to the fact in Facts, or to its review", async () => {
    const at = async () => { const r = await app(admin).get(`/api/admin/reels/place?factId=${factId}`); return [r.status, r.body.path]; };
    assert.deepEqual(await at(), [404, undefined]);
    const [review] = await db.insert(pendingReviewsTable).values({ submittedText: "{NAME} waits.", submittedById: admin, stagingFactId: factId } as never).returning({ id: pendingReviewsTable.id });
    assert.deepEqual(await at(), [200, `/admin/moderation?review=${review!.id}`]);
    await db.delete(pendingReviewsTable).where(eq(pendingReviewsTable.id, review!.id));
    await db.update(factsTable).set({ approvedAt: new Date(), approvalSource: "moderator" } as never).where(eq(factsTable.id, factId));
    assert.deepEqual(await at(), [200, `/admin/facts?focus=${factId}&tab=gags`]);
  });

  it("is refused to a member, and is not there on a published site", async () => {
    const id = (await takes())[0]!.id;
    const calls = (userId: string) => [
      () => app(userId).get("/api/admin/reels/options"), () => app(userId).get(`/api/admin/reels/place?factId=${factId}`), () => app(userId).get(`/api/admin/reels/takes?gagId=${gagId}`),
      () => app(userId).get(`/api/admin/reels/gags?factId=${factId}`), () => app(userId).post("/api/admin/reels/gags").send({ factId }),
      () => app(userId).put(`/api/admin/reels/gags/${gagId}`).send({ version: 1, star: "male", direction: direction() }), () => app(userId).patch(`/api/admin/reels/gags/${gagId}`).send({ removed: true }),
      () => app(userId).post("/api/admin/reels/asks").send({ key: newKey(), factId, star: "male", shape: "wide", kind: "draft" }), () => app(userId).get(`/api/admin/reels/asks/${newKey()}`),
      () => app(userId).post("/api/admin/reels/takes").send({ key: newKey(), gagId, star: "male", direction: direction() }),
      () => app(userId).post(`/api/admin/reels/takes/${id}/collect`), () => app(userId).get(`/api/admin/reels/takes/${id}/video`),
      () => app(userId).put(`/api/admin/reels/gags/${gagId}/finish`).send({ finish: emptyReelFinish() }), () => app(userId).get(`/api/admin/reels/readings?gagId=${gagId}`),
      () => app(userId).post("/api/admin/reels/readings").send({ key: newKey(), gagId, marks: [] }), () => app(userId).get("/api/admin/reels/readings/1/audio"),
    ];
    assert.equal(calls(admin).length, 16, "every route is asked");
    for (const c of calls(member)) assert.equal((await c()).status, 403);
    process.env.REPLIT_DEPLOYMENT = "1";
    try {
      for (const c of calls(admin)) { const r = await c(); assert.deepEqual([r.status, r.body.error], [404, "Not found"]); }
    } finally { delete process.env.REPLIT_DEPLOYMENT; }
    assert.equal(asked.length + sent.length, 0);
  });
});
