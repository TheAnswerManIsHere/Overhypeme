/**
 * What the AI spending acceptance tests need from the acceptance server (plan
 * docs/plans/PLAN_AI_SPEND_ALERT.md, *Testing Plan*; Issue #2071). Installed
 * only by the acceptance launcher, which refuses any database not marked as a
 * test one, any vendor credential and any production boot.
 *
 * The specs never plant spending in a table they would have to know: a member
 * checks a real photo, draws a real AI Image or presses Max it, and this says
 * what the AI answered and what that call cost. The cost then travels the
 * product's own recording path, so a spec proves the figure the product keeps.
 *
 * A directory is the channel, so the browser spec needs no extra port:
 *  - `controls.json` (written by the spec, read at every call): the prices and
 *    the answers of the next calls. Absent, every call is cheap and passes.
 *  - `looks/<mark>.json` (written by the spec): what the look at one finished AI
 *    Image answers (docs/plans/PLAN_ONE_BUILDER.md, increment 7), found by a mark
 *    the spec put in its own fact's scene, so tests that run at once never
 *    share an answer. `looks.jsonl` (written here): each look that was asked.
 *  - `alerts.jsonl` (written here): every operational alert the server would
 *    have sent to David's phone, one per line, in order.
 *  - `database-url` (written here): the fresh marked database, for a spec that
 *    sets up what already exists today (an old cost, a pack of Hypium).
 *  - `storage-dir` (written here): the stack's storage double, for a spec that
 *    needs a stored file to exist, or to be gone.
 */
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { sql } from "drizzle-orm";
import type { PictureBox } from "@workspace/api-zod";
import { db } from "@workspace/db";

export interface SpendControls {
  /** What one submission of each kind costs, in dollars. */
  usd?: Partial<Record<"photoCheck" | "draw" | "safetyCheck" | "look" | "enlarge", number>>;
  /** The finished picture fails its safety check, so the picture ends and its Hypium returns. */
  refusePictures?: boolean;
  /** Every safety check answers with a fault instead of a verdict. */
  safetyCheckFails?: boolean;
  /** How long an engine takes to draw, so a spec can act while a picture is being drawn. */
  drawMs?: number;
}

/** One fact's finished pictures: how big the engine draws them, and what the look at each answers. */
export interface ScriptedLook {
  boxes?: PictureBox[];
  /** The answer's exact words instead, for one no code can read. */
  raw?: string;
  /** How long the look takes. */
  afterMs?: number;
  /** The engine draws this size, whatever was asked for. */
  drawn?: { width: number; height: number };
}

const CLASSIFIER = "fal-ai/imageutils/nsfw";
const isUpscaler = (endpoint: string) => /upscale/.test(endpoint);

let dir = "";

export function readControls(from = dir): SpendControls {
  try {
    return JSON.parse(fs.readFileSync(path.join(from, "controls.json"), "utf8")) as SpendControls;
  } catch {
    return {};
  }
}

const PRICES: Required<NonNullable<SpendControls["usd"]>> = { photoCheck: 0.002, draw: 0.066, safetyCheck: 0.001, look: 0.0005, enlarge: 0.01 };

/** The price the spec set for a kind of call, else about what it really costs. */
function price(kind: keyof typeof PRICES): number {
  return readControls().usd?.[kind] ?? PRICES[kind];
}

/** A plain picture of the asked size, as an engine returns one. */
async function picture(width: number, height: number): Promise<{ url: string; width: number; height: number; content_type: string }> {
  const bytes = await sharp({ create: { width, height, channels: 3, background: { r: 200, g: 90, b: 20 } } }).png().toBuffer();
  return { url: `data:image/png;base64,${bytes.toString("base64")}`, width, height, content_type: "image/png" };
}

/** The size the newest Max it run planned: its request names a factor, never a size. */
async function plannedEnlargement(): Promise<{ width: number; height: number }> {
  const rows = (await db.execute(sql`
    SELECT intended_width AS width, intended_height AS height FROM picture_enlargements
    WHERE intended_width IS NOT NULL ORDER BY id DESC LIMIT 1`)).rows as Array<{ width: number; height: number }>;
  if (!rows[0]) throw new Error("[spend controls] an upscaler was called with no Max it run planned");
  return rows[0];
}

