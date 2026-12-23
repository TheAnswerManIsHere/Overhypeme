/**
 * @purpose The Entrance (docs/plans/PLAN_PURCHASE_CELEBRATION.md): a title sequence. A searchlight finds the name, it slams in, an impossible fact, then LEGENDARY. Leaning or dragging moves the light; a tap is a camera flash. A pack is one title card.
 * @subsystem membership
 */
import { clamp, smooth } from "@/components/ai-picture/show/math";
import { createSparks } from "./gl";
import { breakName, letter } from "./lettering";
import { createMarquee, type Word } from "./marquee";
import { factFor } from "./purchase";
import { passed, type Scene, type SceneContext } from "./scene";

const SLAM = 1.4, FACT = 3.1;
/** Arrives from far too close, hits, settles. */
const slam = (s: number) => 1 + 2.4 * Math.pow(1 - clamp(s / 0.17), 2.2) + (s > 0.17 ? 0.035 * Math.exp(-(s - 0.17) * 9) * Math.cos((s - 0.17) * 40) : 0);

export function entrance(c: SceneContext): Scene {
  const { gl, purchase, sound } = c, px = c.light() ? 480 : 860;
  const name = letter(gl, purchase.legendary ? breakName(c.name) : [String(purchase.hy)], 0.88, purchase.legendary ? 0.46 : 0.62, px);
  const big = letter(gl, [purchase.legendary ? "LEGENDARY" : "HYPIUM"], 0.9, 0.4, px);
  const marquee = createMarquee(gl), sparks = createSparks(gl, 420), fact = factFor(c.name, c.turn);
  let lamp: [number, number] = [-0.9, 0.5], flash = 0, hand = 0;
  const a: Word = { art: name, at: [0, 0, 1], on: 0, burn: 0 }, b: Word = { art: big, at: [0, 0, 1], on: 0, burn: 1 };

  return {
    frame(m) {
      const { t, dt, after, input } = m, half = c.half(), L = purchase.legendary;
      // Where the light goes by itself, and where a lean or a finger takes it.
      const sweep: [number, number] = [Math.sin(t * (L ? 0.9 : 1.6) - 1.5) * 0.62, 0.1 + 0.16 * Math.cos(t * 1.4)];
      const f = input.pointers[0];
      hand += ((f ? 1 : 0) - hand) * (1 - Math.exp(-dt * (f ? 14 : 1.6)));
      const want: [number, number] = f ? [(f.x - 0.5) * 2 * half[0], (0.5 - f.y) * 2 * half[1]] : [sweep[0] + input.tilt.x * 0.55, sweep[1] - input.tilt.y * 0.5];
      const k = 1 - Math.exp(-dt * (f ? 18 : 5));
      lamp = [lamp[0] + (want[0] - lamp[0]) * k, lamp[1] + (want[1] - lamp[1]) * k];
      for (const [x, y] of m.taps) { flash = 1; lamp = [x, y]; sparks.burst(x, y, 26, 0.9); if (after === null) sound.boom(0.35); else sound.boom(0.5); c.haptic(12); }
      flash *= Math.exp(-dt * 6);

      if (L) {
        if (passed(m, SLAM + 0.15)) { sound.boom(); c.shake(0.7); c.haptic(40); c.flash(0.35); sparks.burst(0, 0, 90, 1.5); }
        if (passed(m, FACT)) { c.title(fact, "fact"); }
        if (passed(m, 5.2)) sound.rise(1.8);
        const s = t - SLAM, away = smooth((t - FACT + 0.25) / 0.45);
        // Glimpsed in the searchlight before it arrives.
        a.on = after === null ? (s < 0 ? 0.5 * smooth(t / 0.8) : 1) * (1 - 0.86 * away) : 1;
        a.at = after === null ? [0, 0, s < 0 ? 0.94 : slam(s)] : [0, 0.12 + name.half[1] * 0.78, 0.78];
      } else {
        const s = t - 0.55; a.on = s < 0 ? 0.45 * smooth(t / 0.4) : 1; a.at = [0, 0.1, s < 0 ? 0.94 : slam(s)];
        if (passed(m, 0.7)) { sound.boom(0.8); c.shake(0.4); c.haptic(30); }
        b.on = after === null ? 0 : 1; b.at = [0, 0.1 - name.half[1] - 0.06, 0.62 * (after === null ? 1 : slam(after + 0.05))];
        b.burn = 1;
        if (passed(m, 1.4)) sound.rise(1.2);
      }
      if (m.finale) {
        c.title("", "fact"); flash = 1;
        sound.brass(L); sound.boom(L ? 1.4 : 0.6); c.shake(L ? 1 : 0.3); c.haptic(L ? [60, 40, 120] : 30); if (L) c.flash(0.7);
        sparks.burst(0, L ? -0.12 : 0, L ? 320 : 120, L ? 2.6 : 1.6, { life: 1.5, up: 0.6 });
      }
      if (after !== null && L) { b.on = 1; b.at = [0, -0.17, slam(after + 0.05)]; a.burn = 0; }
      const power = (L ? 0.9 : 1.15) * smooth(t / 0.5) + flash * 1.6 + (after !== null ? 1 * Math.exp(-after * 0.8) + 0.6 : 0);
      if (gl.canvas instanceof HTMLCanvasElement) gl.canvas.dataset["at"] = lamp[0].toFixed(2);
      gl.disable(gl.DEPTH_TEST);
      marquee.draw({ half, words: [a, b], lamp, power, ring: after ?? 0, bloom: after !== null ? 0.6 * Math.exp(-after * 4) : 0, t, light: c.light() });
      sparks.draw(dt, half, [input.tilt.x * 0.8, -1.1]);
    },
    dispose() { marquee.dispose(); sparks.dispose(); },
  };
}
