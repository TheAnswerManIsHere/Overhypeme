/**
 * @purpose The forge: streams of molten ink spiral into a core that heats with the wait, inside a gauge of light that fills around it; tilt rolls the core towards the lowered side, taps strike it like an anvil, and it bursts open into the picture (plan docs/plans/PLAN_DRAWING_SHOW_LIVE.md).
 * @subsystem visual-pipeline
 */
import type { FrameState, QualityLevel, Show, ShowContext, ShowPicture } from "../types";
import { GL, type Prog } from "./gl";
import { Bloom, Fluid, firePalette } from "./fluid";
import { Synth } from "./synth";
import { LEVELS, blankPicture, coverScale, pictureAspect, createTapCounter, pointerForce } from "./shared";
import { smooth } from "../math";

/** The ring's centre, and where the core rests when the phone is level. */
const RING: readonly [number, number] = [0.5, 0.56];
/** How far the core can roll from the centre, in screen heights: far enough to lean on the ring (radius 0.25). */
const ROLL = 0.15;

const FORCE = `#version 300 es
precision highp float;
in vec2 vUv; out vec4 o;
uniform sampler2D uSelf;
uniform vec2 uCore, uTilt;
uniform float uAspect, uPull, uSwirl, uAbsorb, uDt, uBurst;
void main(){
  vec2 v = texture(uSelf, vUv).xy;
  vec2 d = vUv - uCore; d.x *= uAspect;
  float r = length(d) + 1e-3;
  vec2 n = d / r;
  float fall = 1.0 / (1.0 + r * 6.0);
  v += (-n * uPull * fall + vec2(-n.y, n.x) * uSwirl * fall) * uDt;
  v += n * uBurst * exp(-r * 3.0);
  v *= 1.0 - clamp(uAbsorb * uDt * exp(-r * r / 0.004), 0.0, 0.9);
  v += uTilt * uDt;
  o = vec4(v, 0, 1);
}`;

