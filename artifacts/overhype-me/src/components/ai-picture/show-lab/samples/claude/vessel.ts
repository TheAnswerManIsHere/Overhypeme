/**
 * @purpose Claude's "vessel fills" sample for the drawing show lab (prototype phase, #2046): luminous molten-gold liquid rises up a graduated glass with progress, each quarter mark lighting and chiming as it passes; tilt side to side to slosh it hard, tip it back to make it fizz and forward to roll a swell; tap to splash a crown of drops, drag for wakes, hold to blow a bubble. Its level follows progress only; past the typical wait it keeps building on its own clock (a rising boil, geysers). A marimba score quickens as it fills, and at the reveal the liquid surges up and turns clear as glass over the picture. PROTOTYPE.
 * @subsystem visual-pipeline
 */
import type { FrameState, LabContext, QualityLevel, Sample, SampleEntry } from "../../types";
import { GL, type Prog } from "./gl";
import { Synth, hz } from "./synth";
import { coverScale, smooth } from "./shared";

const COLS = 96;
const MAX_BUBBLES = 40;
const MAX_DROPS = 12;

const DISPLAY = `#version 300 es
precision highp float;
in vec2 vUv; out vec4 o;
uniform sampler2D uSurface, uPicture;
uniform vec2 uCover;
uniform float uAspect, uTime, uReveal, uHeat, uAccent, uClear;
uniform vec4 uBubbles[${MAX_BUBBLES}];
uniform vec3 uDrops[${MAX_DROPS}];
uniform vec3 uTint;
uniform float uLevel, uMarkGlow[3];
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1,0)), f.x), mix(hash(i + vec2(0,1)), hash(i + vec2(1,1)), f.x), f.y); }
// Caustics: bright thin lines where two drifting noise fields cross their midpoint.
float caustic(vec2 p, float t){
  float a = vnoise(p * 7.0 + vec2(t * 0.6, t * 0.4));
  float b = vnoise(p * 9.0 - vec2(t * 0.5, -t * 0.7) + 3.1);
  float c = abs(a - b);
  return pow(1.0 - smoothstep(0.0, 0.12, c), 3.0);
}
void main(){
  vec2 uv = vUv;
  float surf = texture(uSurface, vec2(uv.x, 0.5)).r;      // surface height, 0–1 up the frame
  float slope = (texture(uSurface, vec2(uv.x + 0.01, 0.5)).r - texture(uSurface, vec2(uv.x - 0.01, 0.5)).r) * 40.0;
  float depth = surf - uv.y;                                 // >0: inside the liquid
  vec2 pu = (uv - 0.5) * uCover + 0.5;
  // Above the liquid: the dark glass with drifting embers.
  vec3 above = vec3(0.012, 0.01, 0.012) + vec3(0.06, 0.03, 0.01) * smoothstep(0.6, 0.0, abs(uv.x - 0.5)) * 0.4;
  vec2 eg = uv * vec2(40.0, 70.0) + vec2(0.0, -uTime * 2.0);
  float ember = step(0.985, hash(floor(eg))) * smoothstep(0.35, 0.0, length(fract(eg) - 0.5));
  above += vec3(1.0, 0.5, 0.15) * ember * 1.2;
  above += vec3(1.0, 0.45, 0.08) * exp(-max(0.0, -depth) * 18.0) * 0.35;
  // The liquid: deep amber below, molten gold near the surface, caustics and heat.
  float d = clamp(depth / max(surf, 0.05), 0.0, 1.0);
  vec3 deep = mix(vec3(0.4, 0.06, 0.0), vec3(0.3, 0.03, 0.12), uAccent * 0.4);
  vec3 shallow = mix(vec3(1.0, 0.45, 0.04), vec3(1.0, 0.72, 0.25), uHeat);
  vec3 liquid = mix(shallow, deep, pow(d, 0.6));
  vec2 cp = vec2(uv.x * uAspect, uv.y) + vec2(slope * 0.01, 0.0);
  liquid += vec3(1.0, 0.75, 0.35) * caustic(cp, uTime) * (0.45 + 0.5 * uHeat) * (1.0 - d * 0.6);
  liquid += vec3(0.2, 0.8, 1.0) * caustic(cp * 1.3 + 7.0, uTime * 1.2) * uAccent * 0.6;
  // Bubbles: bright rims, a highlight, rising.
  for (int i = 0; i < ${MAX_BUBBLES}; i++){
    vec4 b = uBubbles[i];
    if (b.z <= 0.0) continue;
    vec2 q = (uv - b.xy); q.x *= uAspect;
    float r = length(q);
    float rim = smoothstep(b.z, b.z * 0.75, r) * smoothstep(b.z * 0.55, b.z * 0.9, r);
    float hi = smoothstep(b.z * 0.35, 0.0, length(q - vec2(-0.35, 0.35) * b.z));
    liquid += vec3(1.0, 0.9, 0.7) * (rim * 0.8 + hi * 0.7) * b.w;
  }
  // The surface line: a bright meniscus.
  float line = exp(-pow(depth * 220.0, 2.0));
  float inside = smoothstep(-0.002, 0.002, depth);
  vec3 col = mix(above, liquid, inside) + vec3(1.0, 0.85, 0.55) * line * (0.9 + 0.4 * abs(slope));
  // Falling drops.
  for (int i = 0; i < ${MAX_DROPS}; i++){
    vec3 dr = uDrops[i];
    if (dr.z <= 0.0) continue;
    vec2 q = uv - dr.xy; q.x *= uAspect; q.y *= 0.6;
    col += vec3(1.0, 0.7, 0.3) * smoothstep(dr.z, 0.0, length(q));
  }
  // The glass is graduated: quarter marks on both walls and a faint line across, each lighting
  // once the liquid passes it, so how full it is reads at a glance.
  for (int i = 0; i < 3; i++){
    float my = 0.06 + 0.84 * (float(i + 1) * 0.25);
    float passed = step(my, uLevel);
    float tick = exp(-pow((uv.y - my) * 260.0, 2.0)) * (smoothstep(0.16, 0.02, uv.x) + smoothstep(0.84, 0.98, uv.x));
    float dash = exp(-pow((uv.y - my) * 400.0, 2.0)) * step(0.5, fract(uv.x * 18.0)) * 0.25;
    vec3 markCol = mix(vec3(0.35, 0.3, 0.28), vec3(1.0, 0.9, 0.6), passed);
    col += markCol * (tick * (0.6 + 0.9 * passed) + dash * (1.0 - inside * 0.6)) + vec3(0.4, 0.9, 1.0) * uMarkGlow[i] * (tick * 2.0 + exp(-pow((uv.y - my) * 60.0, 2.0)) * 0.5);
  }
  // The vessel's glass: a soft edge reflection.
  col += vec3(0.9, 0.7, 0.5) * 0.06 * (smoothstep(0.06, 0.0, uv.x) + smoothstep(0.94, 1.0, uv.x));
  col = 1.0 - exp(-col * 1.1);
  // The reveal: the liquid turns clear as glass over the picture, refracting it until it stills.
  vec2 bend = vec2(slope * 0.02, sin(uv.x * 30.0 + uTime * 4.0) * 0.004) * (1.0 - uClear) * inside;
  vec3 pic = texture(uPicture, pu + bend).rgb;
  vec3 glass = pic * mix(uTint * 1.3, vec3(1.0), uClear) + vec3(1.0, 0.85, 0.55) * line * (1.0 - uClear);
  col = mix(col, glass, smoothstep(0.0, 1.0, uReveal * 1.6 - (1.0 - inside) * 0.6));
  o = vec4(col, 1.0);
}`;

