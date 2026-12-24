/**
 * @purpose What stands in the framing window's place while a HEIC the browser cannot open is made ready (plan PLAN_HEIC_FRAMING.md, Issue #2189): the photo question, then the wait, which can be left at any time, then either the photo or a plain reason and Try again. Leaving drops it: a late answer does nothing.
 * @subsystem accounts-auth
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { usePhotoConfirmation } from "@/components/PhotoConfirmationProvider";
import { failureCopy } from "@/lib/failure-copy";
import { HEIC_NOT_READY, isHeicLimit, needsNewConfirmation, prepareHeic } from "@/lib/prepareHeic";
import { isReadOnlyNow, noteReadOnlyRefusal } from "@/lib/readOnlyNotice";

export function HeicPreparing({ file, onReady, onCancel, cancelLabel }: {
  file: File;
  onReady: (jpeg: File) => void;
  onCancel: () => void;
  cancelLabel: string;
}) {
  const ask = usePhotoConfirmation();
  const [failed, setFailed] = useState<{ words: string; again: boolean } | null>(null);
  const [asking, setAsking] = useState(true);
  const version = useRef<string | null>(null);
  const run = useRef<AbortController | null>(null);
  const latest = useRef({ ask, onReady, onCancel });
  latest.current = { ask, onReady, onCancel };

  const start = useCallback(async () => {
    const mine = new AbortController();
    run.current = mine;
    setFailed(null);
    if (isReadOnlyNow()) { noteReadOnlyRefusal(); latest.current.onCancel(); return; }
    if (!version.current) {
      setAsking(true);
      version.current = await latest.current.ask("photo");
      if (mine.signal.aborted) return;
      if (!version.current) { latest.current.onCancel(); return; }
    }
    setAsking(false);
    try {
      const jpeg = await prepareHeic(file, version.current, mine.signal);
      if (!mine.signal.aborted) latest.current.onReady(jpeg);
    } catch (err: unknown) {
      if (mine.signal.aborted) return;
      if (needsNewConfirmation(err)) version.current = null;
      setFailed({ words: failureCopy(err, HEIC_NOT_READY), again: !isHeicLimit(err) });
    }
  }, [file]);

  useEffect(() => {
    // On the next tick, so an effect React runs and undoes at once asks nothing.
    const t = setTimeout(() => void start(), 0);
    return () => { clearTimeout(t); run.current?.abort(); };
  }, [start]);

  return (
    <div className="space-y-4 py-6 text-center" data-testid="heic-preparing">
      {failed ? (
        <>
          <p className="text-destructive text-sm font-medium" role="alert">{failed.words}</p>
          {failed.again && <Button type="button" onClick={() => void start()} className="w-full">Try again</Button>}
        </>
      ) : (
        <p className="flex items-center justify-center gap-2 text-sm text-foreground" role="status">
          <Loader2 className="w-4 h-4 animate-spin" /> {asking ? "One question first…" : "Getting your photo ready…"}
        </p>
      )}
      <button type="button" onClick={onCancel} className="text-xs text-muted-foreground hover:text-foreground underline transition-colors">
        {cancelLabel}
      </button>
    </div>
  );
}
