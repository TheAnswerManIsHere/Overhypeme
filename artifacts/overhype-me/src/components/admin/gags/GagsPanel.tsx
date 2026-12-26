/**
 * @purpose PROTOTYPE (Issue #2235; plan PLAN_FACT_GAG_WORKSPACE.md): the gags screen, the same one in Moderation and in Facts: a fact's picture gags and video gags in one list, and the chosen one's words beside its result.
 * @subsystem visual-pipeline
 *
 * Every change to a picture gag is to the fact's draft set, and nothing
 * reaches users until the whole draft is published (for a submission, by
 * "Approve for production"), which needs every gag to have an approved male
 * render (plans PLAN_THREE_GAGS.md, PLAN_GAG_EXAMPLES.md and
 * PLAN_FACT_LIFECYCLE_REBUILD.md). Every picture is drawn when the admin asks
 * for it, and none starts by itself (Issue #1282). Video gags are the dev
 * site's only, and nothing here offers one anywhere else.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, ArrowLeft, ArrowRight, CheckCircle2, ChevronDown, ChevronRight, Loader2, Play, Save, Trash2, Undo2, Users } from "lucide-react";
import {
  EMPTY_VISUAL_STRATEGY_OVERRIDE,
  GAG_EXAMPLE_KINDS,
  KIND_LABEL,
  REST_KINDS,
  REQUIRED_GAG_EXAMPLE_KINDS,
  joinWithAnd,
  pickSet,
  type FactGagsView,
  type GagExample,
  type GagExampleKind,
  type GagView,
  type PerKind,
  type VisualPromptStrategyOverride,
  type FactCharacter,
} from "@workspace/api-zod";
import { FactCharactersContext } from "@/components/admin/FactCharactersContext";
import { VisualConceptCard } from "@/components/admin/VisualConceptCard";
import { BubbleEditor } from "@/components/admin/BubbleEditor";
import { castIsCurrent, draftingWords, gagApi, prepareGag, readCast, tokenizeGag, type GagResult } from "./gagApi";
import { gagName, type GagDescriptionView } from "@workspace/api-zod";
import { GagHistory, IN_FLIGHT, RemovedGagsHistory, roleWords } from "./RenderHistory";
import { Kbd } from "@/components/admin/moderation/keyboard";
import { FaceMaskEditor, useFaceMask } from "@/components/facts/example-mask/FaceMaskEditor";
import { MaskedExampleImage } from "@/components/facts/example-mask/MaskedExample";
import { HighlightedFactText } from "@/components/facts/HighlightedFactText";
import { AutoTextarea } from "../workspace/AutoTextarea";
import { BarButton, GagFrame, GagList, GagWorkspace, Stage, type GagItem } from "../workspace/GagFrame";
import { Lightbox } from "../workspace/FullScreen";
import { GagSteps, nextStep, type GagStep } from "../workspace/Steps";
import { VersionStrip } from "../workspace/Versions";
import { KindTiles, Picture, PictureNote, firstRole, gagRendersKey, officialOf, onScreen, renderVersions, useRenders, type Showing } from "./PictureResult";
import { ReelGagCard } from "../reels/ReelGagCard";
import { useReelGags } from "../reels/useReelGags";

const POLL_MS = 2000;

/**
 * The example set in words. Only the male example is required (plan
 * PLAN_PHASE7_OVERHYPES.md §3); female and pet are optional, and named as such.
 */
export function exampleWords(set: PerKind<GagExample | null>, verb = "approved"): string {
  const have = GAG_EXAMPLE_KINDS.filter((k) => set[k] != null);
  const requiredMissing = REQUIRED_GAG_EXAMPLE_KINDS.filter((k) => set[k] == null);
  const list = (ks: readonly GagExampleKind[]) => joinWithAnd(ks.map((k, i) => (i === 0 ? KIND_LABEL[k] : KIND_LABEL[k].toLowerCase())));
  if (have.length === 0) return `No examples ${verb} yet: male to approve (female and pet are optional)`;
  if (requiredMissing.length === 0) return `${list(have)} ${verb}`;
  const rest = list(requiredMissing);
  return `${list(have)} ${verb}; ${rest.charAt(0).toLowerCase()}${rest.slice(1)} to approve`;
}

export interface GagsPanelProps {
  factId: number;
  /** The review the screen sits in; null in Facts. */
  reviewId: number | null;
  /** Names the tokenizer should recognise as the subject. */
  subjectNames: string[];
  /** The fact's effective character list — the speaker choices in every bubble editor here. */
  characters?: readonly FactCharacter[];
  /** Bump to reload the view (an action elsewhere changed the gags). */
  reloadKey?: number;
  /** Called with every view the panel loads. */
  onView?: (view: FactGagsView) => void;
  /**
   * Called when the panel starts or stops holding picture-gag work that is not
   * saved: an edited gag, a save still in flight, or a new gag with text typed
   * in, with the gags it concerns named ("Gag 2", "the new gag"). An approval
   * that acts on the saved gags waits on it (Codex, PR #956 round 2), and its
   * warning names the gag (plan PLAN_GAG_EXAMPLES.md). A video gag saves itself.
   */
  onUnsavedChange?: (gags: string[]) => void;
  disabled?: boolean;
  /**
   * In Moderation (plan PLAN_FACT_LIFECYCLE_REBUILD.md, item 9): with no gag
   * yet, Gag 1 is shown at once, empty, and the first gag idea fills it
   * when it lands (lib/gags/prefill.ts) unless the moderator saved one first.
   * Text typed into it before then stays, as an edit over the filled gag.
   */
  startWithGag1?: boolean;
  /**
   * Gag ideas are being written: the gags may be filled when they land, so
   * the panel reloads meanwhile and once more when they finish.
   */
  awaitingIdeas?: boolean;
  /** What a review holds a draw to; nothing outside one. */
  workbench?: WorkbenchOptions;
  /** The AI's gag ideas: open on an empty gag, folded once it has words. */
  ideas?: ReactNode;
  /** The fact's own next step, at the end of the bar, and what the fact asks or says, over it. */
  next?: ReactNode;
  notices?: ReactNode;
  /** The gag to show ("p12", "v3", "new"), and where a choice is told. */
  chosen?: string | null;
  onChosen?: (key: string) => void;
}

export interface WorkbenchOptions {
  /**
   * Runs before every draw. On the Gags step it takes the review to Test
   * Renders through the unchanged gate; returns that gate's refusal in words,
   * or null to go ahead.
   */
  beforeDraw: () => Promise<string | null>;
  /** Why no draw can start now (ideas still being written, a fill running), or null. */
  drawBlockedReason: string | null;
}

const NO_GATE: WorkbenchOptions = { beforeDraw: async () => null, drawBlockedReason: null };

