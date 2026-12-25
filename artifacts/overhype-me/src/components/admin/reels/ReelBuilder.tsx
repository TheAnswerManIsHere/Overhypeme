/** PROTOTYPE (Issue #2235; plan PLAN_REEL_PROMPT_BUILDER.md): directing one fact's Overhype Reel: the parts, the prompt they make, the read-back, the price, and the takes. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Clapperboard, Sparkles } from "lucide-react";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { Button } from "@/components/ui/Button";
import {
  compileReel, emptyReelDirection, reelDirectionSchema, reelPriceUsd, reelWarnings, withReelPart,
  type ReelDirection, type ReelFactView, type ReelOutfitOption, type ReelPart, type ReelReading, type ReelStar, type ReelTakeView,
} from "@workspace/api-zod/reelDirection";
import { DirectionEditor } from "./DirectionEditor";
import { Choices, Section } from "./fields";
import { Takes, takePending } from "./Takes";
import { askAi, messageOf, newKey, reelsApi } from "./api";

const STARS = [{ value: "male", label: "Example man" }, { value: "female", label: "Example woman" }, { value: "nonhuman_animal", label: "Example pet" }] as const;
const TAKES_POLL_MS = 4000;

interface Working { star: ReelStar; direction: ReelDirection }
const storageKey = (factId: number) => `reel-direction:${factId}`;

/** The unfinished direction this browser holds for the fact, if it still reads as one. */
function stored(factId: number): Working {
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey(factId)) ?? "null") as Working | null;
    const direction = reelDirectionSchema.safeParse(raw?.direction);
    if (raw && direction.success && STARS.some((s) => s.value === raw.star)) return { star: raw.star, direction: direction.data };
  } catch { /* unreadable: start afresh */ }
  return { star: "male", direction: emptyReelDirection() };
}

