/**
 * @purpose Claude's "forge" sample for the drawing show lab (prototype phase, #2046): streams of molten ink spiral into a core that heats from ember to white-hot as progress rises, ringed by a gauge of light that fills around it so how far along it is reads at a glance; tilt side to side to pour the streams, tip front-back to spin them faster or reverse them, stir them, and strike the core like an anvil. Past the typical wait it keeps building (hammer blows, the gauge throbbing). A cinematic riser and heartbeat build to an impact as the core bursts open into the picture. PROTOTYPE.
 * @subsystem visual-pipeline
 */
import type { FrameState, LabContext, QualityLevel, Sample, SampleEntry } from "../../types";
import { GL, type Prog } from "./gl";
import { Bloom, Fluid, firePalette } from "./fluid";
import { Synth, hz } from "./synth";
import { LEVELS, coverScale, createTapCounter, pointerForce, smooth } from "./shared";

const CORE: [number, number] = [0.5, 0.56];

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
uniform vec2 uCore, uCover;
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
  float gR = 0.25, gw = 0.007;
  float frac = fract(atan(d.x, d.y) / 6.2831853 + 1.0);
  float band = exp(-pow((r - gR) / gw, 2.0));
  float lit = smoothstep(uProgress + 0.004, uProgress - 0.004, frac);
  float head = exp(-pow((frac - uProgress) * 60.0, 2.0)) * band;
  float ticks = band * step(0.97, fract(frac * 4.0 + 0.015)) ;
  vec3 gauge = vec3(0.25, 0.12, 0.06) * band * 0.6 + vec3(1.0, 0.62, 0.2) * band * lit * (1.1 + 0.6 * uThrob) + vec3(1.0, 0.95, 0.8) * head * 2.2 + vec3(0.6, 0.55, 0.5) * ticks;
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

class Forge implements Sample {
  private g!: GL;
  private fluid!: Fluid;
  private bloom!: Bloom;
  private force!: Prog;
  private display!: Prog;
  private picTex!: WebGLTexture;
  private ctx!: LabContext;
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
  private prevTilt = { x: 0, y: 0 };
  private revealed = false;
  private phase = 0;
  private charge: { x: number; y: number; amount: number; id: number } | null = null;
  private taps = createTapCounter(5, 1.6);
  private winked = new Set<string>();
  // Sound
  private s!: Synth;
  private drone!: { f: BiquadFilterNode; oscs: OscillatorNode[]; g: GainNode };
  private roar!: { f: BiquadFilterNode; g: GainNode };
  private beat = 0;
  private chargeOsc: { o: OscillatorNode; g: GainNode } | null = null;

  init(ctx: LabContext): void {
    this.ctx = ctx;
    this.g = new GL(ctx.canvas);
    const L = LEVELS[0];
    this.fluid = new Fluid(this.g, { simRes: L.sim, dyeRes: L.dye, curl: 22, velocityDissipation: 0.4, dyeDissipation: 0.9, pressure: 0.8, pressureIterations: L.iters });
    this.bloom = new Bloom(this.g);
    this.force = this.g.program(FORCE);
    this.display = this.g.program(DISPLAY);
    this.picTex = this.g.texture(ctx.picture.image);
    const s = (this.s = new Synth(ctx.audio, ctx.out, 2.5));
    // Drone: two detuned saws an octave apart, low-passed; rises with heat.
    const f = s.a.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = 120; f.Q.value = 6;
    const g = s.out(0.3); g.gain.value = 0.16;
    f.connect(g);
    const oscs = [0, 1, 2].map((i) => {
      const o = s.track(s.a.createOscillator());
      o.type = "sawtooth"; o.frequency.value = hz(33 + (i === 2 ? 12 : 0)); o.detune.value = i === 1 ? 9 : -4;
      o.connect(f); o.start(); return o;
    });
    this.drone = { f, oscs, g };
    // Roar: noise through a band-pass that climbs.
    const rf = s.a.createBiquadFilter(); rf.type = "bandpass"; rf.frequency.value = 200; rf.Q.value = 1.2;
    const rg = s.out(0.4); rg.gain.value = 0.0;
    const n = s.noise(); n.connect(rf).connect(rg); n.start();
    this.roar = { f: rf, g: rg };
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

  private nearCore(x: number, y: number): boolean {
    const dx = (x - CORE[0]) * this.aspect, dy = (1 - y) - CORE[1];
    return Math.hypot(dx, dy) < 0.12;
  }

  private clang(intensity: number) {
    const s = this.s, base = 220 + Math.random() * 40;
    s.note(base, { type: "sine", gain: 0.16 * intensity, decay: 1.8, fm: 3.2, send: 0.6 });
    s.note(base * 2.76, { type: "sine", gain: 0.06 * intensity, decay: 1.2, send: 0.6 });
    s.burst({ gain: 0.18 * intensity, decay: 0.12, freq: 5000, q: 1.5, send: 0.2 });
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
        if (this.chargeOsc) this.chargeOsc.o.frequency.setTargetAtTime(110 + 330 * this.charge.amount, s.now, 0.05);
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
        s.burst({ gain: 0.05, decay: 0.15, freq: 2500, q: 3, send: 0.3 });
        this.ctx.haptic(6);
      }
    }
    if (this.taps(inp.downs.filter((d) => this.nearCore(d.x, d.y)).length, t)) this.wink("overheat", "Overheated. Impressive — the anvil asked for a break.");

