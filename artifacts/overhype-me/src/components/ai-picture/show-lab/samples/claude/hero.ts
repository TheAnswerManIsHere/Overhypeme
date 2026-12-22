/**
 * @purpose Claude's "hero forms" sample for the drawing show lab (prototype phase, #2046): luminous ink fluid that you can swirl and pour with touch and with big tilts on both axes, drawn ever more strongly into the hero's silhouette, which fills with light from the feet up as progress rises so how far along it is reads at a glance; past the typical wait it keeps building (wider wisps, outline flares, an aurora). A generative score climbs a chord progression and resolves as the picture surfaces through the ink. PROTOTYPE.
 * @subsystem visual-pipeline
 */
import type { FrameState, LabContext, QualityLevel, Sample, SampleEntry } from "../../types";
import { GL, type Prog } from "./gl";
import { Bloom, Fluid, firePalette } from "./fluid";
import { Synth, hz } from "./synth";
import { LEVELS, coverScale, createLoopDetector, figureMask, outlinePoints, pointerForce, smooth } from "./shared";

const FORCE = `#version 300 es
precision highp float;
in vec2 vUv; out vec4 o;
uniform sampler2D uSelf, uMask;
uniform vec2 uCover, uTilt, uMaskTexel;
uniform float uPull, uHold, uDt, uSwirl;
void main(){
  vec2 v = texture(uSelf, vUv).xy;
  vec2 pu = (vUv - 0.5) * uCover + 0.5;
  float m = texture(uMask, pu).r;
  vec2 e = uMaskTexel * 2.0;
  vec2 grad = vec2(texture(uMask, pu + vec2(e.x,0)).r - texture(uMask, pu - vec2(e.x,0)).r,
                   texture(uMask, pu + vec2(0,e.y)).r - texture(uMask, pu - vec2(0,e.y)).r);
  // Pull toward the silhouette, and a swirl along its outline (perpendicular to the gradient).
  v += (grad * uPull + vec2(-grad.y, grad.x) * uSwirl) * uDt;
  // Inside the figure the ink slows and gathers.
  v *= 1.0 - clamp(uHold * uDt * smoothstep(0.45, 0.95, m), 0.0, 0.9);
  v += uTilt * uDt;
  o = vec4(v, 0, 1);
}`;

const DISPLAY = `#version 300 es
precision highp float;
in vec2 vUv; out vec4 o;
uniform sampler2D uDye, uBloom, uMask, uPicture;
uniform vec2 uCover;
uniform float uProgress, uReveal, uTime, uBloomGain, uAccent;
uniform vec3 uTint;
uniform vec2 uFig;
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1,0)), f.x), mix(hash(i + vec2(0,1)), hash(i + vec2(1,1)), f.x), f.y); }
void main(){
  vec2 pu = (vUv - 0.5) * uCover + 0.5;
  vec3 dye = texture(uDye, vUv).rgb;
  float m = texture(uMask, pu).r;
  float rim = clamp(m * (1.0 - m) * 4.0, 0.0, 1.0);
  float glow = pow(uProgress, 1.6);
  // Heat: the ink's brightness through Overhype's fire ramp, ember to white-hot, keeping a little of its own hue.
  float h = max(dye.r, max(dye.g, dye.b)) * 2.2 + rim * glow * (0.9 + 0.3 * sin(uTime * 2.3 + vUv.y * 9.0)) + m * glow * 0.25;
  h += dot(texture(uBloom, vUv).rgb, vec3(0.6)) * uBloomGain;
  // Progress at a glance: the silhouette fills with light from the feet up, a bright front marking how far.
  float fillY = mix(uFig.x, uFig.y, uProgress);
  float body = smoothstep(0.4, 0.65, m) * (1.0 - uReveal);
  float filled = smoothstep(fillY + 0.012, fillY - 0.012, pu.y);
  // Filled: a molten glow that lets the ink's own swirls show through; above the front, a faint ghost.
  h += body * filled * (0.22 + 0.25 * uProgress) * (0.7 + 0.6 * vnoise(pu * vec2(18.0, 30.0) + vec2(0.0, -uTime * 1.5)));
  h += body * exp(-pow((pu.y - fillY) * 140.0, 2.0)) * (1.4 + 0.4 * sin(uTime * 9.0 + pu.x * 40.0));
  h += body * 0.08;
  vec3 fire = vec3(1.0, 0.32, 0.02) * smoothstep(0.0, 0.5, h) + vec3(0.0, 0.42, 0.18) * smoothstep(0.35, 1.1, h) + vec3(0.0, 0.25, 0.75) * smoothstep(0.9, 2.2, h);
  fire *= smoothstep(0.0, 0.9, h) * 1.15;
  vec3 c = mix(fire, dye * 1.6, 0.18);
  c += vec3(0.25, 0.85, 1.0) * rim * uAccent * 1.2;
  c = mix(c, c * uTint * 1.6, uReveal * 0.6);
  c = 1.0 - exp(-c * 1.6);
  vec3 pic = texture(uPicture, pu).rgb;
  float ink = clamp(dot(dye, vec3(0.35)), 0.0, 1.0);
  // The picture surfaces through the ink: densest ink first, then everywhere.
  float k = smoothstep(0.0, 1.0, uReveal * 1.7 - (1.0 - ink) * 0.7);
  vec3 col = mix(c, pic + c * 0.35 * (1.0 - uReveal), k);
  o = vec4(col, 1.0);
}`;

