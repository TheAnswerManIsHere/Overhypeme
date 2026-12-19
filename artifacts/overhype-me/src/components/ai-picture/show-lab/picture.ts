/**
 * @purpose The lab's stand-in finished picture (prototype phase, #2046): a heroic figure drawn in code, no image file, with its dominant palette, so every sample reveals into the same picture. PROTOTYPE.
 * @subsystem visual-pipeline
 */
import type { LabPicture } from "./types";

/** A painterly hero: a caped figure on a sunset cliff under a teal sky. Portrait 9:16 at 540×960. */
export function drawStandIn(width = 540, height = 960): LabPicture {
  const c = document.createElement("canvas");
  c.width = width; c.height = height;
  const g = c.getContext("2d")!;
  const W = width, H = height;
  const sky = g.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, "#0e3b4f"); sky.addColorStop(0.45, "#2c7a8c"); sky.addColorStop(0.7, "#f2a04a"); sky.addColorStop(1, "#7a2f1a");
  g.fillStyle = sky; g.fillRect(0, 0, W, H);
  // Sun.
  const sun = g.createRadialGradient(W * 0.62, H * 0.62, 0, W * 0.62, H * 0.62, W * 0.55);
  sun.addColorStop(0, "rgba(255,240,200,1)"); sun.addColorStop(0.15, "rgba(255,190,90,0.9)"); sun.addColorStop(1, "rgba(255,120,40,0)");
  g.fillStyle = sun; g.fillRect(0, 0, W, H);
  // Rays.
  g.save(); g.translate(W * 0.62, H * 0.62); g.globalCompositeOperation = "lighter";
  for (let i = 0; i < 18; i++) {
    g.rotate((Math.PI * 2) / 18);
    g.fillStyle = "rgba(255,200,120,0.06)";
    g.beginPath(); g.moveTo(0, 0); g.lineTo(W, -W * 0.06); g.lineTo(W, W * 0.06); g.fill();
  }
  g.restore();
  // Cliff.
  g.fillStyle = "#1d0f0b";
  g.beginPath(); g.moveTo(0, H * 0.78); g.quadraticCurveTo(W * 0.3, H * 0.72, W * 0.55, H * 0.76); g.lineTo(W * 0.7, H * 0.8); g.lineTo(W, H * 0.86); g.lineTo(W, H); g.lineTo(0, H); g.fill();
  // Figure: legs, torso, cape, raised fist.
  g.fillStyle = "#120806";
  const cx = W * 0.42, base = H * 0.745;
  g.beginPath(); // cape billowing right
  g.moveTo(cx - W * 0.05, base - H * 0.25); g.bezierCurveTo(cx + W * 0.2, base - H * 0.28, cx + W * 0.3, base - H * 0.12, cx + W * 0.34, base - H * 0.05);
  g.bezierCurveTo(cx + W * 0.18, base - H * 0.07, cx + W * 0.08, base - H * 0.04, cx + W * 0.02, base - H * 0.02); g.closePath(); g.fill();
  g.fillRect(cx - W * 0.055, base - H * 0.255, W * 0.11, H * 0.14); // torso
  g.beginPath(); g.moveTo(cx - W * 0.05, base - H * 0.12); g.lineTo(cx - W * 0.075, base); g.lineTo(cx - W * 0.035, base); g.lineTo(cx, base - H * 0.1); g.lineTo(cx + W * 0.035, base); g.lineTo(cx + W * 0.075, base); g.lineTo(cx + W * 0.05, base - H * 0.12); g.fill(); // legs
  g.beginPath(); g.arc(cx, base - H * 0.285, W * 0.045, 0, Math.PI * 2); g.fill(); // head
  g.lineWidth = W * 0.032; g.lineCap = "round"; g.strokeStyle = "#120806";
  g.beginPath(); g.moveTo(cx - W * 0.045, base - H * 0.24); g.lineTo(cx - W * 0.12, base - H * 0.33); g.lineTo(cx - W * 0.1, base - H * 0.4); g.stroke(); // raised arm
  g.beginPath(); g.moveTo(cx + W * 0.045, base - H * 0.24); g.lineTo(cx + W * 0.1, base - H * 0.17); g.stroke();
  // Rim light.
  g.globalCompositeOperation = "lighter"; g.strokeStyle = "rgba(255,170,80,0.55)"; g.lineWidth = 2;
  g.beginPath(); g.arc(cx, base - H * 0.285, W * 0.045, -0.9, 0.9); g.stroke();
  g.globalCompositeOperation = "source-over";
  // Vignette.
  const v = g.createRadialGradient(W / 2, H / 2, W * 0.3, W / 2, H / 2, H * 0.7);
  v.addColorStop(0, "rgba(0,0,0,0)"); v.addColorStop(1, "rgba(0,0,0,0.55)");
  g.fillStyle = v; g.fillRect(0, 0, W, H);
  return { image: c, palette: dominant(c), figure: "human" };
}

/** Five dominant colours by coarse binning, most frequent first. */
function dominant(c: HTMLCanvasElement): Array<[number, number, number]> {
  const s = document.createElement("canvas");
  s.width = 48; s.height = 85;
  const g = s.getContext("2d")!;
  g.drawImage(c, 0, 0, s.width, s.height);
  const d = g.getImageData(0, 0, s.width, s.height).data;
  const bins = new Map<number, { n: number; r: number; g: number; b: number }>();
  for (let i = 0; i < d.length; i += 4) {
    const key = ((d[i]! >> 5) << 6) | ((d[i + 1]! >> 5) << 3) | (d[i + 2]! >> 5);
    const b = bins.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    b.n++; b.r += d[i]!; b.g += d[i + 1]!; b.b += d[i + 2]!;
    bins.set(key, b);
  }
  return [...bins.values()].sort((a, b) => b.n - a.n).slice(0, 5).map((b) => [b.r / b.n / 255, b.g / b.n / 255, b.b / b.n / 255]);
}
