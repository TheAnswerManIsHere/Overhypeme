/**
 * @purpose A GPU stable-fluids solver and a bloom pass for the lab's Claude samples (prototype phase, #2046): semi-Lagrangian advection, vorticity confinement, Jacobi pressure projection, Gaussian splats, and custom force passes a story can add. After Pavel Dobryakov's WebGL fluid simulation (MIT), the demo David rated 5. PROTOTYPE.
 * @subsystem visual-pipeline
 */
import { GL, type Pair, type Prog, type Target } from "./gl";

const HEAD = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
out vec4 o;
`;

const ADVECT = HEAD + `
uniform sampler2D uVelocity, uSource;
uniform vec2 uTexel;
uniform float uDt, uDissipation, uFlow, uMaxFlow;
void main(){
  // What the eye sees moving: the velocity slowed, and never faster than the cap however hard it is pushed.
  vec2 v = texture(uVelocity, vUv).xy * uFlow;
  v /= sqrt(1.0 + dot(v, v) / (uMaxFlow * uMaxFlow));
  vec2 c = vUv - uDt * v * uTexel;
  o = texture(uSource, c) / (1.0 + uDissipation * uDt);
}`;

const CURL = HEAD + `
uniform sampler2D uVelocity; uniform vec2 uTexel;
void main(){
  float L = texture(uVelocity, vUv - vec2(uTexel.x,0)).y, R = texture(uVelocity, vUv + vec2(uTexel.x,0)).y;
  float T = texture(uVelocity, vUv + vec2(0,uTexel.y)).x, B = texture(uVelocity, vUv - vec2(0,uTexel.y)).x;
  o = vec4(0.5 * (R - L - T + B), 0, 0, 1);
}`;

const VORTICITY = HEAD + `
uniform sampler2D uVelocity, uCurl; uniform vec2 uTexel; uniform float uCurlStrength, uDt;
void main(){
  float L = texture(uCurl, vUv - vec2(uTexel.x,0)).x, R = texture(uCurl, vUv + vec2(uTexel.x,0)).x;
  float T = texture(uCurl, vUv + vec2(0,uTexel.y)).x, B = texture(uCurl, vUv - vec2(0,uTexel.y)).x;
  float C = texture(uCurl, vUv).x;
  vec2 f = 0.5 * vec2(abs(T) - abs(B), abs(R) - abs(L));
  f /= length(f) + 1e-4;
  f *= uCurlStrength * C; f.y *= -1.0;
  vec2 v = texture(uVelocity, vUv).xy + f * uDt;
  o = vec4(clamp(v, -1000.0, 1000.0), 0, 1);
}`;

const DIVERGENCE = HEAD + `
uniform sampler2D uVelocity; uniform vec2 uTexel;
void main(){
  vec2 C = texture(uVelocity, vUv).xy;
  float L = texture(uVelocity, vUv - vec2(uTexel.x,0)).x, R = texture(uVelocity, vUv + vec2(uTexel.x,0)).x;
  float T = texture(uVelocity, vUv + vec2(0,uTexel.y)).y, B = texture(uVelocity, vUv - vec2(0,uTexel.y)).y;
  if (vUv.x - uTexel.x < 0.0) L = -C.x; if (vUv.x + uTexel.x > 1.0) R = -C.x;
  if (vUv.y + uTexel.y > 1.0) T = -C.y; if (vUv.y - uTexel.y < 0.0) B = -C.y;
  o = vec4(0.5 * (R - L + T - B), 0, 0, 1);
}`;

const SCALE = HEAD + `
uniform sampler2D uTex; uniform float uValue;
void main(){ o = uValue * texture(uTex, vUv); }`;

const PRESSURE = HEAD + `
uniform sampler2D uPressure, uDivergence; uniform vec2 uTexel;
void main(){
  float L = texture(uPressure, vUv - vec2(uTexel.x,0)).x, R = texture(uPressure, vUv + vec2(uTexel.x,0)).x;
  float T = texture(uPressure, vUv + vec2(0,uTexel.y)).x, B = texture(uPressure, vUv - vec2(0,uTexel.y)).x;
  o = vec4((L + R + B + T - texture(uDivergence, vUv).x) * 0.25, 0, 0, 1);
}`;

const GRADIENT = HEAD + `
uniform sampler2D uPressure, uVelocity; uniform vec2 uTexel;
void main(){
  float L = texture(uPressure, vUv - vec2(uTexel.x,0)).x, R = texture(uPressure, vUv + vec2(uTexel.x,0)).x;
  float T = texture(uPressure, vUv + vec2(0,uTexel.y)).x, B = texture(uPressure, vUv - vec2(0,uTexel.y)).x;
  o = vec4(texture(uVelocity, vUv).xy - vec2(R - L, T - B), 0, 1);
}`;

const SPLAT = HEAD + `
uniform sampler2D uTarget; uniform float uAspect, uRadius; uniform vec3 uColor; uniform vec2 uPoint;
void main(){
  vec2 p = vUv - uPoint; p.x *= uAspect;
  o = vec4(texture(uTarget, vUv).xyz + exp(-dot(p,p) / uRadius) * uColor, 1);
}`;

// ── bloom ──
const BLOOM_PRE = HEAD + `
uniform sampler2D uTex; uniform vec3 uCurve; uniform float uThreshold;
void main(){
  vec3 c = texture(uTex, vUv).rgb;
  float br = max(c.r, max(c.g, c.b));
  float rq = clamp(br - uCurve.x, 0.0, uCurve.y); rq = uCurve.z * rq * rq;
  c *= max(rq, br - uThreshold) / max(br, 1e-4);
  o = vec4(c, 1);
}`;
const BLUR = HEAD + `
uniform sampler2D uTex; uniform vec2 uTexel;
void main(){
  vec4 s = texture(uTex, vUv + uTexel * vec2(-1,-1)) + texture(uTex, vUv + uTexel * vec2(1,-1))
         + texture(uTex, vUv + uTexel * vec2(-1, 1)) + texture(uTex, vUv + uTexel * vec2(1, 1));
  o = s * 0.25;
}`;

export interface FluidOptions {
  simRes: number;
  dyeRes: number;
  curl: number;
  velocityDissipation: number;
  dyeDissipation: number;
  pressure: number;
  pressureIterations: number;
  /** How much of its velocity the ink travels: below 1 is slow motion, with the same swirls. */
  flow: number;
  /** The fastest the ink is ever seen to move, in screen widths a second. */
  maxFlow: number;
}

function sizeFor(res: number, aspect: number): [number, number] {
  // `res` is the short side.
  return aspect < 1 ? [res, Math.round(res / aspect)] : [Math.round(res * aspect), res];
}

export class Fluid {
  readonly g: GL;
  velocity!: Pair;
  dye!: Pair;
  private curlT!: Target;
  private div!: Target;
  pressure!: Pair;
  opts: FluidOptions;
  aspect = 9 / 16;
  private p: Record<"advect" | "curl" | "vort" | "div" | "scale" | "press" | "grad" | "splat", Prog>;

  constructor(g: GL, opts: FluidOptions) {
    this.g = g;
    this.opts = { ...opts };
    this.p = {
      advect: g.program(ADVECT), curl: g.program(CURL), vort: g.program(VORTICITY), div: g.program(DIVERGENCE),
      scale: g.program(SCALE), press: g.program(PRESSURE), grad: g.program(GRADIENT), splat: g.program(SPLAT),
    };
  }

  /** (Re)allocate for a canvas aspect and the current resolutions. Clears the fluid. */
  allocate(aspect: number): void {
    const g = this.g;
    if (this.velocity) g.freeTargets([this.velocity, this.dye, this.curlT, this.div, this.pressure]);
    this.aspect = aspect;
    const [sw, sh] = sizeFor(this.opts.simRes, aspect);
    const [dw, dh] = sizeFor(this.opts.dyeRes, aspect);
    this.velocity = g.pair(sw, sh, true, "rg16f");
    this.dye = g.pair(dw, dh, true, "rgba16f");
    this.curlT = g.target(sw, sh, false, "r16f");
    this.div = g.target(sw, sh, false, "r16f");
    this.pressure = g.pair(sw, sh, false, "r16f");
  }

  /** Add a Gaussian of velocity (in sim texels/s) and of colour at (x, y) in 0–1, y up. */
  splat(x: number, y: number, dx: number, dy: number, color: [number, number, number], radius = 0.0025): void {
    const { g } = this, gl = g.gl, sp = this.p.splat;
    const r = radius * (this.aspect > 1 ? this.aspect : 1);
    g.use(sp, { uTarget: this.velocity.read.tex });
    gl.uniform1f(sp.u.uAspect!, this.aspect); gl.uniform1f(sp.u.uRadius!, r);
    gl.uniform2f(sp.u.uPoint!, x, y); gl.uniform3f(sp.u.uColor!, dx, dy, 0);
    g.draw(this.velocity.write); this.velocity.swap();
    g.use(sp, { uTarget: this.dye.read.tex });
    gl.uniform3f(sp.u.uColor!, color[0], color[1], color[2]);
    g.draw(this.dye.write); this.dye.swap();
  }

  /** Run a custom pass over a pair: the program reads `uSelf` (the pair) and whatever else `bind` sets. */
  pass(prog: Prog, pair: Pair, textures: Record<string, WebGLTexture>, bind: (u: Prog["u"], gl: WebGL2RenderingContext) => void): void {
    this.g.use(prog, { uSelf: pair.read.tex, ...textures });
    bind(prog.u, this.g.gl);
    this.g.draw(pair.write);
    pair.swap();
  }

  step(dt: number): void {
    const { g, p, opts } = this, gl = g.gl;
    const vt = this.velocity.texel;
    gl.disable(gl.BLEND);
    g.use(p.curl, { uVelocity: this.velocity.read.tex }); gl.uniform2f(p.curl.u.uTexel!, vt[0], vt[1]); g.draw(this.curlT);
    g.use(p.vort, { uVelocity: this.velocity.read.tex, uCurl: this.curlT.tex });
    gl.uniform2f(p.vort.u.uTexel!, vt[0], vt[1]); gl.uniform1f(p.vort.u.uCurlStrength!, opts.curl); gl.uniform1f(p.vort.u.uDt!, dt);
    g.draw(this.velocity.write); this.velocity.swap();
    g.use(p.div, { uVelocity: this.velocity.read.tex }); gl.uniform2f(p.div.u.uTexel!, vt[0], vt[1]); g.draw(this.div);
    g.use(p.scale, { uTex: this.pressure.read.tex }); gl.uniform1f(p.scale.u.uValue!, opts.pressure); g.draw(this.pressure.write); this.pressure.swap();
    g.use(p.press, { uDivergence: this.div.tex });
    gl.uniform2f(p.press.u.uTexel!, vt[0], vt[1]);
    for (let i = 0; i < opts.pressureIterations; i++) {
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.pressure.read.tex); gl.uniform1i(p.press.u.uPressure!, 1);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.div.tex); gl.uniform1i(p.press.u.uDivergence!, 0);
      g.draw(this.pressure.write); this.pressure.swap();
    }
    g.use(p.grad, { uPressure: this.pressure.read.tex, uVelocity: this.velocity.read.tex }); gl.uniform2f(p.grad.u.uTexel!, vt[0], vt[1]);
    g.draw(this.velocity.write); this.velocity.swap();
    g.use(p.advect, { uVelocity: this.velocity.read.tex, uSource: this.velocity.read.tex });
    gl.uniform1f(p.advect.u.uFlow!, opts.flow); gl.uniform1f(p.advect.u.uMaxFlow!, opts.maxFlow * opts.simRes);
    gl.uniform2f(p.advect.u.uTexel!, vt[0], vt[1]); gl.uniform1f(p.advect.u.uDt!, dt); gl.uniform1f(p.advect.u.uDissipation!, opts.velocityDissipation);
    g.draw(this.velocity.write); this.velocity.swap();
    g.use(p.advect, { uVelocity: this.velocity.read.tex, uSource: this.dye.read.tex });
    gl.uniform2f(p.advect.u.uTexel!, vt[0], vt[1]); gl.uniform1f(p.advect.u.uDt!, dt); gl.uniform1f(p.advect.u.uDissipation!, opts.dyeDissipation);
    g.draw(this.dye.write); this.dye.swap();
  }
}

/** A cheap bloom: threshold, a chain of box-filter downsamples, then additive upsamples. */
export class Bloom {
  private g: GL;
  private levels: Target[] = [];
  private pre: Prog; private blur: Prog;
  out: Target | null = null;

  constructor(g: GL) {
    this.g = g;
    this.pre = g.program(BLOOM_PRE); this.blur = g.program(BLUR);
  }

  allocate(w: number, h: number, iterations: number): void {
    const g = this.g;
    if (this.levels.length) g.freeTargets(this.levels);
    this.levels = [];
    let lw = w >> 1, lh = h >> 1;
    for (let i = 0; i < iterations && lw > 2 && lh > 2; i++) { this.levels.push(g.target(lw, lh, true, "rgba16f")); lw >>= 1; lh >>= 1; }
    this.out = this.levels[0] ?? null;
  }

  apply(src: WebGLTexture, threshold = 0.6, knee = 0.7): void {
    const { g } = this, gl = g.gl;
    if (!this.levels.length) return;
    gl.disable(gl.BLEND);
    g.use(this.pre, { uTex: src });
    const k = threshold * knee + 1e-4;
    gl.uniform3f(this.pre.u.uCurve!, threshold - k, k * 2, 0.25 / k); gl.uniform1f(this.pre.u.uThreshold!, threshold);
    g.draw(this.levels[0]!);
    let last = this.levels[0]!;
    for (let i = 1; i < this.levels.length; i++) {
      g.use(this.blur, { uTex: last.tex }); gl.uniform2f(this.blur.u.uTexel!, last.texel[0], last.texel[1]);
      g.draw(this.levels[i]!); last = this.levels[i]!;
    }
    gl.blendFunc(gl.ONE, gl.ONE); gl.enable(gl.BLEND);
    for (let i = this.levels.length - 2; i >= 0; i--) {
      g.use(this.blur, { uTex: last.tex }); gl.uniform2f(this.blur.u.uTexel!, last.texel[0], last.texel[1]);
      g.draw(this.levels[i]!); last = this.levels[i]!;
    }
    gl.disable(gl.BLEND);
    // The result stays in levels[0] (`out`); each sample's composite scales it.
  }
}

/** Overhype's fire palette, 0–1 RGB, from deep ember to white-hot. */
export function firePalette(t: number): [number, number, number] {
  const s = Math.max(0, Math.min(1, t));
  const stops: Array<[number, [number, number, number]]> = [
    [0, [0.5, 0.06, 0.0]], [0.35, [1.0, 0.33, 0.0]], [0.65, [1.0, 0.62, 0.12]], [0.85, [1.0, 0.85, 0.45]], [1, [1.0, 0.97, 0.9]],
  ];
  for (let i = 1; i < stops.length; i++) {
    const [b, cb] = stops[i]!, [a, ca] = stops[i - 1]!;
    if (s <= b) { const k = (s - a) / (b - a); return [ca[0] + (cb[0] - ca[0]) * k, ca[1] + (cb[1] - ca[1]) * k, ca[2] + (cb[2] - ca[2]) * k]; }
  }
  return stops[stops.length - 1]![1];
}