const SCALE_DEGREES = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21];
const CHORDS = [[50, 57, 62, 66], [47, 54, 59, 62], [43, 50, 55, 59], [45, 52, 57, 61]]; // D, Bm, G, A

class Hero implements Sample {
  private g!: GL;
  private fluid!: Fluid;
  private bloom!: Bloom;
  private force!: Prog;
  private display!: Prog;
  private maskTex!: WebGLTexture;
  private sharpTex!: WebGLTexture;
  private picTex!: WebGLTexture;
  private ctx!: LabContext;
  private level: QualityLevel = 0;
  private aspect = 9 / 16;
  private cover: [number, number] = [1, 1];
  private emit = 0;
  private outline: Array<[number, number]> = [];
  private trace = 0;
  private accent = 0;
  private loop = createLoopDetector();
  private winked = new Set<string>();
  private revealed = false;
  /** The figure's feet and head in mask coordinates (0 bottom, 1 top). */
  private fig: [number, number] = [0.1, 0.9];
  private flare = 0;
  private prevTilt = { x: 0, y: 0 };
  private wind!: { f: BiquadFilterNode; g: GainNode };
  // Sound
  private s!: Synth;
  private pad: Array<{ o: OscillatorNode; o2: OscillatorNode; g: GainNode }> = [];
  private padFilter!: BiquadFilterNode;
  private chordIndex = -1;
  private noteCooldown = 0;

  init(ctx: LabContext): void {
    this.ctx = ctx;
    this.g = new GL(ctx.canvas);
    const L = LEVELS[0];
    this.fluid = new Fluid(this.g, { simRes: L.sim, dyeRes: L.dye, curl: 28, velocityDissipation: 0.35, dyeDissipation: 0.55, pressure: 0.8, pressureIterations: L.iters });
    this.bloom = new Bloom(this.g);
    this.force = this.g.program(FORCE);
    this.display = this.g.program(DISPLAY);
    this.maskTex = this.g.texture(figureMask(ctx.picture, 180, 320, 10));
    const sharp = figureMask(ctx.picture, 270, 480, 2);
    this.sharpTex = this.g.texture(sharp);
    this.outline = outlinePoints(sharp, 900);
    this.fig = figureSpan(sharp);
    this.picTex = this.g.texture(ctx.picture.image);
    this.initSound();
  }