/** The name of the answer shape an OpenAI request asks for. */
const answerShapeOf = (request: unknown): string | undefined =>
  (request as { response_format?: { json_schema?: { name?: string } } } | null)?.response_format?.json_schema?.name;

/** Whether an OpenAI request is the photo check, by the answer shape it asks for. */
const asksWhoIsInThePhoto = (request: unknown): boolean => answerShapeOf(request) === "source_image_classification";

/** Whether an OpenAI request is the look for heads and bubbles, by the answer shape it asks for. */
const asksWhereThingsAre = (request: unknown): boolean => answerShapeOf(request) === "picture_layout"; // LOOK_SCHEMA_NAME in lib/memberPictures/look.ts, which this file must not load before the server is set up

/** The spec's mark in a request that carries its fact's scene, and what it set for it. */
function lookFor(request: unknown): { mark: string | null; look: ScriptedLook } {
  const mark = /look-[0-9a-f]{12}/.exec(JSON.stringify(request) ?? "")?.[0] ?? null;
  if (!mark) return { mark, look: {} };
  try {
    return { mark, look: JSON.parse(fs.readFileSync(path.join(dir, "looks", `${mark}.json`), "utf8")) as ScriptedLook };
  } catch {
    return { mark, look: {} };
  }
}

/** The answer in the shape the look's schema asks the model for. */
const asLayoutAnswer = (boxes: PictureBox[]): string =>
  JSON.stringify({ items: boxes.map((b) => ({ kind: b.kind === "star" ? "star_head" : b.kind, box_2d: [b.y, b.x, b.y + b.h, b.x + b.w].map((n) => n * 1000) })) });

let photoChecks = 0;
let looks = 0;

/** The engine that draws a look is asked for a shape at about a megapixel, not for an exact size. */
function shapeAsked(input: Record<string, unknown>): { width: number; height: number } | undefined {
  const [w, h] = String(input["aspect_ratio"] ?? "").split(":").map(Number);
  if (!w || !h || !("num_images" in input)) return undefined;
  const side = Math.sqrt((1024 * 1024) / (w * h));
  return { width: Math.round((w * side) / 16) * 16, height: Math.round((h * side) / 16) * 16 };
}

/** The members' own calls only; anything else still needs its recording. */
export async function scriptedAnswer(kind: string, target: string, request: unknown): Promise<unknown | undefined> {
  if (kind === "fal.storage.upload") return {};
  if (kind === "openai.chat" && asksWhoIsInThePhoto(request)) {
    photoChecks += 1;
    const verdict = {
      subjectKind: "human_face", confidence: "high", hasUsableHumanFace: true, hasUsableSubject: true, subjectCount: 1,
      subjectDescription: "one person facing the camera", suggestedRenderMode: "human_identity_i2i", warnings: [], plainlyChild: false,
    };
    return {
      id: `scripted-photo-check-${photoChecks}`, object: "chat.completion", model: target,
      choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: JSON.stringify(verdict) } }],
      usage: { prompt_tokens: 1000, completion_tokens: 100, total_tokens: 1100 },
    };
  }
  if (kind === "openai.chat" && asksWhereThingsAre(request)) {
    looks += 1;
    const { mark, look } = lookFor(request);
    fs.appendFileSync(path.join(dir, "looks.jsonl"), JSON.stringify({ mark }) + "\n");
    if (look.afterMs) await new Promise((r) => setTimeout(r, look.afterMs));
    return {
      id: `scripted-look-${looks}`, object: "chat.completion", model: target,
      choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: look.raw ?? asLayoutAnswer(look.boxes ?? []) } }],
      usage: { prompt_tokens: 1000, completion_tokens: 100, total_tokens: 1100 },
    };
  }
  if (kind !== "fal.subscribe") return undefined;
  const input = ((request as { input?: Record<string, unknown> } | null)?.input ?? {}) as Record<string, unknown>;
  if (target === CLASSIFIER) {
    const controls = readControls();
    // A finished picture is checked at the engine's own address; an upload at the copy we stored there.
    const finished = String(input["image_url"] ?? "").startsWith("data:");
    if (controls.safetyCheckFails) throw new Error("[spend controls] the safety check could not run");
    return { data: { nsfw_probability: controls.refusePictures && finished ? 0.99 : 0.0002 }, requestId: `scripted-${Date.now()}` };
  }
  if (isUpscaler(target)) {
    const { width, height } = await plannedEnlargement();
    return { data: { image: await picture(width, height), images: [await picture(width, height)] }, requestId: `scripted-${Date.now()}` };
  }
  const size = (input["image_size"] as { width?: number; height?: number } | undefined) ?? shapeAsked(input);
  if (!size?.width || !size.height) return undefined;
  const { drawMs } = readControls();
  if (drawMs) await new Promise((r) => setTimeout(r, drawMs));
  const drawn = lookFor(request).look.drawn ?? { width: size.width, height: size.height };
  return { data: { images: [await picture(drawn.width, drawn.height)] }, requestId: `scripted-${Date.now()}` };
}

