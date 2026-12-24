/**
 * @purpose The Reaction's coins as bodies (docs/plans/PLAN_PURCHASE_CELEBRATION.md): one for each Hy bought, poured, piled, slid by a lean and flung by a finger, light enough on the processor for 990 on a phone.
 * @subsystem membership
 */
export interface Coin { x: number; y: number; vx: number; vy: number; turn: number; spin: number; tip: number; tipV: number; axis: number; out: boolean }
export interface Pile {
  readonly coins: Coin[];
  readonly r: number;
  /** How many have been poured. */
  readonly poured: number;
  pour(upTo: number, half: [number, number]): void;
  /** `pull` draws them to the middle, 0 to 1. Returns the hardest landing of the step. */
  step(dt: number, half: [number, number], gravity: [number, number], hand: Array<{ x: number; y: number; vx: number; vy: number }>, pull: number): number;
  blast(speed: number): void;
}

/** As large as fills nearly half of the screen, and never larger than a good coin. */
export const coinSize = (n: number, half: [number, number]): number => Math.min(0.115, Math.sqrt((0.46 * 4 * half[0] * half[1]) / (n * Math.PI)));

export function createPile(n: number, half0: [number, number]): Pile {
  const r = coinSize(n, half0), coins: Coin[] = [];
  const px = new Float64Array(n), py = new Float64Array(n);
  let poured = 0, loose = false;
  return {
    coins, r, get poured() { return poured; },
    pour(upTo, [hx, hy]) {
      for (; poured < Math.min(n, upTo); poured++) {
        const across = Math.max(0.01, hx - r);
        coins.push({ x: (Math.random() * 2 - 1) * across * 0.8, y: hy + r * (1.5 + Math.random() * 6), vx: (Math.random() - 0.5) * 0.6, vy: -1.5 - Math.random(), turn: Math.random() * 6.28, spin: (Math.random() - 0.5) * 8, tip: Math.random() * 6.28, tipV: 6 + Math.random() * 9, axis: Math.random() * 6.28, out: false });
      }
    },
    step(dt, [hx, hy], g, hand, pull) {
      let hardest = 0;
      // Positions are settled first and speeds read back from them, which is what lets a deep pile stand up.
      const steps = n > 200 ? 5 : 4, h = dt / steps, cell = r * 2, near = r * 1.86 * (1 - 0.8 * pull), cols = Math.ceil((hx * 2) / cell) + 3, rows = Math.ceil((hy * 2 + 9 * r) / cell) + 3, count = coins.length;
      const first = new Int32Array(cols * rows), next = new Int32Array(count), where = new Int32Array(count);
      if (h <= 0) return 0;
      for (let s = 0; s < steps; s++) {
        for (let i = 0; i < count; i++) {
          const c = coins[i]!;
          c.vx += g[0] * h * (1 - pull); c.vy += g[1] * h * (1 - pull);
          if (pull > 0) {
            // Drawn in on a tightening spiral.
            const d = Math.hypot(c.x, c.y) + 0.03, damp = Math.exp(-h * 7 * pull), k = pull * 30 * h;
            c.vx = (c.vx + (-c.x / d - (c.y / d) * 0.34) * k) * damp; c.vy = (c.vy + (-c.y / d + (c.x / d) * 0.34) * k) * damp;
          }
          for (const f of hand) {
            const dx = c.x - f.x, dy = c.y - f.y, d = Math.hypot(dx, dy), reach = 0.13 + r;
            if (d < reach) { const k = (1 - d / reach) * Math.min(1, h * 40); c.vx += (f.vx - c.vx + (dx / (d + 0.001)) * 1.6) * k; c.vy += (f.vy - c.vy + (dy / (d + 0.001)) * 1.6) * k; c.tipV += k * 4; }
          }
          const v = Math.hypot(c.vx, c.vy); if (v > 7) { c.vx *= 7 / v; c.vy *= 7 / v; }
          px[i] = c.x; py[i] = c.y;
          c.x += c.vx * h; c.y += c.vy * h; c.turn += c.spin * h; c.tip += c.tipV * h;
          // It comes to rest face up: the tumble dies, and what tip is left settles flat.
          c.tipV *= Math.exp(-h * 1.5); if (v < 1.4 && !loose) { c.tipV *= Math.exp(-h * 9); c.tip -= Math.sin(c.tip) * Math.min(1, h * 10); }
          c.spin *= Math.exp(-h * 1.2);
        }
        if (loose) continue;
        first.fill(-1);
        for (let i = 0; i < count; i++) {
          const c = coins[i]!, k = Math.max(0, Math.min(rows - 1, Math.floor((c.y + hy) / cell) + 1)) * cols + Math.max(0, Math.min(cols - 1, Math.floor((c.x + hx) / cell) + 1));
          where[i] = k; next[i] = first[k]!; first[k] = i;
        }
        for (let i = 0; i < count; i++) for (const o of [0, 1, cols - 1, cols, cols + 1]) {
          for (let j = first[where[i]! + o] ?? -1; j >= 0; j = next[j]!) {
            if (o === 0 && j <= i) continue;
            const c = coins[i]!, e = coins[j]!, dx = e.x - c.x, dy = e.y - c.y, d = Math.hypot(dx, dy);
            if (d >= near || d === 0) continue;
            const push = ((near - d) * 0.5) / d;
            c.x -= dx * push; c.y -= dy * push; e.x += dx * push; e.y += dy * push;
            hardest = Math.max(hardest, -((e.vx - c.vx) * dx + (e.vy - c.vy) * dy) / d);
          }
        }
        const wx = Math.max(0, hx - r * 0.9), floor = -hy + r * 0.9;
        for (let i = 0; i < count; i++) {
          const c = coins[i]!;
          if (c.y < floor) { hardest = Math.max(hardest, -c.vy); c.y = floor; c.x += (px[i]! - c.x) * 0.2; }
          c.x = Math.max(-wx, Math.min(wx, c.x));
          // Leaned over, they slide up to the top edge, never past it once they are in.
          if (c.y < hy - r) c.out = true;
          if (c.out && c.y > hy - r) c.y = hy - r;
          const keep = Math.exp(-h * 1.1);
          c.vx = ((c.x - px[i]!) / h) * keep; c.vy = ((c.y - py[i]!) / h) * keep;
          c.spin += Math.max(-3, Math.min(3, c.vx)) * h * 5;
        }
      }
      return hardest;
    },
    blast(speed) {
      loose = true;
      for (const c of coins) { const a = Math.atan2(c.y, c.x) + (Math.random() - 0.5); c.vx = Math.cos(a) * speed * (0.6 + Math.random()); c.vy = Math.sin(a) * speed * (0.6 + Math.random()) + 1; c.tipV = 15 + Math.random() * 20; }
    },
  };
}