interface Bubble { x: number; y: number; r: number; vy: number; wob: number; life: number; big?: boolean }
interface Drop { x: number; y: number; vy: number; r: number }

class Vessel implements Sample {
  private g!: GL;
  private display!: Prog;
  private surfTex!: WebGLTexture;
  private picTex!: WebGLTexture;
  private ctx!: LabContext;
  private aspect = 9 / 16;
  private cover: [number, number] = [1, 1];
  private h = new Float32Array(COLS);
  private v = new Float32Array(COLS);
  private surface = new Float32Array(COLS);
  private bubbles: Bubble[] = [];
  private drops: Drop[] = [];
  private bubbleU = new Float32Array(MAX_BUBBLES * 4);
  private dropU = new Float32Array(MAX_DROPS * 3);
  private budget = 1;
  private tiltLevel = { x: 0 };
  private prevTilt = { x: 0, y: 0 };
  private accent = 0;
  private blowing: { id: number; b: Bubble } | null = null;
  private winked = new Set<string>();
  private revealed = false;
  private surge = 0;
  private energy = 0;
  /** Quarter marks passed so far, and each mark's fading glow from the moment it was passed. */
  private marksPassed = 0;
  private markGlow = new Float32Array(3);
  private geyser = 0;
  // Sound
  private s!: Synth;
  private slosh!: { f: BiquadFilterNode; g: GainNode };
  private hum!: { g: GainNode; f: BiquadFilterNode };
  private arp = 0;
  private arpStep = 0;

