/**
 * @purpose The Sky (docs/plans/PLAN_PURCHASE_CELEBRATION.md): thousands of stars leave their places and gather into the name; a finger combs through them, a tap scatters them, a lean slides the whole sky. Then a supernova, and they fall back into place as LEGENDARY. A pack is one comet for each Hy, which become the number.
 * @subsystem membership
 */
import { clamp, smooth } from "@/components/ai-picture/show/math";
import { NOISE, program, SCREEN_VS } from "./gl";
import { breakName, FACE } from "./lettering";
import { passed, type Scene, type SceneContext } from "./scene";

const GATHER = 1.6;

/** `n` places inside the lettering, evenly spread, in story units with `y` as its middle. */
function placesIn(lines: string[], width: number, tallest: number, y: number, n: number): Float32Array {
  const S = 420, c = document.createElement("canvas"), g = c.getContext("2d", { willReadFrequently: true })!;
  g.font = `700 100px ${FACE}, sans-serif`;
  const sizes = lines.map((l) => Math.min((width / g.measureText(l).width) * 100, tallest / 0.81)), high = sizes.reduce((s, x) => s + x * 0.81 + 0.045, 0);
  c.width = S; c.height = Math.ceil(high * S) + 8; g.fillStyle = "#fff"; g.textAlign = "center";
  let at = 0;
  lines.forEach((l, i) => { at += sizes[i]! * 0.81; g.font = `700 ${sizes[i]! * S}px ${FACE}, sans-serif`; g.fillText(l, S / 2, at * S + 2); at += 0.045; });
  const a = g.getImageData(0, 0, c.width, c.height).data, inside: number[] = [];
  for (let i = 0; i < c.width * c.height; i++) if (a[i * 4 + 3]! > 120) inside.push(i);
  const out = new Float32Array(n * 2), step = inside.length / n;
  for (let i = 0; i < n; i++) { const k = inside[Math.floor((i + Math.random()) * step)] ?? 0; out[i * 2] = ((k % c.width) + Math.random()) / S - 0.5; out[i * 2 + 1] = y + high / 2 - (Math.floor(k / c.width) + Math.random()) / S; }
  return out;
}

