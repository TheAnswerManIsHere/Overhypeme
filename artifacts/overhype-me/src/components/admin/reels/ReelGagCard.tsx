/** PROTOTYPE (Issue #2235; plans PLAN_REEL_PROMPT_BUILDER.md and PLAN_FACT_GAG_WORKSPACE.md): one video gag on the gags screen: its parts, the clip on screen, the read-back, the price, and its takes. Nothing here is paid for without a press, and no press pays twice. */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, Check, Clapperboard, Sparkles, Trash2, Undo2 } from "lucide-react";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { Scroller } from "@/components/ui/Scroller";
import {
  compileReel, emptyReelDirection, reelDirectionSchema, reelPartTexts, reelPriceUsd, reelWarnings, withReelPart,
  type ReelDirection, type ReelGagView, type ReelOutfitOption, type ReelPart, type ReelReading, type ReelStar, type ReelTakeView,
} from "@workspace/api-zod/reelDirection";
import { BarButton, GagFrame, Stage, type GagItem } from "../workspace/GagFrame";
import { GagSteps, nextStep, type GagStep } from "../workspace/Steps";
import { VersionStrip, type Version } from "../workspace/Versions";
import { DIRECTION_PARTS, DirectionEditor } from "./DirectionEditor";
import { Choices } from "./fields";
import { ReelFinish } from "./ReelFinish";
import { useReelFinish } from "./useReelFinish";
import { ReelRequestError, askAi, messageOf, newKey, reelsApi } from "./api";
import { sameParts, sameWords, useDirection, type Words } from "./useDirection";

const STARS = [{ value: "male", label: "Example man" }, { value: "female", label: "Example woman" }, { value: "nonhuman_animal", label: "Example pet" }] as const;
const TAKES_POLL_MS = 4000;
/** After this long a render is offered another look; most take about a minute. */
const SLOW_MS = 5 * 60_000;
export const takePending = (t: ReelTakeView): boolean => t.status === "saved" || t.status === "sending" || t.status === "rendering";

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const clip = (t: ReelTakeView) => `/api/admin/reels/takes/${t.id}/video`;
const amber = "text-amber-700 dark:text-amber-400";