  init(ctx: LabContext): void {
    this.ctx = ctx;
    this.g = new GL(ctx.canvas);
    this.display = this.g.program(DISPLAY);
    this.picTex = this.g.texture(ctx.picture.image);
    const gl = this.g.gl;
    this.surfTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.surfTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, COLS, 1, 0, gl.RED, gl.FLOAT, this.surface);
    const s = (this.s = new Synth(ctx.audio, ctx.out, 1.8));
    const sf = s.a.createBiquadFilter(); sf.type = "lowpass"; sf.frequency.value = 600; sf.Q.value = 3;
    const sg = s.out(0.3); sg.gain.value = 0;
    const n = s.noise(); n.connect(sf).connect(sg); n.start();
    this.slosh = { f: sf, g: sg };
    // A warm glassy hum that brightens as the vessel fills.
    const hf = s.a.createBiquadFilter(); hf.type = "lowpass"; hf.frequency.value = 400;
    const hg = s.out(0.6); hg.gain.value = 0.12;
    hf.connect(hg);
    for (const m of [45, 52, 57]) { const o = s.track(s.a.createOscillator()); o.type = "triangle"; o.frequency.value = hz(m); o.connect(hf); o.start(); }
    this.hum = { g: hg, f: hf };
  }

  resize(w: number, h: number, scale: number): void {
    const c = this.ctx.canvas;
    c.width = Math.max(1, Math.round(w * scale)); c.height = Math.max(1, Math.round(h * scale));
    this.aspect = w / Math.max(1, h);
    this.cover = coverScale(540 / 960, this.aspect);
  }

  setQuality(level: QualityLevel): void {
    this.budget = level === 0 ? 1 : level === 1 ? 0.6 : 0.35;
  }

  private wink(key: string, text: string) {
    if (this.winked.has(key)) return;
    this.winked.add(key);
    this.ctx.wink(text);
  }

  private bloop(r: number, gain = 0.1) {
    const s = this.s, now = s.now, f0 = 900 - Math.min(700, r * 9000);
    const o = s.track(s.a.createOscillator()), g = s.out(0.4);
    o.type = "sine"; o.frequency.setValueAtTime(f0, now); o.frequency.exponentialRampToValueAtTime(f0 * 1.9, now + 0.09);
    g.gain.setValueAtTime(0.0001, now); g.gain.linearRampToValueAtTime(gain, now + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
    o.connect(g); o.start(now); o.stop(now + 0.2);
  }

  private plink(x: number) {
    const scale = [72, 74, 76, 79, 81, 84, 86, 88];
    this.s.note(hz(scale[Math.min(scale.length - 1, Math.floor(x * scale.length))]!), { type: "sine", gain: 0.09, decay: 0.5, send: 0.5, fm: 0.4 });
  }

  /** Push the surface at column fraction x. */
  private poke(x: number, impulse: number, width = 3) {
    const c = Math.round(x * (COLS - 1));
    for (let k = -width; k <= width; k++) {
      const i = c + k;
      if (i < 0 || i >= COLS) continue;
      this.v[i]! += impulse * Math.exp(-(k * k) / (width * 0.8 + 0.5));
    }
  }

  private spawnBubble(x: number, y: number, r: number, big = false) {
    if (this.bubbles.length >= MAX_BUBBLES * this.budget) return;
    this.bubbles.push({ x, y, r, vy: 0.04 + Math.random() * 0.05 + r * 2, wob: Math.random() * 6, life: 1, big });
  }

  frame(st: FrameState): void {
    const { g, s } = this, gl = g.gl;
    const dt = Math.max(1 / 240, st.dt);
    const p = st.progress, R = st.reveal, t = st.t;
    const inp = st.input;
    this.accent = Math.max(0, this.accent - dt * 0.7);

    // The level follows progress only: sloshing moves the surface around it, never fills it.
    this.surge = R > 0 ? Math.min(1, this.surge + dt * 1.5) : 0;
    const level = 0.06 + 0.84 * p + this.surge * 0.2;

    // Tilt: side to side, the surface leans hard and a sudden tilt starts a big slosh; tipping
    // the top back makes it fizz with bubbles, tipping it forward rolls a swell across.
    const tx = Math.max(-1.6, Math.min(1.6, inp.tilt.x)), ty = inp.tilt.y;
    const dtx = tx - this.prevTilt.x, dty = ty - this.prevTilt.y;
    this.prevTilt = { x: tx, y: ty };
    this.tiltLevel.x += (tx - this.tiltLevel.x) * (1 - Math.exp(-dt * 7));
    if (Math.abs(dtx) > 0.004) for (let i = 0; i < COLS; i++) this.v[i]! += (i / (COLS - 1) - 0.5) * dtx * 2.4;
    if (ty > 0.35 && R === 0 && Math.random() < dt * 60 * (ty - 0.25) * this.budget) this.spawnBubble(Math.random(), 0.02 + Math.random() * level * 0.6, 0.004 + Math.random() * 0.009);
    if (ty < -0.35) { const ph = t * 5; for (let i = 0; i < COLS; i++) this.v[i]! += Math.sin(i * 0.13 - ph) * (-ty - 0.25) * dt * 2.2; }
    if (Math.abs(dty) > 0.06) this.poke(0.5, dty * 0.4, 30);
    if (inp.gravity.y < -0.5 && inp.tiltLive) this.wink("upside", "Upside down and it still won't spill. Gravity asked for your autograph.");
    if (Math.abs(tx) > 1.4) this.wink("tip", "Tip it all you like. It only fills as fast as your picture does.");

    // Touch: taps splash, drags make wakes and bubbles, a long press blows a bubble.
    for (const d of inp.downs) {
      const surfaceY = 1 - d.y < level;
      if (surfaceY) {
        // A splash: the surface punches down, a crown of drops leaps up, bubbles burst out.
        this.poke(d.x, -0.9, 3);
        for (let i = 0; i < 7; i++) this.drops.push({ x: d.x + (Math.random() - 0.5) * 0.1, y: level + 0.01, vy: 0.6 + Math.random() * 0.6, r: 0.007 + Math.random() * 0.006 });
        for (let i = 0; i < 8; i++) this.spawnBubble(d.x + (Math.random() - 0.5) * 0.08, 1 - d.y, 0.006 + Math.random() * 0.014);
        this.accent = Math.max(this.accent, 0.45);
        this.bloop(0.004, 0.18); this.plink(d.x);
      } else {
        for (let i = 0; i < 3; i++) this.drops.push({ x: d.x + (i - 1) * 0.03, y: 1 - d.y + i * 0.02, vy: 0, r: 0.012 });
        this.plink(d.x);
      }
      this.ctx.haptic(10);
    }
    for (const ptr of inp.pointers) {
      const sp = Math.hypot(ptr.vx, ptr.vy);
      const py = 1 - ptr.y;
      if (this.blowing && this.blowing.id === ptr.id) {
        const b = this.blowing.b;
        b.x = ptr.x; b.y = py; b.r = Math.min(0.09, b.r + dt * 0.025); b.vy = 0;
        if (Math.random() < dt * 6) this.ctx.haptic(3);
        continue;
      }
      // A finger through the surface ploughs a wake; through the liquid it drags a churn of bubbles.
      if (sp > 0.05 && Math.abs(py - level) < 0.16) this.poke(ptr.x, (ptr.vy * 0.12 - sp * 0.05) * (1 + 0.5 * Math.sign(level - py)), 4);
      if (sp > 0.4 && py > level - 0.05 && Math.random() < dt * 25) { this.drops.push({ x: ptr.x, y: level + 0.01, vy: 0.4 + Math.random() * 0.5, r: 0.007 }); this.accent = Math.max(this.accent, 0.25); }
      if (sp > 0.25 && py < level && Math.random() < dt * 70 * this.budget) this.spawnBubble(ptr.x, py, 0.005 + Math.random() * 0.008);
    }
    if (inp.longPress && 1 - inp.longPress.y < level) {
      const ptr = inp.pointers[0];
      if (ptr) {
        const b: Bubble = { x: ptr.x, y: 1 - ptr.y, r: 0.02, vy: 0, wob: 0, life: 1, big: true };
        this.bubbles.push(b);
        this.blowing = { id: ptr.id, b };
        this.s.note(hz(60), { type: "sine", gain: 0.08, attack: 0.3, decay: 1.2, send: 0.5 });
      }
    }
    if (this.blowing && !inp.pointers.some((q) => q.id === this.blowing!.id)) {
      const b = this.blowing.b;
      b.vy = 0.08 + b.r * 1.5;
      this.blowing = null;
      if (b.r > 0.06) this.wink("bubble", "That bubble has a bigger ego than you. Almost.");
    }
    // Shake: a big slosh and a splash.
    if (inp.shake > 0.4) {
      for (let i = 0; i < COLS; i++) this.v[i]! += (Math.random() - 0.5) * inp.shake * 0.6;
      if (Math.random() < inp.shake * 0.5 && this.drops.length < MAX_DROPS) this.drops.push({ x: Math.random(), y: level + 0.02, vy: 0.5 + Math.random() * 0.5, r: 0.01 });
      if (inp.shake > 0.85) this.wink("shake", "Easy — it's a vessel, not a cocktail shaker.");
    }
    if (!inp.tiltLive && Math.abs(Math.sin(t * 0.35)) > 0.995) this.poke(0.2 + Math.random() * 0.6, 0.05, 6);

    // The wave: a damped string of columns, mean held at zero so it never adds volume.
    const steps = 3, h = this.h, v = this.v;
    for (let k = 0; k < steps; k++) {
      const sdt = dt / steps;
      for (let i = 0; i < COLS; i++) {
        const l = h[Math.max(0, i - 1)]!, r = h[Math.min(COLS - 1, i + 1)]!;
        v[i]! += ((l + r - 2 * h[i]!) * 900 - h[i]! * 3) * sdt;
        v[i]! *= 1 - 1.4 * sdt;
      }
      let mean = 0;
      for (let i = 0; i < COLS; i++) { h[i]! += v[i]! * sdt; mean += h[i]!; }
      mean /= COLS;
      for (let i = 0; i < COLS; i++) h[i]! -= mean;
    }
    let e = 0;
    for (let i = 0; i < COLS; i++) e += Math.abs(v[i]!);
    this.energy = e / COLS;
    const lean = this.tiltLevel.x * 0.24 * Math.min(1, level * 3);
    for (let i = 0; i < COLS; i++) this.surface[i] = Math.max(0.01, Math.min(0.99, level + Math.max(-0.12, Math.min(0.12, h[i]! * 0.25)) - lean * (i / (COLS - 1) - 0.5) * 2 * this.aspect + Math.sin(i * 0.3 + t * 1.5) * 0.002));

    // Quarter marks: passing one lights it, chimes, and throws a ring of light.
    for (let i = 0; i < 3; i++) this.markGlow[i] = Math.max(0, this.markGlow[i]! - dt * 0.8);
    const passedNow = R > 0 ? this.marksPassed : Math.min(3, Math.floor(p / 0.25 + 1e-6));
    while (this.marksPassed < passedNow) {
      const i = this.marksPassed++;
      this.markGlow[i] = 1; this.accent = 1;
      [76, 79, 83 + i * 2].forEach((m, k) => s.note(hz(m + i * 2), { type: "sine", gain: 0.1, decay: 1.4, send: 0.7, fm: 0.4, at: s.now + k * 0.07 }));
      this.ctx.haptic([12, 40, 12]);
      for (let k = 0; k < COLS; k++) this.v[k]! += Math.sin((k / COLS) * Math.PI * 2) * 0.25;
    }
    // Never stuck: past the typical wait the progress crawls, so the vessel keeps building on its
    // own clock — the boil thickens, the surface churns, and on the long wait geysers erupt.
    const push = smooth((t - 35) / 70);
    if (R === 0 && push > 0) for (let i = 0; i < COLS; i++) this.v[i]! += (Math.random() - 0.5) * push * dt * 1.6;
    if (st.longWait && R === 0) {
      this.geyser -= dt;
      if (this.geyser <= 0) {
        this.geyser = 3.5 + Math.random() * 2;
        const gx = 0.15 + Math.random() * 0.7;
        this.poke(gx, 0.7, 2);
        for (let i = 0; i < 6; i++) this.drops.push({ x: gx + (Math.random() - 0.5) * 0.05, y: level + 0.01, vy: 0.9 + Math.random() * 0.5, r: 0.008 });
        for (let i = 0; i < 10; i++) this.spawnBubble(gx + (Math.random() - 0.5) * 0.06, 0.03 + Math.random() * 0.2, 0.006 + Math.random() * 0.012);
        s.burst({ gain: 0.06, decay: 0.5, freq: 500, sweepTo: 2400, q: 1.2, send: 0.5 });
      }
    }
    if (R === 0 && Math.random() < dt * (2 + 8 * p + 16 * push + (st.longWait ? 10 : 0)) * this.budget) this.spawnBubble(0.1 + Math.random() * 0.8, 0.02, 0.004 + Math.random() * 0.01);
    if (p > 0.75 && R === 0 && Math.random() < dt * 0.4) this.accent = Math.max(this.accent, 0.6);
    const surfAt = (x: number) => this.surface[Math.max(0, Math.min(COLS - 1, Math.round(x * (COLS - 1))))]!;
    this.bubbles = this.bubbles.filter((b) => {
      if (this.blowing?.b === b) return true;
      b.vy = Math.min(0.5, b.vy + dt * 0.08);
      b.y += b.vy * dt; b.wob += dt * 5; b.x += Math.sin(b.wob) * 0.0008 + inp.tilt.x * dt * 0.02;
      if (b.y + b.r * 0.5 >= surfAt(b.x)) {
        this.poke(b.x, b.r * 3, 2);
        if (b.r > 0.012 || Math.random() < 0.15) this.bloop(b.r, b.big ? 0.16 : 0.05);
        if (b.big) { this.accent = 1; this.ctx.haptic([10, 30, 10]); for (let i = 0; i < 5; i++) this.drops.push({ x: b.x + (Math.random() - 0.5) * 0.06, y: surfAt(b.x) + 0.01, vy: 0.4 + Math.random() * 0.4, r: 0.008 }); }
        return false;
      }
      return true;
    });
    this.drops = this.drops.filter((d) => {
      d.vy -= dt * 1.6; d.y += d.vy * dt;
      if (d.vy < 0 && d.y <= surfAt(d.x)) { this.poke(d.x, -0.25, 2); this.plink(d.x); return false; }
      return d.y > -0.1;
    });

    // The reveal: the liquid surges to the brim, then turns clear.
    if (R > 0 && !this.revealed) {
      this.revealed = true;
      for (let i = 0; i < COLS; i++) this.v[i]! += Math.sin((i / COLS) * Math.PI * 3) * 0.5;
      const now = s.now;
      [72, 76, 79, 84, 88, 91].forEach((m, i) => s.note(hz(m), { type: "sine", gain: 0.08, decay: 2.2, send: 0.8, fm: 0.3, at: now + i * 0.06 }));
      s.burst({ gain: 0.2, decay: 1.2, freq: 300, sweepTo: 5000, q: 0.9, send: 0.7 });
      this.ctx.haptic([20, 50, 20]);
    }

    // Upload and draw.
    gl.bindTexture(gl.TEXTURE_2D, this.surfTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, COLS, 1, gl.RED, gl.FLOAT, this.surface);
    this.bubbleU.fill(0);
    this.bubbles.slice(0, MAX_BUBBLES).forEach((b, i) => { this.bubbleU.set([b.x, b.y, b.r, b.life], i * 4); });
    this.dropU.fill(0);
    if (this.drops.length > MAX_DROPS * 2) this.drops.splice(0, this.drops.length - MAX_DROPS * 2);
    this.drops.slice(-MAX_DROPS).forEach((d, i) => { this.dropU.set([d.x, d.y, d.r], i * 3); });
    const d = this.display;
    const pal = this.ctx.picture.palette[0] ?? [1, 1, 1];
    g.use(d, { uSurface: this.surfTex, uPicture: this.picTex });
    gl.uniform2f(d.u.uCover!, this.cover[0], this.cover[1]);
    gl.uniform1f(d.u.uAspect!, this.aspect); gl.uniform1f(d.u.uTime!, t);
    gl.uniform1f(d.u.uReveal!, smooth(R)); gl.uniform1f(d.u.uClear!, smooth((R - 0.4) / 0.6));
    gl.uniform1f(d.u.uHeat!, smooth(p)); gl.uniform1f(d.u.uAccent!, this.accent);
    gl.uniform4fv(d.u.uBubbles!, this.bubbleU); gl.uniform3fv(d.u.uDrops!, this.dropU);
    gl.uniform3f(d.u.uTint!, pal[0], pal[1], pal[2]);
    gl.uniform1f(d.u.uLevel!, level); gl.uniform1fv(d.u.uMarkGlow!, this.markGlow);
    g.draw(null);

    // Sound: sloshing follows the wave's energy; a marimba arpeggio quickens as it fills.
    const now = s.now;
    this.slosh.g.gain.setTargetAtTime(Math.min(0.18, this.energy * 1.2), now, 0.08);
    this.slosh.f.frequency.setTargetAtTime(300 + this.energy * 3000, now, 0.1);
    this.hum.f.frequency.setTargetAtTime(300 + 1500 * p, now, 0.5);
    if (R === 0) {
      this.arp -= dt;
      if (this.arp <= 0) {
        this.arp = st.longWait ? 0.22 : 0.6 - 0.36 * p;
        const pat = [57, 64, 69, 71, 72, 71, 69, 64];
        const m = pat[this.arpStep++ % pat.length]! + (p > 0.5 ? 12 : 0);
        s.note(hz(m), { type: "sine", gain: 0.08 + 0.04 * p, decay: 0.35, send: 0.35, fm: 0.9 });
      }
    } else {
      this.hum.g.gain.setTargetAtTime(0, now, 0.8);
    }
  }

  dispose(): void {
    this.s?.dispose();
    this.g?.dispose();
  }
}

const entry: SampleEntry = { id: "claude-vessel", story: "vessel", create: () => new Vessel() };
export default entry;