    // Long press: charge a cool-blue bolt under your finger; let go to hurl it into the core.
    if (inp.longPress) {
      const ptr = inp.pointers[0];
      if (ptr) {
        this.charge = { x: ptr.x, y: ptr.y, amount: 0, id: ptr.id };
        const o = s.track(s.a.createOscillator()), cg = s.out(0.5);
        o.type = "triangle"; o.frequency.value = 110; cg.gain.value = 0; cg.gain.setTargetAtTime(0.06, s.now, 0.1);
        o.connect(cg); o.start();
        this.chargeOsc = { o, g: cg };
        this.ctx.haptic(10);
      }
    }
    if (this.charge && !inp.pointers.some((q) => q.id === this.charge!.id)) {
      const ch = this.charge;
      const dx = CORE[0] - ch.x, dy = CORE[1] - (1 - ch.y), L = Math.hypot(dx, dy) + 1e-3;
      const f = simShort * (20 + 30 * ch.amount);
      for (let i = 0; i < 6; i++) fluid.splat(ch.x, 1 - ch.y, (dx / L) * f, (dy / L) * f, [0.1, 0.5 * ch.amount + 0.2, 1.0], 0.0012);
      this.accent = 0.6 + 0.4 * ch.amount;
      if (this.chargeOsc) { this.chargeOsc.g.gain.setTargetAtTime(0, s.now, 0.05); this.chargeOsc.o.stop(s.now + 0.3); this.chargeOsc = null; }
      s.burst({ gain: 0.2, decay: 0.7, freq: 300, sweepTo: 4000, q: 1, send: 0.6 });
      this.ctx.haptic([10, 30, 25]);
      if (ch.amount > 0.6) this.wink("bolt", "Direct hit. The forge says thank you, sir.");
      this.charge = null;
    }
    // Shake: a shower of sparks from the core.
    if (inp.shake > 0.45 && Math.random() < inp.shake) {
      this.sparks(CORE[0], CORE[1], 4, 16, 0.6);
      if (Math.random() < 0.3) this.clang(0.4);
      if (inp.shake > 0.85) this.wink("shake", "Shaking the forge won't make it faster. Ask the picture.");
    }