export function sky(c: SceneContext): Scene {
  const { gl, purchase, sound } = c, L = purchase.legendary, N = c.light() ? 3200 : 8000, half0 = c.half();
  const first = L ? placesIn(breakName(c.name), 0.9, 0.42, 0.02, N) : placesIn([String(purchase.hy)], 0.6, 0.4, 0.1, N);
  // At the finale: the name above, the new word burning below it.
  const split = Math.floor(N * (L ? 0.46 : 0.36)), last = new Float32Array(N * 2);
  if (L) { last.set(placesIn(breakName(c.name), 0.74, 0.28, 0.27, split)); last.set(placesIn(["LEGENDARY"], 0.92, 0.4, -0.16, N - split), split * 2); }
  else {
    last.set(first);
    // The outer stars draw the six sides of the coin around the number.
    for (let i = 0; i < split; i++) { const s = Math.floor(Math.random() * 6), k = Math.random(), r = 0.43 + (i % 3) * 0.006, p = (q: number) => [Math.sin((q * Math.PI) / 3) * r, 0.1 + Math.cos((q * Math.PI) / 3) * r] as const, [ax, ay] = p(s), [bx, by] = p(s + 1); last[i * 2] = ax + (bx - ax) * k; last[i * 2 + 1] = ay + (by - ay) * k; }
    // The number keeps an even share of the rest.
    last.set(placesIn([String(purchase.hy)], 0.6, 0.4, 0.1, N - split), split * 2);
  }
  const x = new Float32Array(N), y = new Float32Array(N), vx = new Float32Array(N), vy = new Float32Array(N), home = new Float32Array(N * 2), rnd = new Float32Array(N), look = new Float32Array(N * 4);
  for (let i = 0; i < N; i++) { x[i] = home[i * 2] = (Math.random() * 2 - 1) * half0[0] * 1.15; y[i] = home[i * 2 + 1] = (Math.random() * 2 - 1) * half0[1] * 1.1; rnd[i] = Math.random(); }
  // Comets carry the amount in: one for each Hy, however many.
  const comets = L ? 0 : Math.min(purchase.hy, N);
  if (!L) for (let i = 0; i < comets; i++) { x[i] = half0[0] * (0.2 + Math.random() * 1.6); y[i] = half0[1] * (1.1 + Math.random() * 0.5); }

  const back = program(gl, SCREEN_VS, `in vec2 p; out vec4 o; uniform vec2 uHalf,uLean; uniform float uT,uNova,uGlow; ${NOISE}
void main(){ vec2 q=p+uLean*.12; float a=fbm(q*2.1+vec2(uT*.02,0.)), b=fbm(q*3.4-vec2(0.,uT*.03)+a*1.6);
  vec3 c=vec3(.012,.012,.02)+vec3(.24,.075,.02)*pow(b,3.)*1.5+vec3(.03,.09,.16)*pow(a,3.)*1.2;
  c+=vec3(1.,.4,.12)*uGlow*exp(-dot(p*vec2(1.2,1.9),p*vec2(1.2,1.9))*3.)*.16;
  float r=length(p); if(uNova>0.){ c+=vec3(1.,.7,.42)*exp(-r*r*(3.+uNova*26.))*exp(-uNova*2.6)*1.7+vec3(.45,.75,1.)*exp(-pow((r-uNova*1.5)*9.,2.))*exp(-uNova*2.)*.8+vec3(1.,.5,.18)*exp(-pow((r-uNova*1.15)*7.,2.))*exp(-uNova*1.7)*.8; }
  o=vec4(c+(hash(p*431.+uT)-.5)*.014,1.); }`);
  const pr = program(gl, `in vec4 aS; uniform vec2 uHalf; uniform float uPx; out float br; out float hot;
void main(){ gl_Position=vec4(aS.xy/uHalf,0.,1.); br=aS.z; hot=aS.w; gl_PointSize=uPx*(1.5+2.6*clamp(aS.z,0.,2.5)); }`, `in float br; in float hot; out vec4 o;
void main(){ vec2 q=gl_PointCoord*2.-1.; float a=exp(-4.5*dot(q,q))-.011; if(a<=0.) discard; vec3 c=hot<0.? mix(vec3(.96,.95,.92),vec3(.55,.8,1.),-hot) : mix(vec3(1.,.9,.76),vec3(1.,.36,.07),hot); o=vec4(c*a*br,0.); }`);
  const vao = gl.createVertexArray(), buf = gl.createBuffer(); gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, look.byteLength, gl.DYNAMIC_DRAW);
  const at = pr.attr("aS"); gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, 4, gl.FLOAT, false, 0, 0); gl.bindVertexArray(null);
  let lean: [number, number] = [0, 0];

  return {
    frame(m) {
      const { t, after, input } = m, dt = Math.min(m.dt, 0.04), half = c.half();
      const k0 = 1 - Math.exp(-dt * 6); lean = [lean[0] + (input.tilt.x - lean[0]) * k0, lean[1] + (-input.tilt.y - lean[1]) * k0];
      if (L && passed(m, GATHER)) sound.rise(1.8);
      if (L && passed(m, GATHER + 1.6)) { sound.boom(0.7); c.haptic(20); }
      if (L && passed(m, 5.2)) sound.rise(1.8);
      if (!L && passed(m, 0.2)) sound.rise(1.6);
      if (m.finale) {
        sound.boom(L ? 1.5 : 0.8); sound.brass(L); c.haptic(L ? [100, 40, 160] : 35); c.shake(L ? 0.9 : 0.3); if (L) c.flash(0.7);
        for (let i = 0; i < N; i++) { const a = Math.atan2(y[i]!, x[i]!) + (rnd[i]! - 0.5) * 1.4, s = (L ? 3.4 : 1.1) * (0.25 + Math.random()); vx[i] = vx[i]! + Math.cos(a) * s; vy[i] = vy[i]! + Math.sin(a) * s; }
      }
      for (const [px, py] of m.taps) {
        sound.boom(0.4); c.haptic(12);
        for (let i = 0; i < N; i++) { const dx = x[i]! - px, dy = y[i]! - py, d = Math.hypot(dx, dy) + 0.01; if (d < 0.4) { const s = (1 - d / 0.4) * 2.6; vx[i] = vx[i]! + (dx / d) * s; vy[i] = vy[i]! + (dy / d) * s; } }
      }
      const hands = input.pointers.map((q) => [(q.x - 0.5) * 2 * half[0], (0.5 - q.y) * 2 * half[1], q.vx * 2 * half[0], -q.vy * 2 * half[1]] as const);
      const goal = after === null ? first : last;
      for (let i = 0; i < N; i++) {
        const r = rnd[i]!;
        // Each leaves its place at its own moment, so the name condenses out of the sky.
        const pull = after === null ? smooth((t - (L ? GATHER + r * 1.1 : 0.15 + r * 1.3)) / 0.7) : smooth((after - (L ? 0.3 : 0.12) - r * 0.35) / 0.5);
        const free = 1 - pull, sway = 1 + 2.5 * r * free;
        const hx = home[i * 2]! + lean[0] * 0.16 * sway + Math.sin(t * 0.5 + r * 40) * 0.01, hy = home[i * 2 + 1]! + lean[1] * 0.16 * sway;
        const gx = goal[i * 2]! + lean[0] * 0.07, gy = goal[i * 2 + 1]! + lean[1] * 0.07;
        const tx = after === null ? hx * free + gx * pull : gx, ty = after === null ? hy * free + gy * pull : gy, dx = tx - x[i]!, dy = ty - y[i]!;
        const stiff = after === null ? 14 + 62 * pull : 70 * pull, swirl = pull * free * 60;
        let ax = dx * stiff - dy * swirl, ay = dy * stiff + dx * swirl;
        for (const [fx, fy, fvx, fvy] of hands) { const ex = x[i]! - fx, ey = y[i]! - fy, d2 = ex * ex + ey * ey; if (d2 < 0.03) { const s = (1 - d2 / 0.03) * 26; ax += (fvx * 0.8 + ex * 14) * s; ay += (fvy * 0.8 + ey * 14) * s; } }
        const damp = Math.exp(-dt * (after !== null && pull < 0.02 ? 1.6 : 9.5));
        vx[i] = (vx[i]! + ax * dt) * damp; vy[i] = (vy[i]! + ay * dt) * damp; x[i] = x[i]! + vx[i]! * dt; y[i] = y[i]! + vy[i]! * dt;
        const speed = Math.min(1.5, Math.hypot(vx[i]!, vy[i]!)), twinkle = 0.7 + 0.3 * Math.sin(t * (2 + r * 5) + r * 90), lit = L ? i >= split : i < split, came = i < comets && after === null;
        look[i * 4] = x[i]!; look[i * 4 + 1] = y[i]!;
        look[i * 4 + 2] = ((0.16 + 0.9 * r * r * r) * free + (1.15 + 0.75 * r) * pull) * twinkle + speed * 0.25 + (came ? 1.1 * free : 0) + (after !== null ? 1.1 * Math.exp(-after * 2.2) + (lit ? 0.05 : 0.15) : 0);
        look[i * 4 + 3] = after !== null && lit ? 0.75 + 0.25 * r : came ? 0.8 : r < 0.25 ? -r * 4 : Math.min(0.5, speed * 0.4);
      }
      gl.disable(gl.DEPTH_TEST);
      back.use(); gl.uniform2f(back.u("uHalf"), ...half); gl.uniform2f(back.u("uLean"), ...lean); gl.uniform1f(back.u("uT"), t); gl.uniform1f(back.u("uNova"), after === null ? 0 : after + 0.001); gl.uniform1f(back.u("uGlow"), after === null ? smooth((t - GATHER) / 2) : 1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      pr.use(); gl.uniform2f(pr.u("uHalf"), ...half); gl.uniform1f(pr.u("uPx"), Math.max(1, gl.drawingBufferWidth / (half[0] * 2) / 390) * (c.light() ? 1.5 : 1));
      gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, look); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
      gl.drawArrays(gl.POINTS, 0, N); gl.disable(gl.BLEND); gl.bindVertexArray(null);
      if (gl.canvas instanceof HTMLCanvasElement) gl.canvas.dataset["at"] = lean[0].toFixed(2);
    },
    dispose() { back.dispose(); pr.dispose(); gl.deleteBuffer(buf); gl.deleteVertexArray(vao); },
  };
}