  private initSound() {
    const s = (this.s = new Synth(this.ctx.audio, this.ctx.out, 3.5));
    this.padFilter = s.a.createBiquadFilter();
    this.padFilter.type = "lowpass";
    this.padFilter.frequency.value = 300;
    this.padFilter.Q.value = 2;
    const padOut = s.out(0.7);
    padOut.gain.value = 0.11;
    this.padFilter.connect(padOut);
    // Wind: tilting fast whooshes the ink.
    const wf = s.a.createBiquadFilter(); wf.type = "bandpass"; wf.frequency.value = 700; wf.Q.value = 1.4;
    const wg = s.out(0.5); wg.gain.value = 0;
    const wn = s.noise(); wn.connect(wf).connect(wg); wn.start();
    this.wind = { f: wf, g: wg };
    for (let i = 0; i < 4; i++) {
      const g = s.a.createGain(); g.gain.value = 0;
      const o = s.track(s.a.createOscillator()), o2 = s.track(s.a.createOscillator());
      o.type = "sawtooth"; o2.type = "triangle"; o2.detune.value = 7; o.detune.value = -6;
      o.connect(g); o2.connect(g); g.connect(this.padFilter);
      o.start(); o2.start();
      this.pad.push({ o, o2, g });
    }
  }

  private setChord(i: number) {
    if (i === this.chordIndex) return;
    this.chordIndex = i;
    const t = this.s.now, chord = CHORDS[i % CHORDS.length]!;
    this.pad.forEach((v, k) => {
      const f = hz(chord[k]!);
      v.o.frequency.setTargetAtTime(f, t, 0.25); v.o2.frequency.setTargetAtTime(f * 2, t, 0.25);
      v.g.gain.setTargetAtTime(0.22, t, 0.6);
    });
  }

  resize(w: number, h: number, scale: number): void {
    const c = this.ctx.canvas;
    c.width = Math.max(1, Math.round(w * scale)); c.height = Math.max(1, Math.round(h * scale));
    this.aspect = w / Math.max(1, h);
    this.cover = coverScale(540 / 960, this.aspect);
    this.fluid.allocate(this.aspect);
    this.bloom.allocate(c.width, c.height, LEVELS[this.level].bloom);
  }

  setQuality(level: QualityLevel): void {
    this.level = level;
    const L = LEVELS[level];
    this.fluid.opts.simRes = L.sim; this.fluid.opts.dyeRes = L.dye; this.fluid.opts.pressureIterations = L.iters;
  }

  private wink(key: string, text: string) {
    if (this.winked.has(key)) return;
    this.winked.add(key);
    this.ctx.wink(text);
  }

  private pluck(y: number, gain = 0.12) {
    if (this.noteCooldown > 0) return;
    this.noteCooldown = 0.07;
    const deg = SCALE_DEGREES[Math.max(0, Math.min(SCALE_DEGREES.length - 1, Math.floor((1 - y) * SCALE_DEGREES.length)))]!;
    this.s.note(hz(62 + deg), { type: "triangle", gain, decay: 1.6, send: 0.7, fm: 0.6 });
  }