    // Tilt: side to side pours the streams across the frame; tipping the top back spins them
    // faster, tipping it forward slows and reverses them. Fast tilts roar.
    const tiltSpeed = Math.hypot(inp.tilt.x - this.prevTilt.x, inp.tilt.y - this.prevTilt.y) / dt;
    this.prevTilt = { ...inp.tilt };
    this.spin += ((1 + inp.tilt.y * 1.6) - this.spin) * (1 - Math.exp(-dt * 4));
    this.phase += dt * (st.longWait ? 0.5 : 0.22) * this.spin * 2.2;
    if (tiltSpeed > 2.5 && R === 0) this.sparks(CORE[0], CORE[1], 1, 12, 0.6);
    if (this.spin < -0.6) this.wink("reverse", "Reversing the forge. Bold. It still runs on picture time.");
    // Streams: three rivers of molten ink pour in from the rim, turning.
    if (R === 0) {
      this.emit += dt * (9 + 4 * p + (st.longWait ? 3 : 0));
      while (this.emit >= 1) {
        this.emit -= 1;
        const k = Math.floor(Math.random() * 3);
        const a = this.phase + (k * Math.PI * 2) / 3 + (Math.random() - 0.5) * 0.25;
        const x = CORE[0] + Math.cos(a) * 0.48 / this.aspect * 0.55, y = CORE[1] + Math.sin(a) * 0.46;
        const tx = CORE[0] - x, ty = CORE[1] - y, L = Math.hypot(tx, ty) + 1e-3;
        const f = simShort * (5 + 6 * p);
        const c = firePalette(0.2 + 0.55 * p + Math.random() * 0.2);
        const amt = 0.2 + 0.08 * p;
        fluid.splat(x, y, (tx / L) * f - (ty / L) * f * 0.6, (ty / L) * f + (tx / L) * f * 0.6, [c[0] * amt, c[1] * amt, c[2] * amt], 0.0014 + Math.random() * 0.0014);
      }
      // Late in the wait, cool-blue arcs leap from the core now and then.
      if (p > 0.7 && Math.random() < dt * (0.5 + p)) { this.accent = Math.max(this.accent, 0.45); this.sparks(CORE[0], CORE[1], 3, 10, 0.9); }
      // Never stuck: past the typical wait the progress crawls, so the forge keeps working on its own
      // clock — hammer blows land on the core, harder and closer together on the long wait, and the gauge throbs.
      const push = smooth((t - 35) / 60);
      this.hammer -= dt;
      if (push > 0.15 && this.hammer <= 0) {
        this.hammer = st.longWait ? 1.6 : 3.2 - 1.2 * push;
        this.strike = Math.max(this.strike, 0.6 + 0.4 * push);
        this.throb = 1;
        this.flash = Math.max(this.flash, 0.2 + 0.15 * push);
        this.sparks(CORE[0], CORE[1], 10 + Math.round(12 * push), 18, 0.75);
        this.clang(0.45 + 0.35 * push);
      }
    }

    // The reveal: the core bursts.
    if (R > 0 && !this.revealed) {
      this.revealed = true;
      this.flash = 1; this.burst = 1;
      this.sparks(CORE[0], CORE[1], 40, 40, 0.75);
      const pal = this.ctx.picture.palette;
      for (let i = 0; i < 18; i++) {
        const a = (i / 18) * Math.PI * 2, f = simShort * 30, c = pal[i % pal.length]!;
        fluid.splat(CORE[0], CORE[1], Math.cos(a) * f, Math.sin(a) * f, [c[0] * 0.8, c[1] * 0.8, c[2] * 0.8], 0.002);
      }
      const now = s.now;
      // Impact: sub drop, noise blast, then a bright chord.
      const sub = s.track(s.a.createOscillator()), sg = s.out(0.2);
      sub.frequency.setValueAtTime(90, now); sub.frequency.exponentialRampToValueAtTime(28, now + 1.2);
      sg.gain.setValueAtTime(0.5, now); sg.gain.exponentialRampToValueAtTime(0.001, now + 1.5);
      sub.connect(sg); sub.start(now); sub.stop(now + 1.6);
      s.burst({ gain: 0.45, decay: 1.8, freq: 1800, sweepTo: 200, q: 0.5, type: "lowpass", send: 0.9 });
      [57, 64, 69, 73, 76].forEach((m, i) => s.note(hz(m), { type: "sawtooth", gain: 0.04, attack: 0.15, decay: 3.5, send: 0.9, at: now + 0.1 + i * 0.03 }));
      this.drone.g.gain.setTargetAtTime(0, now, 0.4);
      this.roar.g.gain.setTargetAtTime(0, now, 0.3);
      this.ctx.haptic([40, 40, 80]);
    }

