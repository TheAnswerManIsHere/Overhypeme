/**
 * @purpose Lets a celebration be heard without a tap inside it (docs/plans/PLAN_PURCHASE_CELEBRATION.md): the press that starts a purchase is the buyer's last touch on our own page, so it opens the audio session, silently, and keeps it for that purchase. A muted buyer's press opens nothing.
 * @subsystem membership
 */
import { readMuted } from "@/components/ai-picture/show/sound";

let kept: AudioContext | null = null;

/** Call inside the press. Claims nothing from other apps: it stays silent and is put to sleep at once. */
export function armSound(): void {
  if (readMuted() || kept) return;
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return;
  try {
    const a = kept = new Ctx({ latencyHint: "interactive" });
    const s = a.createBufferSource();
    s.buffer = a.createBuffer(1, 1, 22050); s.connect(a.destination); s.start();
    void a.resume().then(() => (kept === a ? a.suspend() : undefined)).catch(() => { /* held: the celebration asks */ });
  } catch { kept = null; }
}

/** The session the press opened, for the celebration to use and close. */
export function takeArmedSound(): AudioContext | null {
  const a = kept;
  kept = null;
  return a && a.state !== "closed" ? a : null;
}

/** The buyer went elsewhere without paying. */
export function disarmSound(): void { void takeArmedSound()?.close().catch(() => { /* already gone */ }); }
