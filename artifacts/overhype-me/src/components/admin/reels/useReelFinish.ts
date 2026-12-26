/** PROTOTYPE (Issue #2235): a video gag's announcer and captions as they are worked on: what is saved, its readings, and the voice track made from the one in use. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { resolveIdentityForms } from "@workspace/api-zod";
import { REEL_STAR_NAME, type ReelGagView, type ReelStar } from "@workspace/api-zod/reelDirection";
import {
  buildVoiceTrack, emptyReelFinish, pacingFor, placePhrases, reelCues, reelLineWords, reelPhrases, sameReading,
  type ReelFinish, type ReelPacing, type ReelReadingView,
} from "@workspace/api-zod/reelVoice";
import { ReelRequestError, messageOf, newKey, reelsApi } from "./api";
import type { VoiceTrack } from "./ReelPlayer";

const SAVE_MS = 600;
const POLL_MS = 1200;

export function useReelFinish(gag: ReelGagView, template: string, star: ReelStar, on: boolean, onGag: (g: ReelGagView) => void) {
  const [f, setF] = useState<ReelFinish>(() => gag.finish ?? emptyReelFinish());
  const [readings, setReadings] = useState<ReelReadingView[] | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<"saved" | "saving" | "failed">("saved");
  const [sound, setSound] = useState<{ id: number; samples: Float32Array; rate: number } | null>(null);
  const alive = useRef(true);
  const now = useRef(f);
  now.current = f;
  /** The words of the newest change not yet known to be saved. */
  const unsaved = useRef<ReelFinish | null>(null);
  const tell = useRef(onGag);
  tell.current = onGag;

  const save = useCallback(async (keepalive = false) => {
    const sent = unsaved.current;
    if (!sent) return;
    try {
      const g = await reelsApi.saveFinish(gag.id, sent, keepalive);
      if (unsaved.current === sent) { unsaved.current = null; if (alive.current) { setSaved("saved"); tell.current(g); } }
    } catch { if (alive.current && unsaved.current === sent) setSaved("failed"); }
  }, [gag.id]);
  useEffect(() => {
    if (unsaved.current !== f) return;
    const t = setTimeout(() => void save(), SAVE_MS);
    return () => clearTimeout(t);
  }, [f, save]);
  useEffect(() => { alive.current = true; return () => { alive.current = false; void save(true); }; }, [save]);

  const change = useCallback((to: (x: ReelFinish) => ReelFinish) => {
    const next = to(now.current);
    now.current = next;
    unsaved.current = next;
    setSaved("saving");
    setF(next);
  }, []);

  // ─── The readings ──────────────────────────────────────────────────────────
  const load = useCallback(async () => {
    try { const list = await reelsApi.readings(gag.id); if (alive.current) setReadings(list); } catch (err) { if (alive.current) { setReadings((r) => r ?? []); setError(`The readings could not be loaded. ${messageOf(err)}`); } }
  }, [gag.id]);
  useEffect(() => { if (on) void load(); }, [on, load]);
  const asking = readings?.some((r) => r.status === "asking") ?? false;
  useEffect(() => {
    if (!asking) return;
    const t = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(t);
  }, [asking, load]);

  // A new reading takes its place the moment it arrives.
  const awaited = useRef<number | null>(null);
  useEffect(() => {
    const r = readings?.find((x) => x.id === awaited.current);
    if (!r || r.status === "asking") return;
    awaited.current = null;
    if (r.status === "done") change((x) => ({ ...x, readingId: r.id })); else setError(r.error);
  }, [readings, change]);

  const busy = useRef(false);
  const key = useRef<string | null>(null);
  const read = async () => {
    if (busy.current) return;
    busy.current = true;
    setSending(true);
    setError(null);
    // A lost reply is looked for under the same key, so a second press never pays for a reading already made.
    key.current ??= newKey();
    try {
      const made = await reelsApi.askReading({ key: key.current, gagId: gag.id, marks: now.current.marks });
      key.current = null;
      awaited.current = made.id;
      if (alive.current) setReadings((r) => [made, ...(r ?? []).filter((x) => x.id !== made.id)]);
    } catch (err) {
      if (err instanceof ReelRequestError) key.current = null;
      if (alive.current) setError(messageOf(err));
    } finally {
      busy.current = false;
      if (alive.current) setSending(false);
    }
  };

  // ─── The voice track ───────────────────────────────────────────────────────
  const reading = readings?.find((r) => r.id === f.readingId && r.status === "done") ?? null;
  const id = reading?.id ?? null;
  useEffect(() => {
    if (id === null) return;
    let live = true;
    void (async () => {
      try {
        const bytes = await reelsApi.readingSound(id);
        const decoded = await new OfflineAudioContext(1, 1, 44_100).decodeAudioData(bytes);
        if (live) setSound({ id, samples: decoded.getChannelData(0).slice(), rate: decoded.sampleRate });
      } catch (err) { if (live) setError(`The announcer's sound could not be loaded. ${messageOf(err)}`); }
    })();
    return () => { live = false; };
  }, [id]);

  const words = useMemo(() => reelLineWords(template, resolveIdentityForms(REEL_STAR_NAME, star === "male" ? "he/him" : star === "female" ? "she/her" : "they/them")), [template, star]);
  const phrases = useMemo(() => (reading ? reelPhrases(reading.words, reading.marks) : []), [reading]);
  const kept = id === null ? undefined : f.pacing[id];
  const pacing = useMemo(() => pacingFor(phrases, kept), [phrases, kept]);
  const placed = useMemo(() => placePhrases(phrases, pacing), [phrases, pacing]);
  const cues = useMemo(() => reelCues(placed, f.marks), [placed, f.marks]);
  const track = useMemo<VoiceTrack | null>(() => (sound && sound.id === id && placed.length ? { samples: buildVoiceTrack(sound.samples, sound.rate, placed), rate: sound.rate, placed } : null), [sound, id, placed]);
  const setPacing = (p: ReelPacing | null) => {
    if (id === null) return;
    change((x) => { const { [id]: _old, ...others } = x.pacing; return { ...x, pacing: p ? { ...others, [id]: p } : others }; });
  };

  return {
    f, change, saved, save, words, readings, reading, sending: sending || asking, error, read, phrases: placed, pacing, setPacing, paced: kept !== undefined, cues, track,
    /** The words are marked differently from how the reading in use was asked for. */
    stale: reading !== null && !sameReading(reading.marks, f.marks),
  };
}
export type ReelFinishing = ReturnType<typeof useReelFinish>;
