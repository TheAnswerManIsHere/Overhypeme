/**
 * @purpose The drawing screen's live animation as a component (plan docs/plans/PLAN_DRAWING_SHOW_LIVE.md): the frame, the mute, the one invitation to tap for sound or tilt, and the line a hidden reward appears on.
 * @subsystem visual-pipeline
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { Volume2, VolumeX } from "lucide-react";
import { mountShow, type ShowHost, type ShowMoment } from "./show/host";
import { useCelebrating } from "@/components/checkout/celebration/showing";
import { readPicture } from "./show/picture";
import type { ShowName } from "./show/roster";
import { readMuted, rememberMuted } from "./show/sound";

/** How long a hidden reward's line stays. */
const WINK_MS = 3_000;

interface Props {
  name: ShowName;
  figure: "human" | "pet";
  still: boolean;
  frame: CSSProperties;
  /** The wait at an instant of the page's monotonic clock; asked once per frame. */
  moment: (mono: number) => ShowMoment;
  /** The server says the picture is ready. */
  done: boolean;
  /** The finished picture's address, once it is ready. */
  imageUrl: string | null;
}

export function LiveShow({ name, figure, still, frame, moment, done, imageUrl }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const host = useRef<ShowHost | null>(null);
  // The latest render's reader: a frame never waits for a render to use the newest server read.
  const live = useRef(moment);
  live.current = moment;
  const [muted, setMuted] = useState(readMuted);
  const mutedNow = useRef(muted);
  // A purchase's celebration has the sound while it plays; its mute is this one, so it is read again after.
  const celebrating = useCelebrating();
  mutedNow.current = muted || celebrating;
  const [waiting, setWaiting] = useState({ sound: false, tilt: false });
  const [wink, setWink] = useState<{ text: string } | null>(null);
  const loaded = useRef<HTMLImageElement | null>(null);

  // A layout effect, because leaving for a page that is still loading hides this one and only stops these:
  // anything else would play on, out of sight, until that page arrives.
  useLayoutEffect(() => {
    if (!box.current) return;
    const h = mountShow(box.current, {
      name, figure, still, muted: mutedNow.current,
      moment: (mono) => live.current(mono),
      onWink: (text) => setWink({ text }),
      onWaiting: (w) => setWaiting((was) => (was.sound === w.sound && was.tilt === w.tilt ? was : w)),
    });
    host.current = h;
    if (loaded.current) h.setPicture(readPicture(loaded.current));
    return () => { host.current = null; h.dispose(); };
  }, [name, figure, still]);

  const covered = useRef(celebrating);
  useEffect(() => {
    if (covered.current === celebrating) return;
    covered.current = celebrating;
    const m = readMuted();
    if (!celebrating) setMuted(m);
    host.current?.setMuted(celebrating || m);
  }, [celebrating]);

  useEffect(() => { if (done) host.current?.finish(); }, [done]);

  useEffect(() => {
    if (!imageUrl) return;
    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (cancelled) return;
      loaded.current = img;
      host.current?.setPicture(readPicture(img));
    };
    img.src = imageUrl;
    return () => { cancelled = true; };
  }, [imageUrl]);

  useEffect(() => {
    if (!wink) return;
    const t = setTimeout(() => setWink(null), WINK_MS);
    return () => clearTimeout(t);
  }, [wink]);

  const toggleMute = () => {
    const m = !muted;
    setMuted(m);
    rememberMuted(m);
    host.current?.setMuted(m);
  };
  const invite = waiting.sound && waiting.tilt ? "Tap for sound and tilt" : waiting.sound ? "Tap for sound" : waiting.tilt ? "Tap to turn on tilt" : null;

  return (
    <div className="space-y-2">
      <div className="relative mx-auto w-full overflow-hidden rounded bg-black" style={frame}>
        <div ref={box} className="absolute inset-0" aria-hidden />
        <button type="button" onClick={toggleMute} aria-pressed={muted} aria-label="Mute" data-testid="ai-picture-show-mute"
          className="absolute right-1 top-1 z-10 flex h-11 w-11 items-center justify-center rounded-full bg-black/50 text-white">
          {muted ? <VolumeX className="h-5 w-5" aria-hidden /> : <Volume2 className="h-5 w-5" aria-hidden />}
        </button>
        {invite && (
          <button type="button" onClick={() => host.current?.accept()} data-testid="ai-picture-show-invite"
            className="absolute bottom-4 left-1/2 z-10 min-h-12 -translate-x-1/2 whitespace-nowrap rounded-full bg-primary px-5 font-bold text-primary-foreground shadow-lg shadow-black/50 active:scale-95">
            {invite}
          </button>
        )}
      </div>
      {/* Its own line, always there, so a reward never moves the page or covers a phrase; a joke is not status, so it is not announced. */}
      <p className="min-h-10 text-center text-sm text-muted-foreground" aria-hidden data-testid="ai-picture-show-wink">{wink?.text}</p>
    </div>
  );
}