const DISPLAY = `#version 300 es
precision highp float;
in vec2 vUv; out vec4 o;
uniform sampler2D uDye, uBloom, uPicture;
uniform vec2 uCore, uRing, uCover;
uniform float uAspect, uHeat, uReveal, uTime, uFlash, uAccent, uStrike, uProgress, uThrob;
uniform vec3 uTint;
vec3 ramp(float h){
  vec3 c = vec3(1.0, 0.3, 0.02) * smoothstep(0.0, 0.45, h) + vec3(0.0, 0.42, 0.16) * smoothstep(0.3, 1.0, h) + vec3(0.0, 0.26, 0.78) * smoothstep(0.85, 2.0, h);
  return c * smoothstep(0.0, 0.8, h) * 1.15;
}
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1,0)), f.x), mix(hash(i + vec2(0,1)), hash(i + vec2(1,1)), f.x), f.y); }
float fbm(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++){ s += a * vnoise(p); p = p * 2.03 + 1.7; a *= 0.5; } return s; }
void main(){
  vec2 d = vUv - uCore; d.x *= uAspect;
  float r = length(d);
  // Heat shimmer around the core.
  vec2 wob = vec2(sin(vUv.y * 60.0 + uTime * 7.0), cos(vUv.x * 50.0 + uTime * 6.0)) * 0.0025 * uHeat * exp(-r * 4.0);
  vec3 dye = texture(uDye, vUv + wob).rgb;
  float h = max(dye.r, max(dye.g, dye.b)) * 1.6 + dot(texture(uBloom, vUv).rgb, vec3(0.4));
  // The core: radius and temperature follow progress; it breathes.
  float rad = 0.05 + 0.06 * uHeat + 0.006 * sin(uTime * (3.0 + 5.0 * uHeat));
  float core = exp(-pow(r / rad, 2.0));
  float halo = exp(-r / (rad * 2.6)) * 0.55;
  h += (core * (0.6 + 1.8 * uHeat) + halo * (0.3 + 0.9 * uHeat)) * (1.0 + uStrike * 0.8);
  // Surface cells on the core, like cooling crust that melts away as it heats.
  // Molten surface: dark crust with glowing veins; the crust melts away as it heats.
  float n = fbm(d / rad * 1.6 + vec2(uTime * 0.25, -uTime * 0.18));
  float veins = 1.0 - smoothstep(0.0, 0.08, abs(n - 0.5));
  h += core * veins * (0.8 + 0.6 * uHeat);
  h -= core * (1.0 - uHeat) * 0.7 * smoothstep(0.45, 0.7, n);
  vec3 c = ramp(h);
  c += vec3(0.3, 0.85, 1.0) * (core * 0.8 + halo * 0.4) * uAccent;
  c += vec3(1.0) * uFlash * exp(-r * 2.0);
  // The gauge: a ring of light around the core that fills clockwise from the top with progress,
  // quarter ticks on its track and a blazing head where it has reached.
  // It stays put while the core rolls inside it, and glows where the core leans on it.
  float gR = 0.25, gw = 0.007;
  vec2 q = vUv - uRing; q.x *= uAspect;
  float frac = fract(atan(q.x, q.y) / 6.2831853 + 1.0);
  float band = exp(-pow((length(q) - gR) / gw, 2.0));
  float lean = band * exp(-pow(r / 0.14, 2.0)) * smoothstep(0.05, 0.14, distance(uCore * vec2(uAspect, 1.0), uRing * vec2(uAspect, 1.0)));
  float lit = smoothstep(uProgress + 0.004, uProgress - 0.004, frac);
  float head = exp(-pow((frac - uProgress) * 60.0, 2.0)) * band;
  float ticks = band * step(0.97, fract(frac * 4.0 + 0.015)) ;
  vec3 gauge = vec3(0.25, 0.12, 0.06) * band * 0.6 + vec3(1.0, 0.62, 0.2) * band * lit * (1.1 + 0.6 * uThrob) + vec3(1.0, 0.95, 0.8) * head * 2.2 + vec3(0.6, 0.55, 0.5) * ticks + vec3(1.0, 0.5, 0.15) * lean * 2.5;
  c += gauge * (1.0 - uReveal);
  c = mix(c, c * uTint * 1.5, uReveal * 0.5);
  c = 1.0 - exp(-c * 1.5);
  // The burst: the picture opens from the core in a ring of fire.
  vec2 pu = (vUv - 0.5) * uCover + 0.5;
  vec3 pic = texture(uPicture, pu + wob * (1.0 - uReveal)).rgb;
  float front = uReveal * 1.35;
  float open = smoothstep(front - 0.04, front - 0.12, r);
  float ring = exp(-pow((r - front + 0.06) / 0.035, 2.0)) * (1.0 - smoothstep(0.85, 1.0, uReveal));
  vec3 col = mix(c, pic, open) + vec3(1.0, 0.6, 0.2) * ring * 1.4;
  o = vec4(col, 1.0);
}`;

class Forge implements Show {
  private g!: GL;
  private fluid!: Fluid;
  private bloom!: Bloom;
  private force!: Prog;
  private display!: Prog;
  private picTex: WebGLTexture | null = null;
  private picture: ShowPicture | null = null;
  private ctx!: ShowContext;
  private level: QualityLevel = 0;
  private aspect = 9 / 16;
  private cover: [number, number] = [1, 1];
  private emit = 0;
  private flash = 0;
  private accent = 0;
  private strike = 0;
  private burst = 0;
  private throb = 0;
  private hammer = 0;
  private spin = 1;
  /** Where the core is, and how fast it is rolling (screen fractions, y up). */
  private core: [number, number] = [RING[0], RING[1]];
  private roll: [number, number] = [0, 0];
  private onRim = false;
  private prevTilt = { x: 0, y: 0 };
  private revealed = false;
  private phase = 0;
  private charge: { x: number; y: number; amount: number; id: number } | null = null;
  private taps = createTapCounter(5, 1.6);
  private winked = new Set<string>();
  // Sound
  private s!: Synth;
  private roar: { f: BiquadFilterNode; g: GainNode; key: unknown } | null = null;
  private swell: { f: BiquadFilterNode; g: GainNode; n: AudioBufferSourceNode; key: unknown } | null = null;

