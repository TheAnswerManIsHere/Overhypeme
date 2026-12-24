/**
 * @purpose Poster lettering for the celebrations (docs/plans/PLAN_PURCHASE_CELEBRATION.md): breaks a name into lines that each fill the width, and turns it into a distance field the shaders can light, bevel, heat and stream light through at any size.
 * @subsystem membership
 */
import type { GL } from "./gl";

export const FACE = "Oswald";

/** At most three lines, words kept whole (a long double-barrelled one may part at its hyphen), neighbours joined so the longest line is as short as it can be. */
export function breakName(name: string): string[] {
  const words = name.toUpperCase().trim().split(/\s+/).filter(Boolean).flatMap((w) => (w.length > 14 ? w.split(/(?<=-)(?=.)/) : [w]));
  const joined = (l: string[]) => l.join(" ").replace(/- /g, "-");
  let best = [joined(words)], score = Infinity;
  const len = (l: string[]) => joined(l).length;
  const consider = (lines: string[][]) => {
    if (lines.some((l) => !l.length)) return;
    // Long lines are small lines; an extra line costs a little.
    const s = Math.max(...lines.map(len)) + lines.length * 1.5;
    if (s < score) { score = s; best = lines.map(joined); }
  };
  consider([words]);
  for (let i = 1; i < words.length; i++) {
    consider([words.slice(0, i), words.slice(i)]);
    for (let j = i + 1; j < words.length; j++) consider([words.slice(0, i), words.slice(i, j), words.slice(j)]);
  }
  return best;
}

export interface Lettering { texture: WebGLTexture; /** Half its width and height, in story units. */ half: [number, number] }

const INF = 1e20;
/** Exact squared distance along one line (Felzenszwalb and Huttenlocher). */
function edt1(f: Float64Array, n: number, d: Float64Array, v: Int32Array, z: Float64Array): void {
  let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF;
  for (let q = 1; q < n; q++) {
    let s: number;
    do { const r = v[k]!; s = (f[q]! + q * q - f[r]! - r * r) / (2 * (q - r)); } while (s <= z[k]! && --k > -1);
    k++; v[k] = q; z[k] = s; z[k + 1] = INF;
  }
  k = 0;
  for (let q = 0; q < n; q++) { while (z[k + 1]! < q) k++; const r = v[k]!; d[q] = (q - r) * (q - r) + f[r]!; }
}
function edt(grid: Float64Array, w: number, h: number): void {
  const n = Math.max(w, h), f = new Float64Array(n), d = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1);
  for (let x = 0; x < w; x++) { for (let y = 0; y < h; y++) f[y] = grid[y * w + x]!; edt1(f, h, d, v, z); for (let y = 0; y < h; y++) grid[y * w + x] = d[y]!; }
  for (let y = 0; y < h; y++) { f.set(grid.subarray(y * w, y * w + w)); edt1(f, w, d, v, z); grid.set(d.subarray(0, w), y * w); }
}

/** The lines, each `width` wide or `tallest` tall, whichever is smaller, as a distance field in story units (positive inside). */
export function letter(gl: GL, lines: string[], width: number, tallest: number, px: number): Lettering {
  const pad = 0.05, scale = px / (width + pad * 2), c = document.createElement("canvas"), g = c.getContext("2d", { willReadFrequently: true })!;
  const font = (s: number) => `700 ${s}px ${FACE}, "Arial Narrow", sans-serif`;
  g.font = font(100);
  const CAP = 0.81, GAP = 0.035;
  const sizes = lines.map((l) => Math.min((width / g.measureText(l).width) * 100, tallest / CAP));
  const height = sizes.reduce((s, x) => s + x * CAP, 0) + GAP * (lines.length - 1);
  c.width = Math.ceil((width + pad * 2) * scale); c.height = Math.ceil((height + pad * 2) * scale);
  g.fillStyle = "#fff"; g.textAlign = "center"; g.textBaseline = "alphabetic";
  let y = pad;
  lines.forEach((l, i) => { y += sizes[i]! * CAP; g.font = font(sizes[i]! * scale); g.fillText(l, c.width / 2, y * scale); y += GAP; });
  const { width: w, height: h } = c, a = g.getImageData(0, 0, w, h).data, out = new Float64Array(w * h), inn = new Float64Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const v = a[i * 4 + 3]! / 255;
    out[i] = v >= 1 ? 0 : v <= 0 ? INF : Math.max(0, 0.5 - v) ** 2;
    inn[i] = v <= 0 ? 0 : v >= 1 ? INF : Math.max(0, v - 0.5) ** 2;
  }
  edt(out, w, h); edt(inn, w, h);
  const field = new Float32Array(w * h);
  // Canvas rows run down; the texture's run up.
  for (let r = 0; r < h; r++) for (let x = 0; x < w; x++) { const i = r * w + x; field[(h - 1 - r) * w + x] = (Math.sqrt(inn[i]!) - Math.sqrt(out[i]!)) / scale; }
  const texture = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, w, h, 0, gl.RED, gl.FLOAT, field);
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]] as const) gl.texParameteri(gl.TEXTURE_2D, k, v);
  return { texture, half: [w / scale / 2, h / scale / 2] };
}

/** Reads a lettering in a shader: `at` is its middle and scale. Outside it the distance goes on falling. */
export const FIELD = `
float field(sampler2D s, vec2 half_, vec3 at, vec2 p){ vec2 q=(p-at.xy)/at.z; vec2 e=max(abs(q)-half_+.002,0.);
  return (texture(s, clamp(q/half_*.5+.5,.001,.999)).r - length(e))*at.z; }`;