  frame(st: FrameState): void {
    const { fluid, g } = this, gl = g.gl;
    const dt = Math.max(1 / 240, st.dt);
    const p = st.progress, R = st.reveal, t = st.t;
    const simShort = this.fluid.opts.simRes;
    this.noteCooldown -= dt;
    this.accent = Math.max(0, this.accent - dt * 0.8);

    // Touch: every finger stirs; its colour heats with speed.
    for (const ptr of st.input.pointers) {
      const sp = Math.hypot(ptr.vx, ptr.vy);
      if (sp < 0.02) continue;
      const [fx, fy] = pointerForce(ptr.vx, ptr.vy, simShort);
      const c = firePalette(0.35 + Math.min(0.6, sp * 0.25));
      fluid.splat(ptr.x, 1 - ptr.y, fx, fy, [c[0] * 0.5, c[1] * 0.5, c[2] * 0.5], 0.0018);
      if (sp > 1.2) this.pluck(ptr.y, 0.06);
    }
    for (const d of st.input.downs) {
      const c = firePalette(0.6);
      fluid.splat(d.x, 1 - d.y, 0, 0, [c[0] * 1.2, c[1] * 1.2, c[2] * 1.2], 0.003);
      this.pluck(d.y);
      this.ctx.haptic(8);
    }
    // Long press: a nova of cyan, the one cool accent.
    if (st.input.longPress) {
      const lp = st.input.longPress;
      for (let i = 0; i < 14; i++) {
        const a = (i / 14) * Math.PI * 2, f = simShort * 9;
        fluid.splat(lp.x, 1 - lp.y, Math.cos(a) * f, Math.sin(a) * f, [0.15, 0.7, 1.0], 0.0012);
      }
      this.accent = 1;
      this.s.note(hz(86), { type: "sine", gain: 0.12, decay: 2.5, send: 0.9 });
      this.s.note(hz(93), { type: "sine", gain: 0.08, decay: 3, send: 0.9, at: this.s.now + 0.08 });
      this.ctx.haptic([12, 40, 20]);
      this.wink("nova", "Supernova. You were born with patience; you just never needed it.");
    }
    // Shake: a flurry of embers.
    if (st.input.shake > 0.5 && Math.random() < st.input.shake) {
      const c = firePalette(Math.random());
      fluid.splat(Math.random(), Math.random(), (Math.random() - 0.5) * simShort * 30, (Math.random() - 0.5) * simShort * 30, [c[0] * 0.8, c[1] * 0.8, c[2] * 0.8], 0.002);
      this.s.burst({ gain: 0.08, decay: 0.25, freq: 3000 + Math.random() * 2000, q: 6, send: 0.3 });
      if (st.input.shake > 0.85) this.wink("shake", "Easy — heroes are stirred, not shaken.");
    }
    if (this.loop(st.input)) {
      this.wink("halo", "You drew a halo. Accurate.");
      this.accent = 0.8;
      this.s.note(hz(81), { type: "sine", gain: 0.1, decay: 2.5, send: 0.9 });
    }

    // Wisps: emitters circling the frame that feed the ink; more, and hotter, as the hero forms.
    const rate = R > 0 ? 0 : 6 + 10 * p + (st.longWait ? 6 : 0);
    this.emit += dt * rate;
    while (this.emit >= 1) {
      this.emit -= 1;
      const a = t * (st.longWait ? 1.1 : 0.6) + Math.random() * Math.PI * 2;
      const rx = 0.42 + Math.random() * 0.08, ry = 0.44 + Math.random() * 0.06;
      const x = 0.5 + Math.cos(a) * rx, y = 0.5 + Math.sin(a) * ry;
      const tang = [-Math.sin(a), Math.cos(a)];
      const f = simShort * (4 + Math.random() * 5);
      const c = firePalette(0.25 + p * 0.6 + Math.random() * 0.15);
      const k = 0.16 + p * 0.12;
      fluid.splat(x, y, tang[0]! * f, tang[1]! * f, [c[0] * k, c[1] * k, c[2] * k], 0.0012 + Math.random() * 0.0012);
    }
    // Tracers: hot sparks laid along the hero's outline, more as progress rises, so the figure draws itself in light.
    this.trace += dt * (R > 0 ? 0 : 40 * smooth(p * 1.1) + (st.longWait ? 20 : 0));
    while (this.trace >= 1 && this.outline.length) {
      this.trace -= 1;
      const [ox, oy] = this.outline[Math.floor(Math.random() * this.outline.length)]!;
      const x = (ox - 0.5) / this.cover[0] + 0.5, y = (oy - 0.5) / this.cover[1] + 0.5;
      const c = firePalette(0.55 + 0.45 * p);
      const k = 0.08 + 0.22 * p;
      fluid.splat(x, y, (Math.random() - 0.5) * simShort * 2, simShort * (0.5 + Math.random() * 1.5), [c[0] * k, c[1] * k, c[2] * k], 0.0004 + 0.0004 * Math.random());
    }
    // Never stuck: past the typical wait the progress crawls, so the hero keeps building on its own
    // clock — the wisps spread wider and hotter, and the outline flares every few seconds.
    const push = R > 0 ? 0 : smooth((t - 35) / 60);
    if (push > 0 && Math.random() < dt * 8 * push) {
      const a = Math.random() * Math.PI * 2;
      fluid.splat(0.5 + Math.cos(a) * 0.3, 0.5 + Math.sin(a) * 0.35, -Math.cos(a) * simShort * 10, -Math.sin(a) * simShort * 10, firePalette(0.7 + Math.random() * 0.3).map((v) => v * 0.35) as [number, number, number], 0.002);
    }
    this.flare -= dt;
    if (push > 0.3 && this.flare <= 0) {
      this.flare = st.longWait ? 3 : 5;
      this.accent = Math.max(this.accent, 0.9);
      this.trace += 60;
      this.s.note(hz(CHORDS[Math.max(0, this.chordIndex) % 4]![3]! + 24), { type: "sine", gain: 0.07, decay: 2, send: 0.9, fm: 0.3 });
    }
    // Past the long-wait mark: a slow violet aurora so it never looks stuck.
    if (st.longWait && Math.random() < dt * 1.5) {
      fluid.splat(Math.random(), 0.9, (Math.random() - 0.5) * simShort * 4, -simShort * 3, [0.35, 0.12, 0.7], 0.004);
    }
    // Late in the wait, the outline crackles with the cool accent now and then.
    if (p > 0.72 && R === 0 && Math.random() < dt * 0.6) this.accent = Math.max(this.accent, 0.5);

    // The reveal: one bloom of the picture's own colours, then the ink settles.
    if (R > 0 && !this.revealed) {
      this.revealed = true;
      const pal = this.ctx.picture.palette;
      for (let i = 0; i < 24; i++) {
        const c = pal[i % pal.length]!;
        fluid.splat(0.42 + (Math.random() - 0.5) * 0.3, 0.45 + (Math.random() - 0.5) * 0.4, (Math.random() - 0.5) * simShort * 12, simShort * (2 + Math.random() * 8), [c[0] * 0.9, c[1] * 0.9, c[2] * 0.9], 0.003);
      }
      this.setChord(0);
      const base = this.s.now;
      [74, 78, 81, 86, 90].forEach((m, i) => this.s.note(hz(m), { type: "sine", gain: 0.1, decay: 2.8, send: 0.9, at: base + 0.12 * i }));
      this.s.burst({ gain: 0.12, decay: 1.6, freq: 400, sweepTo: 6000, q: 0.7, send: 0.8 });
      this.ctx.haptic([20, 60, 30]);
    }

    // Forces, then the solver.
    const pull = simShort * (4 + 420 * smooth(p * 1.15)) * (1 - R);
    const swirl = simShort * 40 * smooth(p) * (1 - R);
    // Tilt pours the ink: the lean from how the phone is held (big, both axes) plus a little true gravity.
    const tilt = { x: st.input.tilt.x * 2.2 + st.input.gravity.x * 0.5, y: st.input.tilt.y * 2.2 + st.input.gravity.y * 0.5 };
    const tiltSpeed = Math.hypot(st.input.tilt.x - this.prevTilt.x, st.input.tilt.y - this.prevTilt.y) / dt;
    this.prevTilt = { ...st.input.tilt };
    this.wind.g.gain.setTargetAtTime(Math.min(0.22, tiltSpeed * 0.05), this.s.now, 0.06);
    this.wind.f.frequency.setTargetAtTime(500 + Math.min(2500, tiltSpeed * 400), this.s.now, 0.1);
    // A real tilt pours a stream of fire in from the high side, so a lean always shows at once.
    const lean = Math.hypot(st.input.tilt.x, st.input.tilt.y);
    if (R === 0 && lean > 0.3 && Math.random() < dt * 30 * Math.min(1.5, lean)) {
      const ux = st.input.tilt.x / lean, uy = -st.input.tilt.y / lean;
      const sx = 0.5 - ux * 0.45 + (Math.random() - 0.5) * 0.3 * Math.abs(uy), sy = 0.5 - uy * 0.45 + (Math.random() - 0.5) * 0.3 * Math.abs(ux);
      const c = firePalette(0.5 + Math.random() * 0.4), f = simShort * 16 * Math.min(1.5, lean);
      fluid.splat(sx, sy, ux * f, uy * f, [c[0] * 0.4, c[1] * 0.4, c[2] * 0.4], 0.0016);
    }
    if (Math.abs(st.input.tilt.x) > 1.3 || Math.abs(st.input.tilt.y) > 1.3) this.wink("pour", "Pour all you like. The hero forms on the hero's schedule.");
    fluid.pass(this.force, fluid.velocity, { uMask: this.maskTex }, (u) => {
      gl.uniform2f(u.uCover!, this.cover[0], this.cover[1]);
      // The silhouette's pull grows with progress, so the tilt force grows with it, or tilting would fade out late.
      const tk = simShort * (8 + 70 * smooth(p));
      gl.uniform2f(u.uTilt!, tilt.x * tk, -tilt.y * tk);
      gl.uniform2f(u.uMaskTexel!, 1 / 180, 1 / 320);
      gl.uniform1f(u.uPull!, pull); gl.uniform1f(u.uSwirl!, swirl);
      gl.uniform1f(u.uHold!, 3 * smooth(p)); gl.uniform1f(u.uDt!, dt);
    });
    fluid.opts.dyeDissipation = R > 0 ? 0.2 : 1.1 - 0.5 * p;
    fluid.step(dt);
    this.bloom.apply(fluid.dye.read.tex, 0.45, 0.7);

    // Composite.
    const d = this.display;
    const pal = this.ctx.picture.palette[0] ?? [1, 1, 1];
    g.use(d, { uDye: fluid.dye.read.tex, uBloom: this.bloom.out!.tex, uMask: this.sharpTex, uPicture: this.picTex });
    gl.uniform2f(d.u.uCover!, this.cover[0], this.cover[1]);
    gl.uniform1f(d.u.uProgress!, p); gl.uniform1f(d.u.uReveal!, smooth(R)); gl.uniform1f(d.u.uTime!, t);
    gl.uniform1f(d.u.uBloomGain!, 0.9); gl.uniform1f(d.u.uAccent!, this.accent);
    gl.uniform3f(d.u.uTint!, pal[0], pal[1], pal[2]);
    gl.uniform2f(d.u.uFig!, this.fig[0], this.fig[1]);
    g.draw(null);

    // Score: the chord walks D–Bm–G–A as progress rises; the filter opens with it.
    if (R === 0) this.setChord(Math.min(3, Math.floor(p * 4.2)) + (st.longWait ? Math.floor(t / 6) % 4 : 0));
    const cutoff = 300 + 3200 * p * p + (st.input.pointers.length ? 600 : 0) + 2500 * R;
    this.padFilter.frequency.setTargetAtTime(cutoff, this.s.now, 0.3);
  }

  dispose(): void {
    this.s?.dispose();
    this.g?.dispose();
  }
}

/** The figure's vertical extent in mask texture coordinates (0 = bottom, 1 = top, as uploaded flipped). */
function figureSpan(mask: HTMLCanvasElement): [number, number] {
  const g = mask.getContext("2d")!, { width: W, height: H } = mask;
  const d = g.getImageData(0, 0, W, H).data;
  let top = H, bottom = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x += 2) if (d[(y * W + x) * 4]! > 128) { top = Math.min(top, y); bottom = Math.max(bottom, y); break; }
  if (top >= bottom) return [0.1, 0.9];
  return [1 - bottom / H, 1 - top / H];
}

const entry: SampleEntry = { id: "claude-hero", story: "hero", create: () => new Hero() };
export default entry;