  init(ctx: ShowContext): void {
    this.ctx = ctx;
    this.g = new GL(ctx.canvas);
    const L = LEVELS[0];
    this.fluid = new Fluid(this.g, { simRes: L.sim, dyeRes: L.dye, curl: 22, velocityDissipation: 0.4, dyeDissipation: 0.9, pressure: 0.8, pressureIterations: L.iters, flow: 0.5, maxFlow: 0.45 });
    this.bloom = new Bloom(this.g);
    this.force = this.g.program(FORCE);
    this.display = this.g.program(DISPLAY);
    this.picTex = this.g.texture(blankPicture());
    this.s = new Synth(() => ctx.sound(), 2.5);
  }

  /** The roar, noise through a band-pass that climbs: started whenever there is sound and none is running. */
  private keepRoaring() {
    const s = this.s;
    if (!s.on) { this.roar = null; return; }
    if (this.roar?.key === s.key) return;
    const rf = s.a.createBiquadFilter(); rf.type = "bandpass"; rf.frequency.value = 200; rf.Q.value = 1.2;
    const rg = s.out(0.4); rg.gain.value = 0.0;
    const n = s.noise(); n.connect(rf).connect(rg); n.start();
    this.roar = { f: rf, g: rg, key: s.key };
  }

  resize(w: number, h: number, scale: number): void {
    const c = this.ctx.canvas;
    c.width = Math.max(1, Math.round(w * scale)); c.height = Math.max(1, Math.round(h * scale));
    this.aspect = w / Math.max(1, h);
    this.cover = coverScale(pictureAspect(this.picture), this.aspect);
    this.fluid.allocate(this.aspect);
    this.bloom.allocate(c.width, c.height, LEVELS[this.level].bloom);
  }

  setPicture(picture: ShowPicture): void {
    this.picture = picture;
    if (this.picTex) this.g.gl.deleteTexture(this.picTex);
    this.picTex = this.g.texture(picture.image);
    this.cover = coverScale(pictureAspect(picture), this.aspect);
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

  private nearCore(x: number, y: number): boolean {
    const dx = (x - this.core[0]) * this.aspect, dy = (1 - y) - this.core[1];
    return Math.hypot(dx, dy) < 0.12;
  }

  private clang(intensity: number) {
    // The anvil heard through the floor: a thud and a scrape, no ring.
    this.s.burst({ gain: 0.7 * intensity, decay: 0.32, freq: 190, sweepTo: 55, q: 0.7, type: "lowpass", send: 0.3 });
    this.s.burst({ gain: 0.16 * intensity, decay: 0.1, freq: 800, q: 0.8, send: 0.2 });
  }

  private sparks(x: number, y: number, n: number, speed: number, hot = 0.8) {
    const simShort = this.fluid.opts.simRes;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, f = simShort * speed * (0.5 + Math.random());
      const c = firePalette(hot + Math.random() * (1 - hot));
      this.fluid.splat(x, y, Math.cos(a) * f, Math.sin(a) * f, [c[0] * 0.9, c[1] * 0.9, c[2] * 0.9], 0.00025 + Math.random() * 0.0003);
    }
  }

