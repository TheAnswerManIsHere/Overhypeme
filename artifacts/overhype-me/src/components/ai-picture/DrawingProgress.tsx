/**
 * @purpose The Overhype's drawing screen (plan docs/plans/PLAN_OVERHYPE_WHO.md, C6; docs/ai-context/async-ui-status.md): only what the server reports — the attempt's own interpretation, an animated bar, Queued → Drawing → Ready ticked as they pass, a timer counted from when it was asked for (so leaving and coming back does not reset it), a "taking longer than usual" line past 90 seconds, and a line of its own when a status read fails.
 * @subsystem visual-pipeline
 *
 * No percentage, no "usually under a minute" and no Finishing stage: nothing
 * measures them.
 */
import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import type { MemberPictureState } from "./pictureApi";

const LONG_WAIT_MS = 90_000;
const STAGES: Array<{ key: "queued" | "drawing" | "done"; label: string }> = [
  { key: "queued", label: "Queued" },
  { key: "drawing", label: "Drawing" },
  { key: "done", label: "Ready" },
];

function elapsedWords(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

interface Props {
  picture: MemberPictureState;
  /** The attempt's own gag's example, when the page knows it; never the form's current selection. */
  exampleUrl: string | null;
  /** The last status read failed; the page is still retrying. */
  readFailed: boolean;
}

export function DrawingProgress({ picture, exampleUrl, readFailed }: Props) {
  const startedAt = Date.parse(picture.createdAt);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const elapsed = Number.isFinite(startedAt) ? now - startedAt : 0;
  const reached = picture.status === "drawing" ? 1 : 0;

  return (
    <section className="space-y-4 rounded-md border border-white/10 p-4" role="status" aria-live="polite" data-testid="ai-picture-drawing-progress">
      {exampleUrl && (
        <div className="flex justify-center">
          <img src={exampleUrl} alt="The interpretation being drawn" className="max-h-56 rounded object-contain opacity-80" data-testid="ai-picture-drawing-example" />
        </div>
      )}
      <div className="h-2 w-full overflow-hidden rounded-full bg-white/10" aria-hidden>
        <div className="h-full w-1/3 animate-[indeterminate_1.6s_ease-in-out_infinite] rounded-full bg-primary" />
      </div>
      <ol className="flex justify-between text-sm" data-testid="ai-picture-drawing-stages">
        {STAGES.map((stage, i) => {
          const done = i < reached;
          const current = i === reached;
          return (
            <li key={stage.key} className={`flex items-center gap-1 ${current ? "font-semibold text-white" : done ? "text-white/80" : "text-white/40"}`}
              aria-current={current ? "step" : undefined} data-testid={`ai-picture-stage-${stage.key}`}>
              {done ? <Check className="h-4 w-4 text-primary" aria-label="done" /> : <span className={`h-2 w-2 rounded-full ${current ? "bg-primary" : "bg-white/30"}`} aria-hidden />}
              {stage.label}
            </li>
          );
        })}
      </ol>
      <p className="text-sm">
        {picture.status === "queued" ? "Waiting to start drawing…" : "Drawing your Overhype…"}{" "}
        <span className="tabular-nums text-muted-foreground" data-testid="ai-picture-elapsed">{elapsedWords(elapsed)}</span>
      </p>
      {elapsed > LONG_WAIT_MS && (
        <p className="text-sm text-muted-foreground" data-testid="ai-picture-long-wait">
          Taking longer than usual — it'll keep going. You can leave; it will be in your Library.
        </p>
      )}
      {readFailed && (
        <p className="text-sm text-amber-400" data-testid="ai-picture-read-failed">Couldn't check — retrying.</p>
      )}
    </section>
  );
}