    // Forces and solver.
    const pull = simShort * (18 + 30 * p) * (1 - R);
    const swirl = simShort * (10 + 22 * p) * (1 - R);
    fluid.pass(this.force, fluid.velocity, {}, (u) => {
      gl.uniform2f(u.uCore!, CORE[0], CORE[1]);
      gl.uniform2f(u.uTilt!, inp.tilt.x * simShort * 20, -inp.tilt.y * simShort * 8);
      gl.uniform1f(u.uAspect!, this.aspect); gl.uniform1f(u.uPull!, pull); gl.uniform1f(u.uSwirl!, swirl);
      gl.uniform1f(u.uAbsorb!, 6 * (1 - R)); gl.uniform1f(u.uDt!, dt); gl.uniform1f(u.uBurst!, this.burst * simShort * 3);
    });
    fluid.opts.dyeDissipation = 0.9 + 0.8 * p;
    fluid.step(dt);
    this.bloom.apply(fluid.dye.read.tex, 0.5, 0.7);

    const d = this.display;
    const pal = this.ctx.picture.palette[0] ?? [1, 1, 1];
    g.use(d, { uDye: fluid.dye.read.tex, uBloom: this.bloom.out!.tex, uPicture: this.picTex });
    gl.uniform2f(d.u.uCore!, CORE[0], CORE[1]); gl.uniform2f(d.u.uCover!, this.cover[0], this.cover[1]);
    gl.uniform1f(d.u.uAspect!, this.aspect); gl.uniform1f(d.u.uHeat!, R > 0 ? 1 : heat); gl.uniform1f(d.u.uReveal!, smooth(R));
    gl.uniform1f(d.u.uTime!, t); gl.uniform1f(d.u.uFlash!, this.flash); gl.uniform1f(d.u.uAccent!, this.accent); gl.uniform1f(d.u.uStrike!, this.strike);
    gl.uniform3f(d.u.uTint!, pal[0], pal[1], pal[2]);
    gl.uniform1f(d.u.uProgress!, R > 0 ? 1 : p); gl.uniform1f(d.u.uThrob!, this.throb);
    g.draw(null);

    // Score: the drone rises in pitch and brightness; a heartbeat quickens.
    if (R === 0) {
      const now = s.now;
      this.drone.f.frequency.setTargetAtTime(120 + 2200 * heat * heat + (inp.pointers.length ? 300 : 0), now, 0.3);
      this.drone.oscs.forEach((o, i) => o.frequency.setTargetAtTime(hz(33 + (i === 2 ? 12 : 0) + 7 * heat), now, 0.5));
      this.roar.f.frequency.setTargetAtTime(150 + 1800 * heat, now, 0.4);
      this.roar.g.gain.setTargetAtTime(0.03 + 0.08 * heat + Math.min(0.15, tiltSpeed * 0.03), now, 0.15);
      this.beat -= dt;
      if (this.beat <= 0) {
        this.beat = st.longWait ? 0.45 : 1.3 - 0.85 * heat;
        const k = s.track(s.a.createOscillator()), kg = s.out(0.1);
        k.frequency.setValueAtTime(70, now); k.frequency.exponentialRampToValueAtTime(38, now + 0.25);
        kg.gain.setValueAtTime(0.0001, now); kg.gain.linearRampToValueAtTime(0.22 + 0.15 * heat, now + 0.01); kg.gain.exponentialRampToValueAtTime(0.0001, now + 0.35);
        k.connect(kg); k.start(now); k.stop(now + 0.4);
        if (heat > 0.25) this.ctx.haptic(5);
      }
    }
  }

  dispose(): void {
    this.s?.dispose();
    this.g?.dispose();
  }
}

const entry: SampleEntry = { id: "claude-forge", story: "forge", create: () => new Forge() };
export default entry;