export function ReelGagCard({ active, factId, template, gag, number, outfits, readOnly, next, takeOver, onGag, onItem, onRemove }: {
  active: boolean; factId: number; template: string; gag: ReelGagView; number: number; outfits: ReelOutfitOption[]; readOnly: boolean; next?: ReactNode;
  /** The first video gag is offered what this browser kept from the old Reels page. */
  takeOver: boolean;
  onGag: (g: ReelGagView) => void; onItem: (id: number, item: Pick<GagItem, "words" | "state" | "tone">) => void; onRemove: () => void;
}) {
  const saved = useDirection(factId, gag, takeOver, onGag);
  const { w, setW } = saved;
  const { star, direction } = w;
  const [undo, setUndo] = useState<Words | null>(null);
  const [asking, setAsking] = useState<ReelPart | "draft" | null>(null);
  // An answer that arrived after he had changed what it answers: offered, not applied.
  const [late, setLate] = useState<{ part: ReelPart | "draft"; made: ReelDirection } | null>(null);
  const [askError, setAskError] = useState<string | null>(null);
  const [reading, setReading] = useState<{ of: string; words: ReelReading } | null>(null);
  const [readBusy, setReadBusy] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);
  const [takes, setTakes] = useState<ReelTakeView[] | null>(null);
  const [shown, setShown] = useState<number | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);
  // One press at a time, held here because a second click can arrive before the disabled button is drawn.
  const inFlight = useRef({ ask: false, read: false, render: false });
  const renderKey = useRef<{ key: string; of: string } | null>(null);
  const words = useRef<HTMLDivElement>(null);
  const now = useRef(w);
  now.current = w;
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const outfit = outfits.find((o) => o.id === direction.outfit.id) ?? null;
  const prompt = useMemo(() => compileReel(direction, star, outfit).prompt, [direction, star, outfit]);
  const warnings = useMemo(() => reelWarnings(direction), [direction]);
  const empty = useMemo(() => sameParts({ ...direction, seconds: 0, shape: 0 }, { ...emptyReelDirection(), seconds: 0, shape: 0 }), [direction]);
  const set = useCallback((change: (d: ReelDirection) => ReelDirection) => setW((x) => ({ ...x, direction: change(x.direction) })), [setW]);
  const replace = (next_: Words) => { setUndo(now.current); setW(next_); };

  const pickStar = (to: ReelStar) => setW((x) => {
    const fits = to === "nonhuman_animal" ? "pet" : "person";
    const keeps = outfits.find((o) => o.id === x.direction.outfit.id)?.fits === fits;
    return { star: to, direction: keeps ? x.direction : { ...x.direction, outfit: { ...x.direction.outfit, id: null } } };
  });

  // ─── Its takes ─────────────────────────────────────────────────────────────
  const loadTakes = useCallback(async () => {
    try { const list = await reelsApi.takes(gag.id); if (alive.current) setTakes(list); } catch (err) { if (alive.current) { setTakes((t) => t ?? []); setError(`The takes could not be loaded. ${messageOf(err)}`); } }
  }, [gag.id]);
  useEffect(() => { void loadTakes(); }, [loadTakes]);
  const waiting = takes?.some(takePending) ?? false;
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => void loadTakes(), TAKES_POLL_MS);
    return () => clearInterval(t);
  }, [waiting, loadTakes]);
  // What he picked to look at; else one on its way; else the chosen clip; else the newest that has one.
  const take = takes?.find((t) => t.id === shown) ?? takes?.find(takePending) ?? takes?.find((t) => t.id === gag.chosenTakeId) ?? takes?.find((t) => t.hasVideo) ?? takes?.[0] ?? null;
  const numberOf = (t: ReelTakeView) => (takes ? takes.length - takes.indexOf(t) : 0);
  const chosen = take !== null && take.id === gag.chosenTakeId;
  const changedSince = take !== null && !sameWords({ star: take.star, direction: take.direction }, w);

  const { state } = saved;
  const first = direction.beats[1]?.happens.replace(/\bSTAR\b/g, "Alex").trim().split(/\s+/).slice(0, 8).join(" ") ?? "";
  const [line, tone]: [string, GagItem["tone"]] =
    state.kind === "failed" || state.kind === "clash" ? ["Not saved: see why", "bad"]
      : waiting || sending ? ["Rendering…", "busy"]
        : asking ? [asking === "draft" ? "Drafting…" : "Thinking…", "busy"]
          : late || saved.leftover ? ["Waiting for your answer", "plain"]
            : gag.chosenTakeId != null ? ["✓ Clip chosen", "good"]
              : takes?.length ? [`${takes.length} ${takes.length === 1 ? "take" : "takes"}`, "plain"]
                : [empty ? "Empty" : "Not rendered", "plain"];
  useEffect(() => { onItem(gag.id, { words: first, state: line, tone }); }, [onItem, gag.id, first, line, tone]);

  // ─── The AI ────────────────────────────────────────────────────────────────
  const put = (part: ReelPart | "draft", made: ReelDirection) => {
    const x = now.current;
    // Only the part that was asked for changes. A draft keeps the shape and a picked outfit.
    replace({ ...x, direction: part === "draft"
      ? { ...made, shape: x.direction.shape, outfit: { id: x.direction.outfit.id, words: made.outfit.words } }
      : withReelPart(x.direction, made, part) });
  };
  const ask = async (part: ReelPart | "draft") => {
    if (inFlight.current.ask) return;
    inFlight.current.ask = true;
    setAsking(part);
    setAskError(null);
    setLate(null);
    const from = w;
    try {
      const base = { factId, star, shape: direction.shape };
      const made = (await askAi(part === "draft" ? { ...base, kind: "draft" } : { ...base, kind: "suggest", part, direction }, () => alive.current))?.direction;
      if (!made) return;
      const typedSince = part === "draft" ? !sameWords(from, now.current) : !sameParts(withReelPart(from.direction, now.current.direction, part), from.direction);
      if (typedSince) setLate({ part, made }); else put(part, made);
    } catch (err) {
      if (alive.current) setAskError(messageOf(err));
    } finally {
      inFlight.current.ask = false;
      if (alive.current) setAsking(null);
    }
  };
  const readBack = async () => {
    if (inFlight.current.read) return;
    inFlight.current.read = true;
    setReadBusy(true);
    setReadError(null);
    try {
      const done = await askAi({ kind: "read", factId, star, shape: direction.shape, direction }, () => alive.current);
      if (done?.reading) setReading({ of: prompt, words: done.reading });
    } catch (err) {
      if (alive.current) setReadError(messageOf(err));
    } finally {
      inFlight.current.read = false;
      if (alive.current) setReadBusy(false);
    }
  };

  // ─── Render and choose ─────────────────────────────────────────────────────
  const render = async () => {
    if (inFlight.current.render) return;
    inFlight.current.render = true;
    setSending(true);
    setError(null);
    // A press whose reply was lost keeps its key, so the same words sent again find that take instead of paying for another.
    const of = `${prompt}\n${direction.seconds}\n${direction.shape}`;
    if (renderKey.current?.of !== of) renderKey.current = { key: newKey(), of };
    const { key } = renderKey.current;
    try {
      const send = () => reelsApi.render({ key, gagId: gag.id, star, direction });
      const made = await send().catch((err: unknown) => { if (err instanceof ReelRequestError) throw err; return send(); });
      renderKey.current = null;
      if (alive.current) { setTakes((t) => [made, ...(t ?? []).filter((x) => x.id !== made.id)]); setShown(made.id); }
    } catch (err) {
      if (alive.current) setError(err instanceof ReelRequestError ? messageOf(err) : "The connection failed, so we don't know whether this render started. Press Render again to look for it: it is not paid for twice.");
    } finally {
      inFlight.current.render = false;
      if (alive.current) setSending(false);
    }
  };
  const choose = async () => {
    if (!take) return;
    setError(null);
    try { onGag(await reelsApi.changeGag(gag.id, { chosenTakeId: chosen ? null : take.id })); } catch (err) { if (alive.current) setError(messageOf(err)); }
  };
  const lookAgain = async (id: number) => { try { await reelsApi.collect(id); void loadTakes(); } catch (err) { if (alive.current) setError(messageOf(err)); } };

  const versions = useMemo<Version[]>(() => (takes ?? []).map((t, i) => {
    const noClip = <span className="p-1 text-[10px] text-white">{takePending(t) ? <BusyLabel>Rendering…</BusyLabel> : "No clip"}</span>;
    return {
      id: t.id, label: `Take ${(takes ?? []).length - i}`, when: when(t.createdAt), mark: t.id === gag.chosenTakeId ? "✓ Chosen" : null,
      words: reelPartTexts(t.direction, t.star, outfits.find((o) => o.id === t.direction.outfit.id)?.label ?? null),
      thumb: t.hasVideo ? <video muted playsInline preload="metadata" src={`${clip(t)}#t=0.5`} className="h-full w-full object-cover" tabIndex={-1} aria-hidden /> : noClip,
      full: t.hasVideo ? <video controls playsInline preload="metadata" src={clip(t)} className="h-full w-full" aria-label={`Take ${(takes ?? []).length - i}`} /> : noClip,
    };
  }), [takes, gag.chosenTakeId, outfits]);

  // ─── The announcer and the captions, over the chosen clip ──────────────────
  const [finishing, setFinishing] = useState(false);
  const example = takes?.find((t) => t.id === gag.chosenTakeId && t.hasVideo) ?? null;
  const finish = useReelFinish(gag, template, example?.star ?? star, finishing, onGag);
  const onFinish = finishing && example !== null;
  const back = () => setFinishing(false);
  const steps: GagStep[] = [
    { key: "write", label: "Write the gag", done: !empty, onGo: back },
    { key: "render", label: "Test renders", done: takes?.some((t) => t.hasVideo) ?? false, onGo: back },
    { key: "pick", label: "Pick the example", done: gag.chosenTakeId != null, onGo: back },
    { key: "finish", label: "Announcer and captions", done: gag.finish?.readingId != null, locked: example ? null : "Choose a take first.", onGo: () => setFinishing(true) },
  ];
  const makeStep = nextStep(steps.slice(0, 3))?.key ?? "pick";
  const price = `$${reelPriceUsd(direction.seconds).toFixed(2)}`;
  const jump = (part: string) => words.current?.querySelector(`[data-part="${part}"]`)?.scrollIntoView({ block: "start" });
  const partName = (p: ReelPart | "draft") => (p === "draft" ? "The draft" : "The new suggestion");

  if (onFinish) return <ReelFinish active={active} steps={<GagSteps steps={steps} here="finish" />} next={next} take={example} src={clip(example)} finish={finish} readOnly={readOnly} />;
  return (
    <GagFrame
      active={active} steps={<GagSteps steps={steps} here={makeStep} />} next={next} data-testid="reel-gag" data-reel-gag={gag.id} data-shortcut-scope="gag" data-shortcut-owns="s d e"
      words={
        <div ref={words} className="space-y-4">
          <Scroller axis="x" frame="sticky top-0 z-10 -mx-3 -mt-3 border-b border-border bg-background lg:-mx-5" className="flex gap-1 px-3 py-1.5 lg:px-5" role="group" aria-label="Go to a part" data-testid="reel-jump">
            {DIRECTION_PARTS.map((p) => <button key={p} type="button" onClick={() => jump(p)} className="min-h-8 shrink-0 rounded-full border border-border px-2.5 text-xs text-muted-foreground hover:border-primary hover:text-foreground">{p}</button>)}
          </Scroller>
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-foreground">Video {number}</h2>
            <button type="button" onClick={() => { if (window.confirm(`Remove Video ${number}? Its takes are kept, and you can bring it back from Removed gags.`)) onRemove(); }} aria-label={`Remove Video ${number}`} title="Remove this video gag"
              className="flex h-10 w-10 items-center justify-center rounded-sm text-muted-foreground hover:bg-destructive/10 hover:text-destructive"><Trash2 className="h-4 w-4" /></button>
          </div>
          {saved.leftover && (
            <Offer testId="reel-leftover" text="This browser holds different words for this video gag that were never saved." yes="Use them" no="Throw them away"
              onYes={() => { const kept = saved.answerLeftover(true); if (kept) replace(kept); }} onNo={() => saved.answerLeftover(false)} />
          )}
          {late && (
            <Offer testId="reel-late" text={`${partName(late.part)} arrived after you had changed the words it would replace.`} yes="Use it anyway" no="Keep mine"
              onYes={() => { put(late.part, late.made); setLate(null); }} onNo={() => setLate(null)} />
          )}
          <Choices label="Who stars" value={star} options={STARS} onChange={pickStar} />
          <div className={empty ? "space-y-2 rounded-md border border-primary/40 bg-primary/5 p-3" : "space-y-1"}>
            {empty && <p className="text-sm text-foreground">The AI can write every part from the fact, in a minute or two. Then change anything, or ask again for one part.</p>}
            <BarButton strong={empty} onClick={() => void ask("draft")} disabled={asking !== null} data-testid="reel-draft">
              {asking === "draft" ? <BusyLabel>Drafting…</BusyLabel> : <><Sparkles aria-hidden className="h-4 w-4" /> {empty ? "Draft it for me" : "Draft it all again"}</>}
            </BarButton>
            {askError && <p className="text-sm text-destructive" role="alert">{askError}</p>}
          </div>
          <DirectionEditor d={direction} set={set} star={star} outfits={outfits} s={{ busy: asking, suggest: (p) => void ask(p) }} />
          <details className="text-xs text-muted-foreground" data-testid="reel-prompt">
            <summary className="cursor-pointer text-primary">The exact prompt</summary>
            <p className="mt-2 whitespace-pre-wrap break-words" data-testid="reel-prompt-text">{prompt}</p>
          </details>
        </div>
      }
      stage={
        <Stage bare={takes !== null && !take}>
          {takes === null ? <BusyLabel>Loading takes…</BusyLabel>
            : !take ? <span className="p-3">No clip yet. Render one when the words are ready.</span>
              : take.hasVideo
                ? <video key={take.id} controls playsInline preload="metadata" src={clip(take)} className="h-full w-full group-data-[small]/result:[&::-webkit-media-controls]:hidden" data-testid="reel-clip" aria-label={`The clip of take ${numberOf(take)}`} />
                : takePending(take)
                  ? <span className="p-3" role="status"><BusyLabel>Rendering…</BusyLabel><br />Usually about a minute. You can work on another gag meanwhile.</span>
                  : <span className="p-3">{take.status === "unresolved" ? "Unresolved" : "No clip"}</span>}
        </Stage>
      }
      note={take && (
        <>
          <p className="text-foreground" data-testid="reel-showing">
            <strong>Take {numberOf(take)}{chosen && <span className="text-green-700 dark:text-green-400"> ✓ chosen</span>}</strong>
            <span className="text-muted-foreground"> · {take.seconds} s · {take.direction.shape} · ${take.priceUsd.toFixed(2)} · {when(take.createdAt)}</span>
          </p>
          {take.error && <p className="text-destructive" role="alert">{take.error}</p>}
          {changedSince && !takePending(take) && <p className={amber} data-testid="reel-stale">The words have changed since this take.</p>}
          {takePending(take) && Date.now() - Date.parse(take.createdAt) > SLOW_MS && (
            <button type="button" onClick={() => void lookAgain(take.id)} className="min-h-9 text-left text-sm text-primary hover:underline">Look for the clip again (free)</button>
          )}
        </>
      )}
      details={
        <>
          {readError && <p className="text-sm text-destructive" role="alert">{readError}</p>}
          {reading && (
            <div className="space-y-2 rounded-md border border-border p-3 text-sm" data-testid="reel-reading">
              {reading.of !== prompt && <p className={`font-semibold ${amber}`} role="status">Out of date: you have changed the words since this was read.</p>}
              <p className="font-semibold text-foreground">What an AI pictures from the words alone</p>
              <p className="whitespace-pre-wrap text-muted-foreground">{reading.words.pictures}</p>
              <p className="font-semibold text-foreground">{reading.words.unclear.length ? "What it finds unclear" : "It found nothing unclear."}</p>
              {reading.words.unclear.length > 0 && <ul className="list-disc space-y-1 pl-5 text-muted-foreground">{reading.words.unclear.map((u) => <li key={u}>{u}</li>)}</ul>}
            </div>
          )}
          {!empty && warnings.length > 0 && (
            <div className="rounded-md border border-amber-500/40 p-3" data-testid="reel-warnings">
              <p className="text-xs font-semibold text-foreground">Worth a look before you pay</p>
              <ul className="mt-1 list-disc space-y-1 pl-5 text-xs text-muted-foreground">{warnings.map((x) => <li key={x}>{x}</li>)}</ul>
            </div>
          )}
          {take && changedSince && (
            <BarButton onClick={() => replace({ star: take.star, direction: reelDirectionSchema.parse(take.direction) })} data-testid="reel-use-words"><Undo2 className="h-4 w-4" /> Use take {numberOf(take)}&apos;s words</BarButton>
          )}
          {takes && <VersionStrip versions={versions} shown={take?.id ?? null} onShow={setShown} empty="No takes of this video gag yet." />}
          {take && (
            <details className="text-xs text-muted-foreground">
              <summary className="cursor-pointer text-primary">The prompt take {numberOf(take)} was made from</summary>
              <p className="mt-2 whitespace-pre-wrap break-words">{take.prompt}</p>
            </details>
          )}
        </>
      }
      message={(error || state.kind === "failed" || state.kind === "clash") && (
        <>
          {error && <p className="flex items-start gap-1.5 text-sm text-destructive" role="alert"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /><span>{error}</span></p>}
          {state.kind === "failed" && (
            <p className="flex flex-wrap items-center gap-2 text-sm text-destructive" role="alert" data-testid="reel-save-failed">Not saved: {state.message} Your words are kept in this browser. <BarButton onClick={() => void saved.flush()}>Save again</BarButton></p>
          )}
          {state.kind === "clash" && (
            <Offer testId="reel-clash" text="This video gag was changed in another window, so your words are not saved yet." yes="Keep mine" no="Use the other window's" onYes={() => saved.settle("mine")} onNo={() => saved.settle("theirs")} />
          )}
        </>
      )}
      bar={
        <>
          <span className="text-xs text-muted-foreground max-sm:hidden" role="status" data-testid="reel-saved">{state.kind === "saved" ? "Saved" : state.kind === "saving" ? <BusyLabel>Saving…</BusyLabel> : "Not saved"}</span>
          {undo && <BarButton onClick={() => { setW(undo); setUndo(null); }} data-testid="reel-undo" title="Put back what I had"><Undo2 className="h-4 w-4" /> <span className="max-xl:sr-only">Put back what I had</span></BarButton>}
          <BarButton onClick={() => void readBack()} disabled={readBusy || empty} data-testid="reel-read" title="Read it back to me">
            {readBusy ? <BusyLabel>Reading…</BusyLabel> : <><span className="max-sm:hidden">Read it back to me</span><span className="sm:hidden">Read back</span></>}
          </BarButton>
          <BarButton strong onClick={() => void render()} disabled={sending || empty || readOnly} data-testid="reel-render-button">
            {sending ? <BusyLabel>Sending…</BusyLabel> : <><Clapperboard aria-hidden className="h-4 w-4" /> <span><span className="max-sm:sr-only">Render </span>{direction.seconds} s · {price}</span></>}
          </BarButton>
          {take?.hasVideo && (
            <BarButton onClick={() => void choose()} aria-pressed={chosen} data-testid="reel-choose" className={chosen ? "border-green-600/60 text-green-700 dark:text-green-400" : ""}>
              <Check aria-hidden className="h-4 w-4" /> {chosen ? "Chosen" : <>Choose<span className="max-sm:hidden"> take {numberOf(take)}</span></>}
            </BarButton>
          )}
          {chosen && take?.hasVideo && <BarButton onClick={() => setFinishing(true)} data-testid="reel-to-finish">Next: announcer and captions</BarButton>}
        </>
      }
    />
  );
}

/** Two sets of words and one place for them: he says which. */
function Offer({ text, yes, no, onYes, onNo, testId }: { text: string; yes: string; no: string; onYes: () => void; onNo: () => void; testId: string }) {
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-sm text-foreground" role="alert" data-testid={testId}>
      <span className="min-w-48 flex-1">{text}</span>
      <BarButton onClick={onYes}>{yes}</BarButton>
      <BarButton onClick={onNo}>{no}</BarButton>
    </div>
  );
}