export function ReelBuilder({ fact, outfits }: { fact: ReelFactView; outfits: ReelOutfitOption[] }) {
  const [w, setW] = useState<Working>(() => stored(fact.id));
  const [undo, setUndo] = useState<Working | null>(null);
  const [asking, setAsking] = useState<ReelPart | "draft" | null>(null);
  const [askError, setAskError] = useState<string | null>(null);
  const [reading, setReading] = useState<{ of: string; words: ReelReading } | null>(null);
  const [readBusy, setReadBusy] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);
  const [takes, setTakes] = useState<ReelTakeView[] | null>(null);
  const [sending, setSending] = useState(false);
  const [renderError, setRenderError] = useState<string | null>(null);
  const alive = useRef(true);
  // One press at a time, held here because a second click can arrive before the disabled button is drawn.
  const inFlight = useRef({ ask: false, read: false, render: false });
  const renderKey = useRef<{ key: string; of: string } | null>(null);

  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => { try { localStorage.setItem(storageKey(fact.id), JSON.stringify(w)); } catch { /* full or refused: it stays on screen */ } }, [fact.id, w]);

  const { star, direction } = w;
  const outfit = outfits.find((o) => o.id === direction.outfit.id) ?? null;
  const prompt = useMemo(() => compileReel(direction, star, outfit).prompt, [direction, star, outfit]);
  const warnings = useMemo(() => reelWarnings(direction), [direction]);
  const price = `$${reelPriceUsd(direction.seconds).toFixed(2)}`;
  const set = useCallback((change: (d: ReelDirection) => ReelDirection) => setW((x) => ({ ...x, direction: change(x.direction) })), []);

  const pickStar = (next: ReelStar) => setW((x) => {
    const fits = next === "nonhuman_animal" ? "pet" : "person";
    const keeps = outfits.find((o) => o.id === x.direction.outfit.id)?.fits === fits;
    return { star: next, direction: keeps ? x.direction : { ...x.direction, outfit: { ...x.direction.outfit, id: null } } };
  });

  const loadTakes = useCallback(async () => {
    try { const list = await reelsApi.takes(fact.id); if (alive.current) setTakes(list); } catch { if (alive.current) setTakes((t) => t ?? []); }
  }, [fact.id]);
  useEffect(() => { void loadTakes(); }, [loadTakes]);
  const waiting = takes?.some(takePending) ?? false;
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => void loadTakes(), TAKES_POLL_MS);
    return () => clearInterval(t);
  }, [waiting, loadTakes]);

  const ask = async (part: ReelPart | "draft") => {
    if (inFlight.current.ask) return;
    inFlight.current.ask = true;
    setAsking(part);
    setAskError(null);
    try {
      const base = { factId: fact.id, star, shape: direction.shape };
      const done = await askAi(part === "draft" ? { ...base, kind: "draft" } : { ...base, kind: "suggest", part, direction }, () => alive.current);
      const made = done?.direction;
      if (!made) return;
      setUndo(w);
      // Only the part that was asked for changes, over whatever has been typed since. A draft keeps the shape and a picked outfit.
      setW((x) => ({ ...x, direction: part === "draft"
        ? { ...made, shape: x.direction.shape, outfit: { id: x.direction.outfit.id, words: made.outfit.words } }
        : withReelPart(x.direction, made, part) }));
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
      const done = await askAi({ kind: "read", factId: fact.id, star, shape: direction.shape, direction }, () => alive.current);
      if (done?.reading) setReading({ of: prompt, words: done.reading });
    } catch (err) {
      if (alive.current) setReadError(messageOf(err));
    } finally {
      inFlight.current.read = false;
      if (alive.current) setReadBusy(false);
    }
  };

  const render = async () => {
    if (inFlight.current.render) return;
    inFlight.current.render = true;
    setSending(true);
    setRenderError(null);
    // A press whose reply was lost keeps its key, so pressing again for the same direction finds that take instead of paying for another.
    const of = `${prompt}\n${direction.seconds}\n${direction.shape}`;
    if (renderKey.current?.of !== of) renderKey.current = { key: newKey(), of };
    try {
      const take = await reelsApi.render({ key: renderKey.current.key, factId: fact.id, star, direction });
      renderKey.current = null;
      if (alive.current) setTakes((t) => [take, ...(t ?? []).filter((x) => x.id !== take.id)]);
    } catch (err) {
      if (alive.current) setRenderError(messageOf(err));
    } finally {
      inFlight.current.render = false;
      if (alive.current) setSending(false);
    }
  };

  const startFrom = (t: ReelTakeView) => {
    setUndo(w);
    setW({ star: t.star, direction: t.direction });
    window.document.getElementById("reel-direction")?.scrollIntoView({ block: "start" });
  };

  return (
    <div className="space-y-6">
      <Section title="The star" testId="reel-star">
        <Choices label="Who stars" value={star} options={STARS} onChange={pickStar} />
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={() => void ask("draft")} disabled={asking !== null} data-testid="reel-draft">
            {asking === "draft" ? <BusyLabel>Drafting…</BusyLabel> : <><Sparkles aria-hidden className="h-4 w-4" /> Draft it for me</>}
          </Button>
          {undo && <Button variant="ghost" size="sm" onClick={() => { setW(undo); setUndo(null); }}>Put back what I had</Button>}
        </div>
        <p className="text-sm text-muted-foreground">The AI writes every part below from the fact. It takes a minute or two. Then change anything, or ask for a new suggestion for one part.</p>
        {askError && <p className="text-sm text-destructive" role="alert">{askError}</p>}
      </Section>

      <div id="reel-direction" className="grid items-start gap-6 xl:grid-cols-2">
        <DirectionEditor d={direction} set={set} star={star} outfits={outfits} s={{ busy: asking, suggest: (p) => void ask(p) }} />
        <div className="space-y-4 xl:sticky xl:top-0">
          <Section title="Render a take" line="Every take is a draft at 720p, the one quality Muse makes." testId="reel-render">
            {warnings.length > 0 && (
              <div className="rounded-md border border-amber-500/40 p-3" data-testid="reel-warnings">
                <p className="text-sm font-semibold text-foreground">Worth a look before you pay</p>
                <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-muted-foreground">{warnings.map((x) => <li key={x}>{x}</li>)}</ul>
              </div>
            )}
            <div className="flex flex-wrap gap-3">
              <Button onClick={() => void render()} disabled={sending} data-testid="reel-render-button">
                {sending ? <BusyLabel>Sending…</BusyLabel> : <><Clapperboard aria-hidden className="h-4 w-4" /> Render {direction.seconds} seconds for {price}</>}
              </Button>
              <Button variant="outline" onClick={() => void readBack()} disabled={readBusy} data-testid="reel-read">
                {readBusy ? <BusyLabel>Reading…</BusyLabel> : "Read it back to me"}
              </Button>
            </div>
            {renderError && <p className="text-sm text-destructive" role="alert">{renderError}</p>}
            {readError && <p className="text-sm text-destructive" role="alert">{readError}</p>}
            {reading && (
              <div className="space-y-2 rounded-md border border-border p-3 text-sm" data-testid="reel-reading">
                {reading.of !== prompt && <p className="font-semibold text-amber-500" role="status">Out of date: you have changed the direction since this was read.</p>}
                <p className="font-semibold text-foreground">What an AI pictures from the prompt alone</p>
                <p className="whitespace-pre-wrap text-muted-foreground">{reading.words.pictures}</p>
                <p className="font-semibold text-foreground">{reading.words.unclear.length ? "What it finds unclear" : "It found nothing unclear."}</p>
                {reading.words.unclear.length > 0 && <ul className="list-disc space-y-1 pl-5 text-muted-foreground">{reading.words.unclear.map((u) => <li key={u}>{u}</li>)}</ul>}
              </div>
            )}
          </Section>
          <Section title="The prompt" line="Made from your parts by fixed rules. No AI rewrites it." testId="reel-prompt">
            <p className="whitespace-pre-wrap break-words text-sm text-muted-foreground" data-testid="reel-prompt-text">{prompt}</p>
          </Section>
        </div>
      </div>

      <section className="space-y-3" data-testid="reel-takes">
        <h2 className="font-display text-lg uppercase tracking-wide text-foreground">Takes</h2>
        {takes === null
          ? <p className="text-sm text-muted-foreground"><BusyLabel>Loading takes…</BusyLabel></p>
          : <Takes takes={takes} outfits={outfits} onStartFrom={startFrom} onChanged={(t) => setTakes((l) => (l ?? []).map((x) => (x.id === t.id ? t : x)))} />}
      </section>
    </div>
  );
}