/**
 * The legacy fixture's gags predate the rule that a gag's cast is read from
 * its scene (`castIsCurrent`), so none can be drawn as loaded. Give each one an
 * empty, current cast: what saving the gag again would store for a scene that
 * names nobody but the star.
 */
async function makeGagsDrawable(): Promise<void> {
  const { castSourceKey } = await import("@workspace/api-zod");
  const { factGagsTable } = await import("@workspace/db/schema");
  const { eq, isNotNull } = await import("drizzle-orm");
  for (const g of await db.select().from(factGagsTable).where(isNotNull(factGagsTable.approvedContent))) {
    const content = g.approvedContent as { bubbles?: Parameters<typeof castSourceKey>[1]; coreSceneOverride?: Parameters<typeof castSourceKey>[0] };
    if (content.bubbles?.length) continue; // a speaker would need its own cast entry
    const castExtraction = { sourceKey: castSourceKey(content.coreSceneOverride, content.bubbles), promptVersion: "acceptance", extractedAt: new Date().toISOString() };
    await db.update(factGagsTable).set({ approvedContent: { ...content, cast: [], castExtraction } }).where(eq(factGagsTable.id, g.id));
  }
}

/** Wire the server that is about to boot to the control directory. */
export async function installSpendControls(controlDir: string, minuteCheckMs: number): Promise<void> {
  dir = controlDir;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "alerts.jsonl"), "");
  fs.writeFileSync(path.join(dir, "looks.jsonl"), "");
  fs.mkdirSync(path.join(dir, "looks"), { recursive: true });
  fs.writeFileSync(path.join(dir, "database-url"), process.env.DATABASE_URL ?? "", { mode: 0o600 });
  fs.writeFileSync(path.join(dir, "storage-dir"), process.env.STORAGE_DOUBLE_DIR ?? "");

  await makeGagsDrawable();

  const { __setScriptedAnswerForTest } = await import("../../lib/aiDouble/doubles");
  __setScriptedAnswerForTest(scriptedAnswer);

  const { __setTaskCadenceForTest } = await import("../../lib/taskScheduler");
  __setTaskCadenceForTest("ai_tripwire", minuteCheckMs);

  // After the real pricer registers itself, so this one is in force.
  const { falSubmissionCost, openAiAnswerCost } = await import("../../lib/costLedger/pricing");
  const { setCostPricer } = await import("../../lib/costLedger/fetch");
  setCostPricer({
    fal: async (endpoint, input) => {
      if (endpoint === CLASSIFIER) return { usd: price("safetyCheck"), basis: "estimate" };
      if (isUpscaler(endpoint)) return { usd: price("enlarge"), basis: "estimate" };
      if ((input as { image_size?: unknown } | null)?.image_size) return { usd: price("draw"), basis: "estimate" };
      return falSubmissionCost(endpoint, input);
    },
    openAiAnswer: (api, model, answer, usedTools) =>
      String((answer as { id?: unknown } | null)?.id ?? "").startsWith("scripted-photo-check")
        ? { usd: price("photoCheck"), basis: "estimate" }
        : String((answer as { id?: unknown } | null)?.id ?? "").startsWith("scripted-look")
        ? { usd: price("look"), basis: "estimate" }
        : openAiAnswerCost(api, model, answer, usedTools),
  });

  const { __setAlertCaptureForTest } = await import("../../lib/operationalAlerts");
  __setAlertCaptureForTest((title, context) => {
    const c = (context ?? {}) as { level?: string; fingerprint?: string[]; tags?: Record<string, unknown>; extra?: Record<string, unknown> };
    fs.appendFileSync(path.join(dir, "alerts.jsonl"), JSON.stringify({ at: new Date().toISOString(), title, ...c }) + "\n");
  });
}