  frame(st: FrameState): void {
    const { fluid, g } = this, gl = g.gl, s = this.s;
    const dt = Math.max(1 / 240, st.dt);
    const p = st.progress, R = st.reveal, t = st.t;
    const heat = smooth(p / 0.95);
    const simShort = fluid.opts.simRes;
    this.flash = Math.max(0, this.flash - dt * 1.8);
    this.accent = Math.max(0, this.accent - dt * 0.9);
    this.strike = Math.max(0, this.strike - dt * 3);
    this.burst = Math.max(0, this.burst - dt * 4);
    this.throb = Math.max(0, this.throb - dt * 2);
    const inp = st.input;

    // Touch: stir the streams; tap the core to strike it.
    for (const ptr of inp.pointers) {
      const sp = Math.hypot(ptr.vx, ptr.vy);
      if (sp > 0.02) {
        const [fx, fy] = pointerForce(ptr.vx, ptr.vy, simShort, 1.2);
        const c = firePalette(0.3 + Math.min(0.5, sp * 0.2));
        fluid.splat(ptr.x, 1 - ptr.y, fx, fy, [c[0] * 0.35, c[1] * 0.35, c[2] * 0.35], 0.0016);
      }
      if (this.charge && this.charge.id === ptr.id) {
        this.charge.amount = Math.min(1, this.charge.amount + dt * 0.6);
        this.charge.x = ptr.x; this.charge.y = ptr.y;
        const c = firePalette(0.5);
        fluid.splat(ptr.x, 1 - ptr.y, 0, 0, [c[0] * 0.04 + 0.02, c[1] * 0.04 + 0.06 * this.charge.amount, 0.12 * this.charge.amount], 0.0006 + 0.0012 * this.charge.amount);
        const swell = s.on && this.swell?.key === s.key ? this.swell : null;
        swell?.f.frequency.setTargetAtTime(130 + 420 * this.charge.amount, s.now, 0.08);
        swell?.g.gain.setTargetAtTime(0.08 + 0.2 * this.charge.amount, s.now, 0.1);
      }
    }
    for (const d of inp.downs) {
      if (this.nearCore(d.x, d.y) && R === 0) {
        this.strike = 1;
        this.sparks(d.x, 1 - d.y, 18, 14, 0.7);
        this.clang(1);
        this.ctx.haptic(18);
      } else {
        this.sparks(d.x, 1 - d.y, 5, 6, 0.4);
        s.burst({ gain: 1, decay: 0.35, freq: 260, sweepTo: 110, q: 0.6, send: 0.3 });
        this.ctx.haptic(6);
      }
    }
    if (this.taps(inp.downs.filter((d) => this.nearCore(d.x, d.y)).length, t)) this.wink("overheat", "Overheated. Impressive — the anvil asked for a break.");

    // Long press: charge a cool-blue bolt under your finger; let go to hurl it into the core.
    if (inp.longPress) {
      const ptr = inp.pointers[0];
      if (ptr) {
        this.charge = { x: ptr.x, y: ptr.y, amount: 0, id: ptr.id };
        if (s.on) {
          const n = s.noise(), sf = s.a.createBiquadFilter(), sg = s.out(0.5);
          sf.type = "bandpass"; sf.frequency.value = 130; sf.Q.value = 0.7; sg.gain.value = 0;
          n.connect(sf).connect(sg); n.start();
          this.swell = { f: sf, g: sg, n, key: s.key };
        }
        this.ctx.haptic(10);
      }
    }
    if (this.charge && !inp.pointers.some((q) => q.id === this.charge!.id)) {
      const ch = this.charge;
      const dx = this.core[0] - ch.x, dy = this.core[1] - (1 - ch.y), L = Math.hypot(dx, dy) + 1e-3;
      const f = simShort * (20 + 30 * ch.amount);
      for (let i = 0; i < 6; i++) fluid.splat(ch.x, 1 - ch.y, (dx / L) * f, (dy / L) * f, [0.1, 0.5 * ch.amount + 0.2, 1.0], 0.0012);
      this.accent = 0.6 + 0.4 * ch.amount;
      const swell = s.on && this.swell?.key === s.key ? this.swell : null;
      swell?.g.gain.setTargetAtTime(0, s.now, 0.05);
      swell?.n.stop(s.now + 0.3);
      this.swell = null;
      s.burst({ gain: 0.2, decay: 0.7, freq: 140, sweepTo: 700, q: 1, send: 0.6 });
      this.ctx.haptic([10, 30, 25]);
      if (ch.amount > 0.6) this.wink("bolt", "Direct hit. The forge says thank you, sir.");
      this.charge = null;
    }
    // Shake: a shower of sparks from the core.
    if (inp.shake > 0.45 && Math.random() < inp.shake) {
      this.sparks(this.core[0], this.core[1], 4, 16, 0.6);
      if (Math.random() < 0.3) this.clang(0.4);
      if (inp.shake > 0.85) this.wink("shake", "Shaking the forge won't make it faster. Ask the picture.");
    }

    // Tilt: the core is a heavy ball in a bowl. Lower a side and it rolls there, slowly enough to
    // follow, trailing fire, until it leans on the ring; level the phone and it rolls home.
    const tiltSpeed = Math.hypot(inp.tilt.x - this.prevTilt.x, inp.tilt.y - this.prevTilt.y) / dt;
    this.prevTilt = { ...inp.tilt };
    const push = Math.hypot(inp.tilt.x, inp.tilt.y), far = ROLL * Math.tanh(push * 1.6) / Math.max(1e-3, push);
    const goal = R > 0 ? this.core : [RING[0] + (inp.tilt.x * far) / this.aspect, RING[1] - inp.tilt.y * far];
    for (const i of [0, 1] as const) {
      this.roll[i] += ((goal[i]! - this.core[i]) * 22 - this.roll[i] * 7.5) * dt;
      this.core[i] += this.roll[i] * dt;
    }
    const out = Math.hypot((this.core[0] - RING[0]) * this.aspect, this.core[1] - RING[1]);
    const rolling = Math.hypot(this.roll[0] * this.aspect, this.roll[1]);
    if (rolling > 0.04 && R === 0) {
      const c = firePalette(0.45 + 0.3 * p), amt = Math.min(0.5, rolling * 1.6);
      fluid.splat(this.core[0], this.core[1], -this.roll[0] * simShort * 8, -this.roll[1] * simShort * 8, [c[0] * amt, c[1] * amt, c[2] * amt], 0.0022);
    }
    if (!this.onRim && out > ROLL * 0.85 && R === 0) {
      this.onRim = true;
      const nx = (this.core[0] - RING[0]) / out, ny = (this.core[1] - RING[1]) / out;
      this.sparks(RING[0] + nx * 0.25, RING[1] + ny * 0.25, 12, 9, 0.6);
      s.burst({ gain: 0.6, decay: 0.3, freq: 170, sweepTo: 60, q: 0.7, type: "lowpass", send: 0.3 });
      this.ctx.haptic(12);
      this.wink("rim", "Careful. That end is hot.");
    } else if (out < ROLL * 0.6) this.onRim = false;
    this.spin += ((1 + inp.tilt.y * 0.9) - this.spin) * (1 - Math.exp(-dt * 1.5));
    this.phase += dt * (st.longWait ? 0.24 : 0.13) * this.spin * 2.2;
    if (tiltSpeed > 5 && R === 0) this.sparks(this.core[0], this.core[1], 1, 12, 0.6);
    if (this.spin < -0.3) this.wink("reverse", "Reversing the forge. Bold. It still runs on picture time.");
    // Streams: three rivers of molten ink pour in from the rim, turning.
    if (R === 0) {
      this.emit += dt * (9 + 4 * p + (st.longWait ? 3 : 0));
      while (this.emit >= 1) {
        this.emit -= 1;
        const k = Math.floor(Math.random() * 3);
        const a = this.phase + (k * Math.PI * 2) / 3 + (Math.random() - 0.5) * 0.25;
        const x = RING[0] + Math.cos(a) * 0.48 / this.aspect * 0.55, y = RING[1] + Math.sin(a) * 0.46;
        const tx = this.core[0] - x, ty = this.core[1] - y, L = Math.hypot(tx, ty) + 1e-3;
        const f = simShort * (5 + 6 * p);
        const c = firePalette(0.2 + 0.55 * p + Math.random() * 0.2);
        const amt = 0.14 + 0.055 * p;
        fluid.splat(x, y, (tx / L) * f - (ty / L) * f * 0.6, (ty / L) * f + (tx / L) * f * 0.6, [c[0] * amt, c[1] * amt, c[2] * amt], 0.0014 + Math.random() * 0.0014);
      }
      // Late in the wait, cool-blue arcs leap from the core now and then.
      if (p > 0.7 && Math.random() < dt * (0.5 + p)) { this.accent = Math.max(this.accent, 0.45); this.sparks(this.core[0], this.core[1], 3, 10, 0.9); }
      // Never stuck: past the typical wait the progress crawls, so the forge keeps working on its own
      // clock — hammer blows land on the core, harder and closer together on the long wait, and the gauge throbs.
      const late = smooth((t - 35) / 60);
      this.hammer -= dt;
      if (late > 0.15 && this.hammer <= 0) {
        this.hammer = st.longWait ? 1.6 : 3.2 - 1.2 * late;
        this.strike = Math.max(this.strike, 0.6 + 0.4 * late);
        this.throb = 1;
        this.flash = Math.max(this.flash, 0.2 + 0.15 * late);
        this.sparks(this.core[0], this.core[1], 10 + Math.round(12 * late), 18, 0.75);
        this.clang(0.45 + 0.35 * late);
      }
    }

    // The reveal: the core bursts.
    if (R > 0 && !this.revealed) {
      this.revealed = true;
      this.flash = 1; this.burst = 1;
      this.sparks(this.core[0], this.core[1], 40, 40, 0.75);
      const pal = this.picture!.palette;
      for (let i = 0; i < 18; i++) {
        const a = (i / 18) * Math.PI * 2, f = simShort * 30, c = pal[i % pal.length]!;
        fluid.splat(this.core[0], this.core[1], Math.cos(a) * f, Math.sin(a) * f, [c[0] * 0.8, c[1] * 0.8, c[2] * 0.8], 0.002);
      }
      if (s.on) {
        // Impact: sub drop and noise blast.
        const now = s.now, sub = s.track(s.a.createOscillator()), sg = s.out(0.2);
        sub.frequency.setValueAtTime(90, now); sub.frequency.exponentialRampToValueAtTime(28, now + 1.2);
        sg.gain.setValueAtTime(0.5, now); sg.gain.exponentialRampToValueAtTime(0.001, now + 1.5);
        sub.connect(sg); sub.start(now); sub.stop(now + 1.6);
        this.roar?.g.gain.setTargetAtTime(0, now, 0.3);
      }
      s.burst({ gain: 0.45, decay: 1.8, freq: 1800, sweepTo: 200, q: 0.5, type: "lowpass", send: 0.9 });
      this.ctx.haptic([40, 40, 80]);
    }

    // Forces and solver.
    const pull = simShort * (18 + 30 * p) * (1 - R);
    const swirl = simShort * (10 + 22 * p) * (1 - R);
    // Once the picture covers it, the ink is out of sight and rests.
    if (R < 1 || !this.bloom.out) {
      fluid.pass(this.force, fluid.velocity, {}, (u) => {
        gl.uniform2f(u.uCore!, this.core[0], this.core[1]);
        gl.uniform2f(u.uTilt!, inp.tilt.x * simShort * 11, -inp.tilt.y * simShort * 5);
        gl.uniform1f(u.uAspect!, this.aspect); gl.uniform1f(u.uPull!, pull); gl.uniform1f(u.uSwirl!, swirl);
        gl.uniform1f(u.uAbsorb!, 6 * (1 - R)); gl.uniform1f(u.uDt!, dt); gl.uniform1f(u.uBurst!, this.burst * simShort * 3);
      });
      fluid.opts.dyeDissipation = 0.6 + 0.55 * p;
      fluid.step(dt);
      this.bloom.apply(fluid.dye.read.tex, 0.5, 0.7);
    }

    const d = this.display;
    const pal = this.picture?.palette[0] ?? [1, 1, 1];
    g.use(d, { uDye: fluid.dye.read.tex, uBloom: this.bloom.out!.tex, uPicture: this.picTex! });
    gl.uniform2f(d.u.uCore!, this.core[0], this.core[1]); gl.uniform2f(d.u.uRing!, RING[0], RING[1]); gl.uniform2f(d.u.uCover!, this.cover[0], this.cover[1]);
    gl.uniform1f(d.u.uAspect!, this.aspect); gl.uniform1f(d.u.uHeat!, R > 0 ? 1 : heat); gl.uniform1f(d.u.uReveal!, smooth(R));
    gl.uniform1f(d.u.uTime!, t); gl.uniform1f(d.u.uFlash!, this.flash); gl.uniform1f(d.u.uAccent!, this.accent); gl.uniform1f(d.u.uStrike!, this.strike);
    gl.uniform3f(d.u.uTint!, pal[0], pal[1], pal[2]);
    gl.uniform1f(d.u.uProgress!, R > 0 ? 1 : p); gl.uniform1f(d.u.uThrob!, this.throb);
    g.draw(null);

    // The roar rises with the heat; the music carries the rest.
    if (R === 0) this.keepRoaring();
    if (R === 0 && this.roar) {
      const now = s.now;
      this.roar.f.frequency.setTargetAtTime(120 + 380 * heat, now, 0.4);
      this.roar.g.gain.setTargetAtTime(0.03 + 0.08 * heat, now, 0.15);
    }
  }

  dispose(): void {
    this.s?.dispose();
    this.g?.dispose();
  }
}

export const create = (): Show => new Forge();