function sameContent(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

export function GagsPanel(props: GagsPanelProps) {
  return (
    <FactCharactersContext.Provider value={props.characters ?? NO_CHARACTERS}>
      <GagsPanelBody {...props} />
    </FactCharactersContext.Provider>
  );
}

const NO_CHARACTERS: readonly FactCharacter[] = [];

const firstWords = (text: string | undefined): string => (text ?? "").trim().split(/\s+/).slice(0, 10).join(" ");

function pictureItem(g: GagView, unsaved: boolean, faceShows: boolean): GagItem {
  const picks = pickSet(g);
  const approved = GAG_EXAMPLE_KINDS.filter((k) => picks[k]);
  const male = g.roles.male.working?.status;
  const d = g.descriptions?.draft ?? g.descriptions?.published;
  const [state, tone]: [string, GagItem["tone"]] =
    unsaved ? ["Not saved yet", "bad"]
      : g.draftRemoved ? ["Removed, not published", "plain"]
        : GAG_EXAMPLE_KINDS.some((k) => IN_FLIGHT.has(g.roles[k].working?.status ?? "")) ? ["Drawing…", "busy"]
          : !picks.male ? (male === "failed" || male === "blocked" ? ["Not drawn: see why", "bad"] : [male === "done" ? "Male to approve" : "Male not drawn", "plain"])
            : faceShows ? ["Face to cover", "plain"]
            : d && !d.reviewed ? ["Description to approve", "plain"]
              : [approved.length === GAG_EXAMPLE_KINDS.length ? "✓ All approved" : `✓ ${joinWithAnd(approved.map((k) => KIND_LABEL[k]))} approved`, "good"];
  return { key: `p${g.id}`, title: `Gag ${g.ordinal}`, words: <HighlightedFactText template={firstWords((g.pendingContent ?? g.approvedContent)?.coreSceneOverride)} name="Alex" />, state, tone };
}

function GagsPanelBody({ factId, reviewId, subjectNames, reloadKey = 0, onView, onUnsavedChange, disabled = false, startWithGag1 = false, awaitingIdeas = false, workbench = NO_GATE, ideas, next, notices, chosen = null, onChosen }: GagsPanelProps) {
  const [view, setView] = useState<FactGagsView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // A new gag's draft kept from before a reload opens the new-gag card again.
  const [adding, setAdding] = useState(() => hasStoredNewGagDraft(factId));
  const [picked, setPicked] = useState<string | null>(() => chosen ?? (hasStoredNewGagDraft(factId) ? "new" : null));
  const choose = (key: string) => { setPicked(key); onChosen?.(key); };
  const reels = useReelGags(factId);
  // The ideas keep their state while they move to whichever gag is on screen.
  const [ideasHost] = useState(() => document.createElement("div"));
  const onViewRef = useRef(onView);
  onViewRef.current = onView;

  // Which cards hold unsaved work; the panel reports whether any does.
  const [unsavedKeys, setUnsavedKeys] = useState<Set<string>>(() => new Set());
  const reportUnsaved = useCallback((key: string, unsaved: boolean) => {
    setUnsavedKeys((prev) => {
      if (prev.has(key) === unsaved) return prev;
      const next = new Set(prev);
      if (unsaved) next.add(key); else next.delete(key);
      return next;
    });
  }, []);
  // The gags whose example still shows its star's face, as each card reads it.
  const [facesShown, setFacesShown] = useState<ReadonlySet<number>>(() => new Set());
  const reportFace = useCallback((gagId: number, shows: boolean) => {
    setFacesShown((prev) => {
      if (prev.has(gagId) === shows) return prev;
      const next = new Set(prev);
      if (shows) next.add(gagId); else next.delete(gagId);
      return next;
    });
  }, []);
  const onUnsavedRef = useRef(onUnsavedChange);
  onUnsavedRef.current = onUnsavedChange;
  // The unsaved gags by name, in list order, the new gag last.
  const ordinalOf = useMemo(() => new Map((view?.gags ?? []).map((g) => [`gag-${g.id}`, g.ordinal])), [view]);
  const unsavedNames = useMemo(() => [...unsavedKeys]
    .map((k) => (k === "new" ? { order: 99, name: "the new gag" } : { order: ordinalOf.get(k) ?? 98, name: gagName(ordinalOf.get(k)) }))
    .sort((a, b) => a.order - b.order)
    .map((x) => x.name), [unsavedKeys, ordinalOf]);
  const unsavedSignature = unsavedNames.join("|");
  useEffect(() => { onUnsavedRef.current?.(unsavedNames); }, [unsavedSignature]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { onUnsavedRef.current?.([]); }, []);

  const viewRef = useRef<FactGagsView | null>(null);
  const accept = useCallback((v: FactGagsView) => {
    // Gag 1 arrived from the first idea while text was typed into the empty
    // card: the typing moves onto it as an unsaved edit, before its card
    // mounts and reads its kept edit (plan item 9).
    if (viewRef.current?.gags.length === 0 && v.gags.length > 0) moveNewDraftOnto(factId, v.gags[0]!);
    viewRef.current = v;
    setView(v);
    onViewRef.current?.(v);
  }, [factId]);

  const load = useCallback(async () => {
    const r = await gagApi.load(factId);
    if (r.ok) { accept(r.view); setLoadError(null); } else setLoadError(r.error);
  }, [factId, accept]);

  useEffect(() => { if (factId > 0) void load(); }, [factId, reloadKey, load]);

  // Poll while a test render someone asked for is still drawing, while ideas
  // are being written, and while a fill is under way. Nothing draws by itself
  // (Issue #1282), so there is no render to wait for that nobody asked for.
  const drawing = !!view?.gags.some((g) => GAG_EXAMPLE_KINDS.some((k) => IN_FLIGHT.has(g.roles[k].working?.status ?? "")));
  // Ideas being written may fill the gags when they land; the view says while
  // a fill is under way (`filling`).
  // The view reads the fill's own job, so this ends when the job does,
  // however long a retry takes (async-ui-status.md: no UI deadline).
  const filling = !!view?.filling;
  // A description waiting to be drafted or being drafted: the poll runs until
  // each shown version has text or has failed, so a draft (or its failure)
  // appears without a reload (Codex 4713938187, PR #1334; async-ui-status.md).
  const describing = !!view?.gags.some((g) => [g.descriptions?.published, g.descriptions?.draft].some((v) => v?.drafting === "drafting"));
  const poll = drawing || awaitingIdeas || filling || describing;
  // Ideas just finished: one more load, so a fill they started is seen.
  const wasAwaiting = useRef(awaitingIdeas);
  useEffect(() => {
    if (wasAwaiting.current && !awaitingIdeas && factId > 0) void load();
    wasAwaiting.current = awaitingIdeas;
  }, [awaitingIdeas, factId, load]);
  useEffect(() => {
    if (!poll) return;
    const h = setInterval(() => { void load(); }, POLL_MS);
    return () => clearInterval(h);
  }, [poll, load]);

  if (!view) {
    return loadError ? (
      <p className="text-sm text-destructive flex items-center gap-1.5" data-testid="gags-load-error">
        <AlertTriangle className="w-4 h-4 shrink-0" /> {loadError}
      </p>
    ) : (
      <p className="text-sm text-muted-foreground flex items-center gap-1.5"><Loader2 className="w-4 h-4 animate-spin" /> Loading gags…</p>
    );
  }

  const readOnly = disabled;
  // In a review, Gag 1 is always there: empty until the first idea fills it.
  const showGag1 = startWithGag1 && view.gags.length === 0 && !readOnly;
  const adding_ = adding || showGag1;
  const pictures: GagItem[] = [
    ...view.gags.map((g) => pictureItem(g, unsavedKeys.has(`gag-${g.id}`), facesShown.has(g.id))),
    ...(adding_ ? [{ key: "new", title: showGag1 ? "Gag 1" : "New gag", words: "", state: unsavedKeys.has("new") ? "Not saved yet" : "Empty", tone: "plain" as const }] : []),
  ];
  const videos = reels.items;
  const keys = [...pictures, ...videos].map((i) => i.key);
  const onShow = picked === "removed" || (picked && keys.includes(picked)) ? picked : keys[0] ?? "none";
  const slot = ideas ? <IdeasSlot host={ideasHost} /> : null;

  return (
    <GagWorkspace data-testid="gags-panel" data-gag-on-screen={onShow} notices={notices}>
      {ideas && createPortal(ideas, ideasHost)}
      <GagList
        chosen={onShow} onChoose={choose}
        groups={[
          {
            name: "Pictures", items: pictures,
            add: !readOnly && !adding_ && view.gags.length < view.maxGags
              ? { label: "Add a picture gag", testId: "gag-add", onAdd: () => { setAdding(true); choose("new"); } } : undefined,
            note: (
              <>
                {filling && <p className="flex items-center gap-1.5 px-1 text-xs text-blue-600 dark:text-blue-400" data-testid="gags-filling"><Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" /> Filling from the gag ideas…</p>}
                {!filling && view.fillFailed && <p className="w-44 px-1 text-xs text-destructive xl:w-full" data-testid="gags-fill-failed">Couldn&apos;t fill from the gag ideas. Use an idea, or write the gag yourself.</p>}
                {pictures.length === 0 && <p className="px-1 text-xs text-muted-foreground" data-testid="gags-empty">None yet.</p>}
              </>
            ),
          },
          ...(reels.here ? [{
            name: "Videos", items: videos,
            add: reels.canAdd ? { label: "Add a video gag", testId: "reel-gag-add", busy: reels.adding, onAdd: () => void reels.add().then((id) => { if (id) choose(`v${id}`); }) } : undefined,
            note: reels.error ? <p className="w-44 px-1 text-xs text-destructive xl:w-full" role="alert">{reels.error}</p> : videos.length === 0 ? <p className="px-1 text-xs text-muted-foreground">None yet.</p> : null,
          }] : []),
        ]}
        foot={
          <button type="button" onClick={() => choose("removed")} aria-current={onShow === "removed" ? "true" : undefined} data-testid="removed-gags-open"
            className={`min-h-11 shrink-0 rounded-md px-2 text-left text-xs hover:bg-muted xl:mt-auto ${onShow === "removed" ? "text-foreground" : "text-muted-foreground"}`}>
            Removed gags
          </button>
        }
      />

      {view.gags.map((g) => (
        <GagCard
          key={g.id}
          active={onShow === `p${g.id}`}
          factId={factId}
          reviewId={reviewId}
          gag={g}
          subjectNames={subjectNames}
          readOnly={readOnly}
          factLive={view.isActive}
          onView={accept}
          reportUnsaved={reportUnsaved}
          reportFace={reportFace}
          workbench={workbench}
          onReload={() => void load()}
          ideas={slot}
          next={next}
        />
      ))}

      {adding_ && (
        <NewGagCard
          active={onShow === "new"}
          factId={factId}
          reviewId={reviewId}
          subjectNames={subjectNames}
          title={showGag1 ? "Gag 1" : "New gag"}
          cancellable={!showGag1}
          onCancel={() => { reportUnsaved("new", false); setAdding(false); }}
          onView={(v) => {
            const had = new Set(view.gags.map((g) => g.id));
            reportUnsaved("new", false); accept(v); setAdding(false);
            const made = v.gags.find((g) => !had.has(g.id));
            if (made) choose(`p${made.id}`);
          }}
          reportUnsaved={reportUnsaved}
          ideas={slot}
          next={next}
        />
      )}

      {reels.gags.map((g, i) => (
        <ReelGagCard
          key={g.id} active={onShow === `v${g.id}`} factId={factId} template={reels.template} gag={g} number={i + 1} outfits={reels.outfits} readOnly={readOnly} next={next}
          takeOver={i === 0} onGag={reels.accept} onItem={reels.report} onRemove={() => void reels.setRemoved(g.id, true)}
        />
      ))}

      {(onShow === "removed" || onShow === "none") && (
        <GagFrame
          active data-testid="gag-other"
          words={onShow === "none" ? <><p className="text-sm text-muted-foreground">This fact has no gags. Add one from the list, or start from an idea.</p>{slot}</> : (
            <>
              <h2 className="font-display text-lg uppercase tracking-wide">Removed gags</h2>
              <RemovedGagsHistory factId={factId} reviewId={reviewId} readOnly={readOnly} factLive={view.isActive} />
              {reels.removed.map((g) => (
                <div key={g.id} className="flex flex-wrap items-center gap-3 rounded-md border border-dashed border-border p-3" data-testid="reel-gag-removed">
                  <p className="min-w-0 flex-1 truncate text-sm text-foreground">Video · {firstWords(g.direction.beats[1]?.happens) || "empty"} <span className="text-muted-foreground">({g.takes} {g.takes === 1 ? "take" : "takes"})</span></p>
                  <BarButton disabled={!reels.canAdd} title={reels.canAdd ? undefined : "This fact already has three video gags"} onClick={() => void reels.setRemoved(g.id, false).then(() => choose(`v${g.id}`))}>Bring it back</BarButton>
                </div>
              ))}
            </>
          )}
          stage={null}
          bar={null}
          next={next}
        />
      )}
    </GagWorkspace>
  );
}

/** Where the ideas sit while this gag is on screen. */
function IdeasSlot({ host }: { host: HTMLElement }) {
  const at = useCallback((el: HTMLDivElement | null) => { el?.appendChild(host); }, [host]);
  return <div ref={at} />;
}

/** The ideas over a gag's words: open while it has none, and folded once it does. */
function IdeasFold({ children, hasWords }: { children: ReactNode; hasWords: boolean }) {
  const [open, setOpen] = useState<boolean | null>(null);
  const shown = open ?? !hasWords;
  // Words arriving fold it, whatever he last did.
  useEffect(() => { if (hasWords) setOpen(null); }, [hasWords]);
  if (!children) return null;
  return (
    <section data-testid="gag-ideas-fold">
      <button type="button" onClick={() => setOpen(!shown)} aria-expanded={shown} className="inline-flex min-h-9 items-center gap-1 text-sm font-semibold text-primary">
        {shown ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />} The AI&apos;s gag ideas
      </button>
      <div hidden={!shown}>{children}</div>
    </section>
  );
}

/**
 * The editor shared by an existing gag and a new one (plan
 * PLAN_GAG_DIRECT_RENDER.md, F): the scene, the bubbles, and who is in the
 * scene, read from it. The eleven "More art direction" controls are gone
 * (David, Q1: 1): the scene and its bubbles are everything that shapes the
 * picture.
 */
function GagEditor({
  value,
  onChange,
  disabled,
  fieldErrors,
  cast,
}: {
  value: VisualPromptStrategyOverride;
  onChange: (next: VisualPromptStrategyOverride) => void;
  disabled: boolean;
  fieldErrors: Record<string, string>;
  cast: CastReading;
}) {
  return (
    <div className="space-y-4">
      <VisualConceptCard value={value} disabled={disabled} tokenizeError={fieldErrors["coreSceneOverride"]} onChange={onChange} />
      <CastChips value={value} cast={cast} disabled={disabled} />
      <BubbleEditor
        firstClass
        value={value}
        disabled={disabled}
        fieldErrors={fieldErrors}
        cast={{ entries: value.cast ?? [], read: value.castExtraction != null }}
        onChange={(next) => { onChange(next); cast.onBubblesEdited(next); }}
      />
    </div>
  );
}

/** Reading a draft's cast: its state, and the trigger the bubble editor pulls. */
interface CastReading {
  reading: boolean;
  error: string | null;
  /** Read the cast of this content's scene now (the Retry button). */
  read: (content: VisualPromptStrategyOverride) => void;
  /** A bubble was added or edited: read the cast if the scene changed since it was last read. */
  onBubblesEdited: (content: VisualPromptStrategyOverride) => void;
}

/**
 * The draft's cast, read in the browser's hands and stored nowhere until the
 * save (plan PLAN_GAG_DIRECT_RENDER.md, F): when the moderator adds or edits a
 * bubble after changing the scene, the scene is tokenized and its cast read,
 * so the speaker dropdown offers who the scene now shows. Save reads it again
 * if the scene or a speaker changed since (`prepareGag`).
 */
function useCastReading(
  factId: number,
  subjectNames: string[],
  draft: VisualPromptStrategyOverride,
  setDraft: (update: (prev: VisualPromptStrategyOverride) => VisualPromptStrategyOverride) => void,
): CastReading {
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The scene the cast was last read (or tried) for. A failed reading records
  // its scene too, so further bubble edits do not retry it: Try again does.
  const readFrom = useRef<string | null>(null);
  const current = castIsCurrent(draft);
  const scene = draft.coreSceneOverride ?? "";
  useEffect(() => {
    if (current) readFrom.current = scene;
  }, [current, scene]);
  const inFlight = useRef(false);

  const read = useCallback((content: VisualPromptStrategyOverride) => {
    const scene = content.coreSceneOverride ?? "";
    if (!scene.trim() || factId <= 0 || inFlight.current) return;
    inFlight.current = true;
    readFrom.current = scene;
    setReading(true);
    setError(null);
    void (async () => {
      try {
        // The scene alone is tokenized here: a bubble mid-edit is left as typed.
        const t = await tokenizeGag(content, { ...content, coreSceneOverride: undefined }, subjectNames);
        if (!t.ok) { setError(t.fieldErrors["coreSceneOverride"] ?? t.error ?? "The scene could not be read."); return; }
        const tokenized = t.content.coreSceneOverride ?? "";
        const r = await readCast(factId, tokenized, content.bubbles);
        if (!r.ok) { setError(`Reading who is in the scene failed: ${r.error}`); return; }
        readFrom.current = tokenized;
        // Applied only while the scene is still the one sent (an edit since
        // wins) and the draft has no current cast of its own: a save adopted
        // meanwhile, or a discard, already carries one, and a late reading
        // written over it would mark the saved card unsaved again.
        setDraft((prev) => (prev.coreSceneOverride ?? "") !== scene || castIsCurrent(prev) ? prev : {
          ...prev,
          coreSceneOverride: tokenized,
          cast: r.view.cast,
          castExtraction: r.view.castExtraction,
        });
      } finally {
        inFlight.current = false;
        setReading(false);
      }
    })();
  }, [factId, subjectNames, setDraft]);

  const onBubblesEdited = useCallback((content: VisualPromptStrategyOverride) => {
    if ((content.coreSceneOverride ?? "") !== readFrom.current) read(content);
  }, [read]);

  return { reading, error, read, onBubblesEdited };
}

/** "In this scene: mom, the bartender" — read-only; the scene is what changes it. */
function CastChips({ value, cast, disabled }: { value: VisualPromptStrategyOverride; cast: CastReading; disabled: boolean }) {
  const read = value.castExtraction != null;
  const current = castIsCurrent(value);
  return (
    <div className="rounded-sm border border-border bg-background px-3 py-2 space-y-1" data-testid="gag-cast">
      <p className="text-xs text-foreground flex items-center gap-1.5 flex-wrap">
        <Users className="w-3.5 h-3.5 text-muted-foreground" />
        <span className="font-semibold">In this scene:</span>
        {cast.reading ? (
          <span className="text-muted-foreground inline-flex items-center gap-1" data-testid="gag-cast-reading">
            <Loader2 className="w-3 h-3 animate-spin" /> Reading who is in the scene…
          </span>
        ) : !read ? (
          <span className="text-muted-foreground" data-testid="gag-cast-unread">not read yet. It is read when you add a bubble or save.</span>
        ) : (value.cast ?? []).length === 0 ? (
          <span className="text-muted-foreground" data-testid="gag-cast-empty">nobody but the subject.</span>
        ) : (
          (value.cast ?? []).map((c) => (
            <span key={c.label} title={c.description} data-testid="gag-cast-chip"
              className={`px-1.5 py-0.5 rounded-sm border text-[11px] ${current ? "border-primary/40 bg-primary/10 text-foreground" : "border-border bg-muted text-muted-foreground"}`}>
              {c.label}
            </span>
          ))
        )}
      </p>
      {read && !current && !cast.reading && (
        <p className="text-[11px] text-muted-foreground" data-testid="gag-cast-stale">Read from the scene before your edit; it is read again when you add a bubble or save.</p>
      )}
      {cast.error && (
        <p className="text-[11px] text-destructive flex items-center gap-2 flex-wrap" data-testid="gag-cast-error">
          <span>{cast.error}</span>
          <button type="button" disabled={disabled || cast.reading} onClick={() => cast.read(value)} data-testid="gag-cast-retry"
            className="px-2 py-0.5 border border-border rounded-sm hover:bg-muted text-foreground disabled:opacity-40">Try again</button>
        </p>
      )}
    </div>
  );
}

/** Prepare (tokenize and read the cast), then run `persist` with the prepared content; field errors stay on their fields. */
/** Busy and error state around one gag action (a draw, an approval, a removal). */
function useGagAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const act = useCallback(async (fn: () => Promise<GagResult>): Promise<GagResult> => {
    setBusy(true); setError(null);
    try {
      const r = await fn();
      if (!r.ok) setError(r.error);
      return r;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, setBusy, error, setError, act };
}

function useGagSave(factId: number, subjectNames: string[]) {
  const { busy, setBusy, error, setError, act } = useGagAction();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const run = useCallback(async (
    content: VisualPromptStrategyOverride,
    baseline: VisualPromptStrategyOverride | null,
    persist: (c: VisualPromptStrategyOverride) => Promise<GagResult>,
    onTokenized: (c: VisualPromptStrategyOverride) => void,
  ): Promise<GagResult | null> => {
    setBusy(true); setError(null);
    try {
      const t = await prepareGag(factId, content, baseline, subjectNames);
      onTokenized(t.content);
      if (!t.ok) { setFieldErrors(t.fieldErrors); setError(t.error); return null; }
      setFieldErrors({});
      const r = await persist(t.content);
      if (!r.ok) setError(r.error);
      return r;
    } finally {
      setBusy(false);
    }
  }, [factId, subjectNames, setBusy, setError]);
  return { busy, error, fieldErrors, run, act, setError };
}

function stateWords(g: GagView): string {
  if (g.state === "new") return "Not offered to users yet: goes live with the fact, once every gag has its male render approved (female and pet are optional)";
  if (g.draftRemoved) return "Removed in the unpublished changes; still offered to users until they are published";
  if (g.state === "approved_with_change") return "Offered to users as published; this gag has an unpublished change";
  return "Published";
}

/**
 * An unsaved gag edit kept in the browser, so closing the review or stepping
 * back does not lose it (the old Visual Concept editor's safety net; build
 * report, PR #956). Stored with the server version it was typed against: a
 * draft is restored only while that version is unchanged, and cleared once
 * it is saved, undone or overtaken.
 */
const draftKey = (key: string) => `gag-draft::${key}`;

function readStoredDraft(key: string, base: string, anyBase = false): VisualPromptStrategyOverride | null {
  try {
    const raw = window.localStorage.getItem(draftKey(key));
    if (!raw) return null;
    const stored = JSON.parse(raw) as { base?: string; draft?: VisualPromptStrategyOverride };
    if ((stored.base !== base && !anyBase) || !stored.draft) {
      window.localStorage.removeItem(draftKey(key));
      return null;
    }
    return stored.draft;
  } catch {
    return null;
  }
}

function clearStoredDraft(key: string): void {
  try { window.localStorage.removeItem(draftKey(key)); } catch { /* nothing kept */ }
}

function useStoredDraft(key: string, base: string, draft: VisualPromptStrategyOverride, unsaved: boolean): void {
  useEffect(() => {
    try {
      if (unsaved) window.localStorage.setItem(draftKey(key), JSON.stringify({ base, draft }));
      else window.localStorage.removeItem(draftKey(key));
    } catch {
      // Storage full or blocked: the edit simply isn't kept across a reload.
    }
  }, [key, base, draft, unsaved]);
}

function GagCard({
  active,
  factId,
  reviewId,
  gag,
  subjectNames,
  readOnly,
  factLive,
  onView,
  reportUnsaved,
  reportFace,
  workbench,
  onReload,
  ideas,
  next,
}: {
  active: boolean;
  factId: number;
  reviewId: number | null;
  gag: GagView;
  subjectNames: string[];
  readOnly: boolean;
  factLive: boolean;
  onView: (v: FactGagsView) => void;
  reportUnsaved: (key: string, unsaved: boolean) => void;
  reportFace: (gagId: number, shows: boolean) => void;
  workbench: WorkbenchOptions;
  onReload: () => void;
  ideas: ReactNode;
  next: ReactNode;
}) {
  const working = gag.pendingContent ?? gag.approvedContent ?? EMPTY_VISUAL_STRATEGY_OVERRIDE;
  const workingKey = JSON.stringify(working);
  const storeKey = `${factId}:${gag.id}`;
  // An edit kept from before a reload or a closed review comes back, if the
  // gag is still as it was when the edit was typed.
  // A kept edit comes back over a version a fill from the gag ideas wrote
  // since, whatever version it was typed against: the moderator did not make
  // that change (Codex 4649903945, PR #1136).
  const [draft, setDraft] = useState<VisualPromptStrategyOverride>(() => readStoredDraft(storeKey, workingKey, gag.prefilledUntouched) ?? working);
  // A new server version replaces the draft (a save, an undo, an idea used on
  // this gag); a fill from the gag ideas leaves unsaved typing over it.
  const seenKey = useRef(workingKey);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  useEffect(() => {
    if (seenKey.current === workingKey) return;
    const before = JSON.parse(seenKey.current) as VisualPromptStrategyOverride;
    seenKey.current = workingKey;
    if (gag.prefilledUntouched && !sameContent(draftRef.current, before)) return;
    setDraft(JSON.parse(workingKey) as VisualPromptStrategyOverride);
  }, [workingKey, gag.prefilledUntouched]);
  const dirty = !sameContent(draft, working);
  // Kept while the edit is unsaved, locked or not: a lock (a refresh, a step
  // change in flight) is not a save (Codex, PR #958 round 2).
  useStoredDraft(storeKey, workingKey, draft, dirty);
  const s = useGagSave(factId, subjectNames);
  const castReading = useCastReading(factId, subjectNames, draft, setDraft);
  const unsavedKey = `gag-${gag.id}`;
  // Description rows with unsaved typing, by version: folded into this gag's
  // one unsaved entry, so the leave guard and the actions it holds name the
  // gag until both its content and its descriptions are saved or undone
  // (Codex 4713938190, PR #1334).
  const [descUnsaved, setDescUnsaved] = useState<ReadonlySet<string>>(() => new Set());
  const reportDescUnsaved = useCallback((fp: string, unsaved: boolean) => {
    setDescUnsaved((prev) => {
      if (prev.has(fp) === unsaved) return prev;
      const next = new Set(prev);
      if (unsaved) next.add(fp); else next.delete(fp);
      return next;
    });
  }, []);
  const anyUnsaved = dirty || s.busy || descUnsaved.size > 0;
  useEffect(() => { reportUnsaved(unsavedKey, anyUnsaved); }, [reportUnsaved, unsavedKey, anyUnsaved]);
  useEffect(() => () => reportUnsaved(unsavedKey, false), [reportUnsaved, unsavedKey]);
  const done = (r: GagResult | null) => { if (r?.ok) onView(r.view); };

  const save = async () => done(await s.run(draft, working, (c) => gagApi.save(factId, gag.id, c, reviewId), setDraft));
  const remove = async () => {
    if (!window.confirm(`Remove Gag ${gag.ordinal}?`)) return;
    done(await s.act(() => gagApi.remove(factId, gag.id, reviewId)));
  };

  const locked = readOnly || s.busy;
  const picks = pickSet(gag);

  // One picture on screen. Choosing another star, or an earlier render, never draws or approves.
  const [showing, setShowing] = useState<Showing>(() => ({ kind: "male", role: firstRole(gag.roles.male) }));
  // The star shown moves to its working render when one starts or lands, so a draw is seen without a tap.
  const kind = "old" in showing ? showing.old.kind ?? "male" : showing.kind;
  const workingId = gag.roles[kind].working?.latestAttemptId ?? null;
  const seenWorking = useRef<Record<string, number | null>>({ [kind]: workingId });
  useEffect(() => {
    const before = seenWorking.current[kind];
    seenWorking.current[kind] = workingId;
    if (before !== undefined && before !== workingId && workingId != null) setShowing((x) => ("old" in x ? x : { kind, role: "working" }));
  }, [kind, workingId]);
  const screen = onScreen(gag, showing, picks[kind]?.attemptId ?? null);
  const [open, setOpen] = useState(false);
  const status = gag.roles[kind].working?.status ?? "missing";
  const inFlight = IN_FLIGHT.has(status);
  const drawing = GAG_EXAMPLE_KINDS.some((k) => IN_FLIGHT.has(gag.roles[k].working?.status ?? ""));
  const renders = useRenders(factId, gag.id, gagRendersKey(gag));

  const approve = async () => {
    if (!screen.approvable) return;
    const r = await s.act(() => gagApi.approve(factId, gag.id, screen.attemptId!, reviewId));
    done(r);
    // The male picture is the one the public sees, so its face is covered next.
    if (r.ok && kind === "male") setView("cover");
  };
  // "Save and draw": the edit is saved first, so the render draws exactly the
  // saved content; in a review it then passes today's gate to Test Renders;
  // then the chosen kinds are drawn. A refusal at any point stops there and
  // draws nothing.
  const saveAndDraw = async (kinds: GagExampleKind[]) => {
    if (workbench.drawBlockedReason) return;
    if (dirty) {
      const r = await s.run(draft, working, (c) => gagApi.save(factId, gag.id, c, reviewId), setDraft);
      if (!r?.ok) return;
      onView(r.view);
    }
    const refused = await workbench.beforeDraw();
    if (refused) { s.setError(refused); return; }
    if (kinds.includes(kind)) setShowing({ kind, role: "working" });
    done(await s.act(() => gagApi.runRenders(factId, gag.id, reviewId, kinds)));
  };
  // A picture needs drawing with no render of the gag as it is: none at all,
  // or only one drawn from an earlier version (Issue #1277).
  const restMissing = REST_KINDS.filter((k) => {
    const w = gag.roles[k].working;
    return w == null || w.status === "missing" || w.stale;
  });
  const hasScene = !!draft.coreSceneOverride?.trim();
  const canDraw = !locked && hasScene && !workbench.drawBlockedReason;
  const star = KIND_LABEL[kind].toLowerCase();

  // ─── The gag's steps (David, 2026-12-26): write, test renders, the example, its face covered, approved ──
  const [view, setView] = useState<"make" | "cover" | "finish">("make");
  const [placedAt, setPlacedAt] = useState(0);
  const mask = useFaceMask(picks.male?.attemptId ?? null, placedAt);
  const faceShows = picks.male != null && mask === null;
  useEffect(() => { reportFace(gag.id, faceShows); }, [reportFace, gag.id, faceShows]);
  useEffect(() => () => reportFace(gag.id, false), [reportFace, gag.id]);
  const described = gag.descriptions?.draft ?? gag.descriptions?.published;
  const male = gag.roles.male.working;
  const noExample = picks.male ? null : "Pick an example first";
  const steps: GagStep[] = [
    { key: "write", label: "Write the gag", done: hasScene && !dirty, onGo: () => setView("make") },
    { key: "render", label: "Test renders", done: picks.male != null || (male?.status === "done" && !male.stale), onGo: () => setView("make") },
    { key: "pick", label: "Pick the example", done: picks.male != null, onGo: () => { setView("make"); if (kind !== "male") setShowing({ kind: "male", role: firstRole(gag.roles.male) }); } },
    { key: "cover", label: "Cover the face", done: !!mask, locked: noExample, onGo: () => setView("cover") },
    { key: "approve", label: "Approve", done: described ? described.reviewed && descUnsaved.size === 0 : true, locked: descUnsaved.size ? null : noExample, onGo: () => setView("finish") },
  ];
  const toDo = nextStep(steps);
  // A line typed there keeps the last step open, even once the example is gone.
  const onView_ = picks.male || (view === "finish" && descUnsaved.size > 0) ? view : "make";
  const here = onView_ === "cover" ? "cover" : onView_ === "finish" ? "approve" : toDo && ["write", "render", "pick"].includes(toDo.key) ? toDo.key : "pick";
  const way = <GagSteps steps={steps} here={here} />;
  // The published example and the one waiting to replace it each have an oval of their own.
  const toCover = officialOf(gag.roles.male).filter((o) => o.example.imageUrl);
  const [coverRole, setCoverRole] = useState<string | null>(null);
  const covering = toCover.find((o) => o.role === coverRole) ?? toCover[toCover.length - 1] ?? null;
  const [approveAt, setApproveAt] = useState<HTMLElement | null>(null);
  const forward = !dirty && !inFlight && !screen.approvable && toDo && (toDo.key === "cover" || toDo.key === "approve") ? toDo.key : null;
  const earlier = steps.slice(0, 4).filter((x) => !x.done);

  const showVersion = (id: number) => {
    const at = GAG_EXAMPLE_KINDS.find((k) => gag.roles[k].working?.latestAttemptId === id);
    const old = renders.entries.find((e) => e.attemptId === id);
    if (at) setShowing({ kind: at, role: "working" });
    else if (old) setShowing({ old });
  };

  return (
    <>
    <GagFrame
      active={active && onView_ === "make"} steps={way} next={next} data-testid="gag-card" data-gag-slot={gag.slot} data-shortcut-scope="gag" data-shortcut-owns="s d e"
      words={
        <>
          <div className="flex items-start justify-between gap-2">
            <div className="space-y-1">
              <h2 className="flex flex-wrap items-center gap-2 text-sm font-bold text-foreground">
                Gag {gag.ordinal}
                {gag.isDefault && (
                  <span className="text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded-sm bg-primary/15 text-primary" data-testid="gag-default">Default</span>
                )}
                <span
                  className={`text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded-sm ${gag.availableToUsers ? "bg-green-600/15 text-green-700 dark:text-green-400" : "bg-muted text-muted-foreground"}`}
                  data-testid="gag-availability"
                >
                  {gag.availableToUsers ? "Offered to users" : "Hidden from users"}
                </span>
              </h2>
              <p className="text-xs text-muted-foreground" data-testid="gag-state">{stateWords(gag)}</p>
              <p className="text-xs text-muted-foreground" data-testid="gag-example-words">{`${exampleWords(picks)}.`}</p>
              {gag.grandfathered && (
                <p className="text-xs text-muted-foreground" data-testid="gag-grandfathered">
                  Approved before gags had male, female and pet examples. It stays offered to users; approving its three examples completes it.
                </p>
              )}
            </div>
            {!readOnly && (
              <button type="button" onClick={() => void remove()} disabled={locked} data-testid="gag-remove" aria-label={`Remove Gag ${gag.ordinal}`} title="Remove this gag"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-destructive/10 hover:text-destructive disabled:opacity-40">
                <Trash2 className="h-4 w-4" />
              </button>
            )}
          </div>
          {active && ideas && <IdeasFold hasWords={hasScene}>{ideas}</IdeasFold>}
          <GagEditor value={draft} onChange={setDraft} disabled={locked} fieldErrors={s.fieldErrors} cast={castReading} />
        </>
      }
      stage={
        <>
          <KindTiles gag={gag} picks={picks} kind={kind} onKind={(k) => setShowing({ kind: k, role: firstRole(gag.roles[k]) })} />
          <Stage bare={!screen.imageUrl && !inFlight}>
            <div className="contents" data-testid="gag-render" data-kind={kind} data-showing={"old" in showing ? "old" : showing.role}>
              <Picture gag={gag} showing={showing} screen={screen} factLive={factLive} onOpen={() => setOpen(true)} />
            </div>
          </Stage>
          {open && screen.imageUrl && <Lightbox label={`Gag ${gag.ordinal}, full screen`} onClose={() => setOpen(false)}><img src={screen.imageUrl} alt="" className="max-h-full max-w-full object-contain" /></Lightbox>}
        </>
      }
      note={<PictureNote gag={gag} showing={showing} screen={screen} factLive={factLive} dirty={dirty} onShow={setShowing} />}
      details={
        <>
          {!readOnly && restMissing.length > 0 && (
            <BarButton onClick={() => void saveAndDraw([...restMissing])} disabled={!canDraw || drawing} data-testid="gag-render-rest">
              <Play className="h-4 w-4" /> {dirty ? "Save and draw" : "Draw"} the {joinWithAnd(restMissing)} (optional)
            </BarButton>
          )}
          {"old" in showing && showing.old.gag && !readOnly && (
            <BarButton onClick={() => setDraft(showing.old.gag!)} disabled={locked} data-testid="gag-version-use"><Undo2 className="h-4 w-4" /> Use these words</BarButton>
          )}
          {renders.error && <p className="text-xs text-destructive" role="alert" data-testid="gag-versions-error">Couldn&apos;t load the versions: {renders.error}</p>}
          {!renders.loaded && !renders.error && <p className="flex items-center gap-1 text-xs text-muted-foreground"><Loader2 className="h-3 w-3 animate-spin" /> Loading versions…</p>}
          {renders.loaded && (
            <VersionStrip
              versions={renderVersions(renders.entries)} shown={screen.attemptId} onShow={showVersion} empty="No renders of this gag yet."
              older={renders.more && (
                <button type="button" onClick={() => void renders.loadOlder()} disabled={renders.loadingOlder} data-testid="gag-versions-older" className="h-16 shrink-0 rounded-md border border-border px-3 text-xs text-primary hover:bg-muted disabled:opacity-50">
                  {renders.loadingOlder ? <span className="inline-flex items-center gap-1"><Loader2 className="h-3 w-3 animate-spin" /> Loading older…</span> : "Older"}
                </button>
              )}
            />
          )}
          <GagHistory factId={factId} gagId={gag.id} reviewId={reviewId} readOnly={readOnly} factLive={factLive} title="Full record of every render"
            refreshKey={gagRendersKey(gag)} onDeleted={() => { onReload(); renders.dropped(); if ("old" in showing) setShowing({ kind, role: firstRole(gag.roles[kind]) }); }} />
        </>
      }
      message={(s.error || (workbench.drawBlockedReason && !readOnly)) && (
        <>
          {s.error && (
            <p className="text-sm text-destructive flex items-start gap-1.5 break-words" role="alert" data-testid="gag-error"><AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" /><span className="min-w-0">{s.error}</span></p>
          )}
          {workbench.drawBlockedReason && !readOnly && (
            <p className="text-xs text-amber-700 dark:text-amber-400 flex items-center gap-1" data-testid="gag-draw-blocked"><AlertTriangle className="w-3 h-3 shrink-0" /> {workbench.drawBlockedReason}</p>
          )}
        </>
      )}
      bar={!readOnly && (
        <>
          <BarButton onClick={() => void save()} disabled={locked || !dirty || !hasScene} data-testid="gag-save" data-shortcut="s" className={dirty ? "" : "max-sm:hidden"}>
            {s.busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} {dirty ? "Save" : "Saved"} <Kbd k="s" />
          </BarButton>
          {dirty && (
            <BarButton onClick={() => setDraft(working)} disabled={locked} data-testid="gag-undo" title="Undo edits"><Undo2 className="h-4 w-4" /> <span className="max-sm:sr-only">Undo edits</span></BarButton>
          )}
          <BarButton strong={(!screen.approvable && !forward) || dirty} onClick={() => void saveAndDraw([kind])} disabled={!canDraw || inFlight} data-testid="gag-save-and-draw" data-shortcut="d" title={workbench.drawBlockedReason ?? undefined}>
            {inFlight ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />} {dirty ? "Save and draw" : "Draw"} {star}{!dirty && status !== "missing" ? " again" : ""} <Kbd k="d" />
          </BarButton>
          {screen.approvable && (
            <BarButton onClick={() => void approve()} disabled={locked} data-testid="gag-approve-render" data-shortcut="e" className="border-green-600 bg-green-600 text-white hover:bg-green-700">
              <CheckCircle2 className="h-4 w-4" /> <span><span className="max-sm:sr-only">Use as the </span>{star} example</span> <Kbd k="e" />
            </BarButton>
          )}
          {forward && (
            <BarButton strong onClick={() => setView(forward === "cover" ? "cover" : "finish")} data-testid="gag-forward">
              {forward === "cover" ? "Cover the face" : "Approve"} <ArrowRight className="h-4 w-4" />
            </BarButton>
          )}
        </>
      )}
    />

    {covering && active && onView_ === "cover" && (
      <FaceMaskEditor key={covering.example.attemptId} attemptId={covering.example.attemptId} imageUrl={covering.example.imageUrl!} onSaved={() => { setPlacedAt((n) => n + 1); onReload(); }}>
        {(m) => (
          <GagFrame
            active steps={way} data-testid="gag-cover" data-one-thing=""
            words={
              <>
                <h2 className="text-sm font-bold text-foreground">Gag {gag.ordinal}: cover the face</h2>
                <p className="text-sm text-foreground">Everyone sees this picture as the example, so nobody&apos;s face shows in it. A member sees their own picture without the oval.</p>
                {toCover.length > 1 && (
                  <div role="group" aria-label="Which example" className="flex flex-wrap gap-2">
                    {toCover.map((o) => (
                      <BarButton key={o.role} onClick={() => setCoverRole(o.role)} aria-pressed={o === covering} disabled={m.busy || m.canSave} data-testid={`gag-cover-${o.role}`}
                        className={o === covering ? "border-primary bg-primary/10" : ""}>{roleWords(o.role, factLive)}</BarButton>
                    ))}
                  </div>
                )}
                {m.tools}
              </>
            }
            stage={<Stage tall>{m.picture}</Stage>}
            note={m.status}
            bar={
              <>
                <BarButton onClick={() => setView("make")} data-testid="gag-back"><ArrowLeft className="h-4 w-4" /> Renders</BarButton>
                {m.canSave
                  ? <BarButton strong disabled={m.busy} data-testid="gag-cover-save" onClick={() => void m.save().then((ok) => { if (ok) setView("finish"); })}>{m.busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save and go on <ArrowRight className="h-4 w-4" /></BarButton>
                  : <BarButton strong disabled={!m.placed} onClick={() => setView("finish")} data-testid="gag-cover-next">Approve <ArrowRight className="h-4 w-4" /></BarButton>}
              </>
            }
          />
        )}
      </FaceMaskEditor>
    )}

    <GagFrame
      active={active && onView_ === "finish"} steps={way} next={next} data-testid="gag-finish"
      words={
        <>
          <h2 className="text-sm font-bold text-foreground">Gag {gag.ordinal}: approve</h2>
          {earlier.length > 0
            ? <p className="text-sm text-amber-700 dark:text-amber-400" data-testid="gag-earlier">Still to do first: {joinWithAnd(earlier.map((x) => x.label.toLowerCase()))}.</p>
            : <p className="text-sm text-foreground">This is the example everyone sees, with the line members read beside it.</p>}
          <GagDescriptions factId={factId} reviewId={reviewId} gag={gag} readOnly={readOnly} onView={onView} onUnsaved={reportDescUnsaved}
            approveAt={approveAt} approveLabel={earlier.length ? "Approve the description" : "Approve this gag"} />
          {!toDo && <p className="flex items-center gap-1.5 text-sm font-semibold text-green-700 dark:text-green-400" role="status" data-testid="gag-ready"><CheckCircle2 className="h-4 w-4" /> Gag {gag.ordinal} is approved. {stateWords(gag)}.</p>}
        </>
      }
      stage={
        <Stage tall>
          {picks.male?.imageUrl && onView_ === "finish" && <MaskedExampleImage src={picks.male.imageUrl} faceMask={mask} alt="The example as everyone sees it" wrapperClassName="h-full w-full" className="h-full w-full object-contain" />}
        </Stage>
      }
      note={faceShows && <p className="text-amber-700 dark:text-amber-400">The face still shows. Cover it before the fact goes live.</p>}
      bar={
        <>
          <BarButton onClick={() => setView("cover")} data-testid="gag-back-cover"><ArrowLeft className="h-4 w-4" /> Cover the face</BarButton>
          <span ref={setApproveAt} className="contents" />
        </>
      }
    />
    </>
  );
}

/**
 * A gag's one-line descriptions (plan PLAN_PHASE7_AI_PICTURE_FLOW.md): one per
 * version — the published content's, and the draft content's when it differs.
 * Members see a description only once it is approved and describes the
 * published content; approving the published one shows it at once, and the
 * draft's goes live when the fact's changes are published. A gag whose
 * content is new or changed cannot be published without one.
 */
export function GagDescriptions({ factId, reviewId, gag, readOnly, onView, onUnsaved, approveAt, approveLabel }: {
  factId: number;
  reviewId: number | null;
  gag: GagView;
  readOnly: boolean;
  onView: (v: FactGagsView) => void;
  onUnsaved?: (contentFingerprint: string, unsaved: boolean) => void;
  /** Where its Approve button goes, and what it says: the bar, as the gag's last step. */
  approveAt?: HTMLElement | null;
  approveLabel?: string;
}) {
  const d = gag.descriptions;
  // One field, for the version being worked on, as the scene and bubbles
  // above it show the working version (David, 2026-11-27, UAT of PR #1334):
  // the draft's description while a changed draft exists, which goes live
  // with the fact's publish; otherwise the published one, which approving
  // shows to members at once (Q15: 1).
  const rows = d?.draft
    ? [{ version: d.draft, label: null, note: "It goes live when this fact's changes are published." }]
    : d?.published
      ? [{ version: d.published, label: null, note: "Approving it shows it to members now." }]
      : [];
  if (rows.length === 0) return null;
  return (
    // A field of the gag, beside its scene and bubbles; there is no separate
    // descriptions page (David, 2026-11-27, UAT of PR #1334).
    <div className="space-y-2" data-testid="gag-descriptions">
      <p className="text-sm font-semibold text-foreground">Description</p>
      <p className="text-xs text-muted-foreground mt-1">
        One line shown to members beside this gag&apos;s examples, written with their name. Use {"{NAME}"} for the person in the picture.
      </p>
      {rows.map((r) => (
        // One field for the gag, never remounted by a change of version: the
        // shown version's text reaches it through the row's reconciliation
        // rule, so typing the moderator has not approved survives a save that
        // changes the version (Codex 4715065992, PR #1339).
        <DescriptionRow key="description" factId={factId} reviewId={reviewId} gagId={gag.id}
          version={r.version} label={r.label} note={r.note} readOnly={readOnly} onView={onView} onUnsaved={onUnsaved} approveAt={approveAt} approveLabel={approveLabel} />
      ))}
    </div>
  );
}

function descriptionStatus(v: GagDescriptionView): string {
  return draftingWords(v) ?? (v.reviewed ? "Approved." : "Drafted by AI. Check it, edit it if needed, and approve it.");
}

export function DescriptionRow({ factId, reviewId, gagId, version, label, note, readOnly, onView, onUnsaved, approveAt, approveLabel }: {
  factId: number;
  reviewId: number | null;
  gagId: number;
  version: GagDescriptionView;
  label: string | null;
  note: string;
  readOnly: boolean;
  onView: (v: FactGagsView) => void;
  approveAt?: HTMLElement | null;
  approveLabel?: string;
  /** Whether the field holds typing not yet saved (or a save in flight), for the leave guard. */
  onUnsaved?: (contentFingerprint: string, unsaved: boolean) => void;
}) {
  const [text, setText] = useState(version.text ?? "");
  // Text arriving from the server (an AI draft landing, another moderator's
  // save) replaces the field only while it still shows the server text it
  // last adopted: typing the moderator has not saved is never discarded by a
  // background update (Codex 4713846837, PR #1334; GagCard's rule for gag
  // content, Codex 4649903945). After the moderator's own save the field
  // adopts the saved, canonicalised text.
  // Held as state, and dirtiness measured against it, so a draft landing in
  // an untouched field never reads as unsaved typing, not even for a render.
  const [adopted, setAdopted] = useState(version.text ?? "");
  const textRef = useRef(text);
  textRef.current = text;
  const adoptedRef = useRef(adopted);
  adoptedRef.current = adopted;
  // The same rule holds when the shown version itself changes (a saved scene
  // change, a draft replaced, content arriving by reload): an untouched field
  // shows the new version's text, typing stays and still counts as unsaved,
  // and Approve then saves it for the version now shown.
  useEffect(() => {
    const incoming = version.text ?? "";
    if (incoming === adoptedRef.current) return;
    if (textRef.current === adoptedRef.current) setText(incoming);
    setAdopted(incoming);
  }, [version.text, version.contentFingerprint]);
  const { busy, error, act } = useGagAction();
  const dirty = text.trim() !== adopted;
  const fp = version.contentFingerprint;
  useEffect(() => { onUnsaved?.(fp, dirty || busy); }, [onUnsaved, fp, dirty, busy]);
  useEffect(() => () => onUnsaved?.(fp, false), [onUnsaved, fp]);
  const earlierText = version.earlierText;
  const canApprove = !readOnly && !busy && text.trim().length > 0 && (dirty || !version.reviewed);
  const fpRef = useRef(fp);
  fpRef.current = fp;
  const approve = async () => {
    const sentFp = fp;
    const r = await act(() => gagApi.saveDescription(factId, gagId, sentFp, text, reviewId));
    if (!r.ok) return;
    // The moderator's own save: show what was stored, canonicalised, and treat
    // it as adopted, unless the shown version changed while it was in flight.
    const d = r.view.gags.find((g) => g.id === gagId)?.descriptions;
    const saved = [d?.published, d?.draft].find((v) => v?.contentFingerprint === sentFp)?.text;
    if (saved != null && fpRef.current === sentFp) { adoptedRef.current = saved; setAdopted(saved); setText(saved); }
    onView(r.view);
  };
  const inBar = approveLabel != null;
  const button = (
    <BarButton onClick={() => void approve()} disabled={!canApprove} data-testid="gag-description-approve"
      className={inBar && canApprove ? "border-green-600 bg-green-600 text-white hover:bg-green-700" : "border-primary/50 text-primary"}>
      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} {version.reviewed && !dirty ? "Approved" : version.reviewed ? "Save and approve" : approveLabel ?? "Approve description"}
    </BarButton>
  );
  return (
    <div className="space-y-1.5" data-testid="gag-description-row">
      {inBar && approveAt && !readOnly && createPortal(button, approveAt)}
      {label && <p className="text-xs font-medium text-foreground">{label}</p>}
      <AutoTextarea
        rows={1}
        value={text}
        maxLength={160}
        onChange={(e) => setText(e.target.value.replace(/\n+/g, " "))}
        disabled={readOnly || busy}
        placeholder="{NAME} throws the grenade in a straight line, blasting soldiers to the side."
        aria-label={label ? `${label} description` : "Description"}
        data-testid="gag-description-input"
        className="w-full rounded-sm border border-border bg-background px-2 py-1.5 text-sm text-foreground disabled:opacity-60"
      />
      <p className={`text-xs ${version.drafting === "failed" ? "text-destructive" : "text-muted-foreground"}`} data-testid="gag-description-status">
        {version.drafting === "drafting" && <Loader2 aria-hidden="true" className="mr-1 inline h-3 w-3 animate-spin align-[-2px]" />}
        {descriptionStatus(version)} {!version.reviewed && note}
      </p>
      {/* Offered while this version is unreviewed, AI draft or none (Codex 4713938194). */}
      {!version.reviewed && earlierText && text.trim() !== earlierText && !readOnly && (
        <button type="button" onClick={() => setText(earlierText)} disabled={busy} data-testid="gag-description-use-earlier"
          className="text-xs underline text-primary disabled:opacity-40">
          Start from the earlier description: &ldquo;{earlierText}&rdquo;
        </button>
      )}
      {error && <p className="text-xs text-destructive" data-testid="gag-description-error">{error}</p>}
      {!readOnly && (
        <div className="flex flex-wrap gap-2">
        {!inBar && button}
        {dirty && (
          <button type="button" onClick={() => setText(adopted)} disabled={busy} data-testid="gag-description-undo"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm border border-border rounded-sm hover:bg-muted text-foreground disabled:opacity-40">
            Undo edits
          </button>
        )}
        </div>
      )}
    </div>
  );
}

/** A new gag's draft has no server version to be typed against. */
const NEW_BASE = "new";

/** Whether a new gag's draft is kept from before, so the panel opens it again. */
export function hasStoredNewGagDraft(factId: number): boolean {
  return readStoredDraft(`${factId}:new`, NEW_BASE) != null;
}

/**
 * Move the empty card's kept typing onto the gag the first idea filled: kept
 * against that gag's current version, so its card opens with the typing as
 * an unsaved edit over it (plan item 9).
 */
function moveNewDraftOnto(factId: number, gag: GagView): void {
  const typed = readStoredDraft(`${factId}:new`, NEW_BASE);
  if (!typed) return;
  const working = gag.pendingContent ?? gag.approvedContent ?? EMPTY_VISUAL_STRATEGY_OVERRIDE;
  try {
    window.localStorage.setItem(draftKey(`${factId}:${gag.id}`), JSON.stringify({ base: JSON.stringify(working), draft: typed }));
  } catch { /* not kept: the filled gag shows as it is */ }
  clearStoredDraft(`${factId}:new`);
}

function NewGagCard({
  active,
  factId,
  reviewId,
  subjectNames,
  title,
  cancellable,
  onCancel,
  onView,
  reportUnsaved,
  ideas,
  next,
}: {
  active: boolean;
  ideas: ReactNode;
  next: ReactNode;
  factId: number;
  reviewId: number | null;
  subjectNames: string[];
  title: string;
  cancellable: boolean;
  onCancel: () => void;
  onView: (v: FactGagsView) => void;
  reportUnsaved: (key: string, unsaved: boolean) => void;
}) {
  const storeKey = `${factId}:new`;
  const [draft, setDraft] = useState<VisualPromptStrategyOverride>(() => readStoredDraft(storeKey, NEW_BASE) ?? EMPTY_VISUAL_STRATEGY_OVERRIDE);
  const s = useGagSave(factId, subjectNames);
  const castReading = useCastReading(factId, subjectNames, draft, setDraft);
  const save = async () => {
    const r = await s.run(draft, null, (c) => gagApi.create(factId, c, reviewId), setDraft);
    // Cleared here, before the parent closes this card: an effect would not
    // run once the card is gone (Codex, PR #958 round 1). A failed save keeps it.
    if (r?.ok) { clearStoredDraft(storeKey); onView(r.view); }
  };
  const hasScene = useMemo(() => !!draft.coreSceneOverride?.trim(), [draft]);
  const typed = !sameContent(draft, EMPTY_VISUAL_STRATEGY_OVERRIDE);
  useStoredDraft(storeKey, NEW_BASE, draft, typed);
  useEffect(() => { reportUnsaved("new", typed || s.busy); }, [reportUnsaved, typed, s.busy]);
  useEffect(() => () => reportUnsaved("new", false), [reportUnsaved]);
  return (
    <GagFrame
      active={active} next={next} data-testid="gag-new" data-shortcut-scope="gag" data-shortcut-owns="s d e"
      words={
        <>
          <h2 className="text-sm font-bold text-foreground">{title}</h2>
          {active && ideas && <IdeasFold hasWords={hasScene}>{ideas}</IdeasFold>}
          <GagEditor value={draft} onChange={setDraft} disabled={s.busy} fieldErrors={s.fieldErrors} cast={castReading} />
        </>
      }
      stage={<Stage bare><span className="p-3">Write the scene and save it. Then you can draw it.</span></Stage>}
      message={s.error && <p className="text-sm text-destructive flex items-start gap-1.5 break-words" role="alert" data-testid="gag-error"><AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" /><span className="min-w-0">{s.error}</span></p>}
      bar={
        <>
          <BarButton strong onClick={() => void save()} disabled={s.busy || !hasScene} data-testid="gag-new-save">
            {s.busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save gag
          </BarButton>
          {cancellable && <BarButton onClick={() => { clearStoredDraft(storeKey); onCancel(); }} disabled={s.busy}>Cancel</BarButton>}
        </>
      }
    />
  );
}
