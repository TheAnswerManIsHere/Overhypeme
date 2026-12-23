/**
 * @purpose The Reaction (docs/plans/PLAN_PURCHASE_CELEBRATION.md): one six-sided coin for each Hy bought pours in, slides with a lean and flies from a finger. For Legendary they fuse and detonate into the name; for a pack they land while the count runs to the exact amount.
 * @subsystem membership
 */
import { clamp, smooth } from "@/components/ai-picture/show/math";
import { createPile } from "./coins";
import { createSparks, NOISE, program, SCREEN_VS } from "./gl";
import { breakName, FACE, letter } from "./lettering";
import { createMarquee, type Word } from "./marquee";
import { passed, type Scene, type SceneContext } from "./scene";

const PULL = 3.8;

/** A six-sided prism: 18 numbers a triangle, place then normal. */
function prism(): Float32Array {
  const v: number[] = [], at = (i: number) => [Math.sin((i * Math.PI) / 3), Math.cos((i * Math.PI) / 3)] as const, D = 0.17;
  for (let i = 0; i < 6; i++) {
    const [ax, ay] = at(i), [bx, by] = at(i + 1), m = Math.hypot(ax + bx, ay + by), nx = (ax + bx) / m, ny = (ay + by) / m;
    for (const z of [D, -D]) v.push(0, 0, z, 0, 0, Math.sign(z), ax, ay, z, 0, 0, Math.sign(z), bx, by, z, 0, 0, Math.sign(z));
    for (const [x, y, z] of [[ax, ay, D], [ax, ay, -D], [bx, by, D], [bx, by, D], [ax, ay, -D], [bx, by, -D]] as const) v.push(x, y, z, nx, ny, 0);
  }
  return new Float32Array(v);
}

export function reaction(c: SceneContext): Scene {
  const { gl, purchase, sound } = c, L = purchase.legendary, n = purchase.hy;
  const pile = createPile(n, c.half()), sparks = createSparks(gl, c.light() ? 240 : 560);
  const face = document.createElement("canvas"); face.width = face.height = 128;
  const g = face.getContext("2d")!; g.fillStyle = "#fff"; g.font = `700 78px ${FACE}, sans-serif`; g.textAlign = "center"; g.fillText("Hy", 64, 92);
  const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, face); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);

  const back = program(gl, SCREEN_VS, `in vec2 p; out vec4 o; uniform vec2 uHalf; uniform float uCore,uT; ${NOISE}
void main(){ float r=length(p); vec2 way=p/max(r,.001); vec3 c=vec3(.055,.05,.05)*(1.-.5*length(p/uHalf)*.7)+vec3(.09,.028,.006)*exp(-pow((p.y+uHalf.y)*1.5,2.));
  float arc=pow(1.-abs(fbm(way*2.6+vec2(uT*1.3, r*5.-uT*3.))*2.-1.),9.); float k=uCore*uCore;
  c+=vec3(1.,.42,.1)*(exp(-r*(9.-4.*uCore))*k*1.7+arc*k*.9*exp(-r*3.2))+vec3(1.,.9,.75)*exp(-r*r*(260.-170.*uCore))*k*1.8;
  o=vec4(c+(hash(p*431.+uT)-.5)*.015,1.); }`);
  const pr = program(gl, `
in vec3 aP, aN; in vec4 aI, aJ; uniform vec2 uHalf; uniform float uR; out vec3 nn; out vec2 f; out vec3 w; out float heat;
vec3 rot(vec3 v, vec3 k, float a){ return v*cos(a)+cross(k,v)*sin(a)+k*dot(k,v)*(1.-cos(a)); }
void main(){ float c=cos(aI.z), s=sin(aI.z); vec3 v=vec3(aP.x*c-aP.y*s,aP.x*s+aP.y*c,aP.z), m=vec3(aN.x*c-aN.y*s,aN.x*s+aN.y*c,aN.z);
  vec3 k=vec3(cos(aJ.x),sin(aJ.x),0.); v=rot(v,k,aI.w); m=rot(m,k,aI.w); nn=m; f=vec2(aP.x*sign(aN.z+.0001),aP.y); heat=aJ.z; if(abs(aN.z)<.5) f=vec2(9.);
  v*=aJ.w; w=vec3(aI.xy+v.xy*uR, v.z*uR); gl_Position=vec4(w.xy/uHalf, clamp(-v.z*.004+aJ.y,-1.,1.), 1.); }`, `
in vec3 nn; in vec2 f; in vec3 w; in float heat; out vec4 o; uniform sampler2D uHy; uniform vec2 uKey;
float hex(vec2 q){ q=abs(q); return max(dot(q,vec2(.866025,.5)),q.x); }
void main(){ vec3 n=normalize(nn), l=normalize(vec3(uKey-w.xy,.8)); float d=max(dot(n,l),0.), s=pow(max(dot(reflect(-l,n),vec3(0,0,1)),0.),18.);
  vec3 b=mix(vec3(1.,.31,.08), vec3(1.,.63,.2), clamp(.5+(f.x<5.?f.y*.45-f.x*.3:-.6),0.,1.)); 
  if(f.x<5.){ float h=hex(f.yx); b*=1.-.5*smoothstep(.70,.72,h)*(1.-smoothstep(.76,.78,h)); b=mix(b, vec3(.13,.05,.02), texture(uHy,f*.62+.5).a*.92); } else b*=.55;
  vec3 c=b*(.24+.95*d)+vec3(1.,.86,.66)*s*.55; c+=vec3(1.,.34,.07)*heat*(.35+.45*d)+vec3(1.,.8,.5)*heat*heat*heat*.35; o=vec4(c,1.); }`);
  const mesh = prism(), vao = gl.createVertexArray(), vb = gl.createBuffer(), ib = gl.createBuffer(), inst = new Float32Array(n * 8);
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, mesh, gl.STATIC_DRAW);
  for (const [k, at] of [["aP", 0], ["aN", 12]] as const) { const a = pr.attr(k); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 3, gl.FLOAT, false, 24, at); }
  gl.bindBuffer(gl.ARRAY_BUFFER, ib); gl.bufferData(gl.ARRAY_BUFFER, inst.byteLength, gl.DYNAMIC_DRAW);
  for (const [k, at] of [["aI", 0], ["aJ", 16]] as const) { const a = pr.attr(k); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 4, gl.FLOAT, false, 32, at); gl.vertexAttribDivisor(a, 1); }
  gl.bindVertexArray(null);

  const px = c.light() ? 480 : 860, marquee = L ? createMarquee(gl) : null;
  const words: [Word, Word] | null = L ? [{ art: letter(gl, breakName(c.name), 0.86, 0.42, px), at: [0, 0, 1], on: 0, burn: 0 }, { art: letter(gl, ["LEGENDARY"], 0.9, 0.4, px), at: [0, 0, 1], on: 0, burn: 1 }] : null;
  let lamp: [number, number] = [0, 0];

  return {
    frame(m) {
      const { t, dt, after, input } = m, half = c.half();
      const fill = L ? 2 : 1.7;
      pile.pour(Math.ceil(n * clamp((t + 0.02) / fill)), half);
      const pull = L && after === null ? smooth((t - PULL) / 1.4) : 0;
      const hand = input.pointers.map((q) => ({ x: (q.x - 0.5) * 2 * half[0], y: (0.5 - q.y) * 2 * half[1], vx: q.vx * 2 * half[0], vy: -q.vy * 2 * half[1] }));
      const tilted = input.tiltLive ? Math.max(-1.3, Math.min(1.3, input.tilt.x)) : 0;
      const hit = pile.step(Math.min(dt, 0.034), half, [tilted * 15, -13 + (input.tiltLive ? Math.max(0, -input.tilt.y) * 14 : 0) + input.shake * 40], hand, pull);
      if (hit > 1) sound.knock(Math.min(1, hit / 7));
      for (const [x, y] of m.taps) {
        sparks.burst(x, y, 24, 0.9); c.haptic(12);
        if (after === null || !L) for (const k of pile.coins) { const dx = k.x - x, dy = k.y - y, d = Math.hypot(dx, dy) + 0.02; if (d < 0.42) { const p = (1 - d / 0.42) * 4.2; k.vx += (dx / d) * p; k.vy += (dy / d) * p + p * 0.5; k.tipV += p * 5; } }
      }
      if (L && passed(m, PULL + 0.9)) sound.rise(2);
      if (!L) { c.title(`+${after === null ? Math.min(n - 1, Math.floor((n * pile.poured) / n)) : n}`, "count"); }
      if (m.finale) {
        sound.boom(L ? 1.5 : 0.6); sound.brass(L); c.haptic(L ? [100, 40, 160] : 30); c.shake(L ? 1 : 0.3);
        if (L) { c.flash(0.85); pile.blast(3.6); sparks.burst(0, 0, 520, 3.4, { life: 1.6 }); } else sparks.burst(0, half[1] * 0.35, 110, 1.5);
      }
      gl.disable(gl.DEPTH_TEST);
      if (after !== null && marquee && words) {
        const settle = 1 + 0.9 * Math.pow(1 - clamp(after / 0.22), 2);
        const [a, b] = words; a.on = clamp(after / 0.12); a.at = [0, 0.02 + a.art.half[1] * 0.85, 0.85 * settle]; b.on = clamp(after / 0.05); b.at = [0, -0.2, settle];
        const f = hand[0], want: [number, number] = f ? [f.x, f.y] : [0.35 * Math.sin(t * 1.3) + input.tilt.x * 0.5, 0.05 - input.tilt.y * 0.5], k = 1 - Math.exp(-dt * 8);
        lamp = [lamp[0] + (want[0] - lamp[0]) * k, lamp[1] + (want[1] - lamp[1]) * k];
        marquee.draw({ half, words, lamp, power: 1.25 + 1.9 * Math.exp(-after * 2), ring: after, bloom: 0.8 * Math.exp(-after * 3.5), t, light: c.light() });
      } else {
        back.use(); gl.uniform2f(back.u("uHalf"), ...half); gl.uniform1f(back.u("uT"), t); gl.uniform1f(back.u("uCore"), L ? smooth((t - PULL - 0.3) / 2.2) : 0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      pile.coins.forEach((k, i) => inst.set([k.x, k.y, k.turn, k.tip, k.axis, 0.9 - (1.7 * i) / n, pull * pull * Math.exp(-6 * (k.x * k.x + k.y * k.y)), 1 - 0.82 * pull * smooth((m.t - PULL - 0.9) / 1.6)], i * 8));
      pr.use(); gl.uniform2f(pr.u("uHalf"), ...half); gl.uniform1f(pr.u("uR"), pile.r); gl.uniform2f(pr.u("uKey"), -0.3 + input.tilt.x * 0.8, 0.8 - input.tilt.y * 0.8);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(pr.u("uHy"), 0);
      gl.enable(gl.DEPTH_TEST); gl.clear(gl.DEPTH_BUFFER_BIT); gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, ib); gl.bufferSubData(gl.ARRAY_BUFFER, 0, inst, 0, pile.coins.length * 8);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, mesh.length / 6, pile.coins.length); gl.bindVertexArray(null); gl.disable(gl.DEPTH_TEST);
      sparks.draw(dt, half, [tilted, -0.9]);
      if (gl.canvas instanceof HTMLCanvasElement) { gl.canvas.dataset["coins"] = String(pile.poured); gl.canvas.dataset["at"] = (pile.coins.reduce((s, k) => s + k.x, 0) / Math.max(1, pile.coins.length)).toFixed(2); }
    },
    dispose() { pr.dispose(); back.dispose(); marquee?.dispose(); sparks.dispose(); gl.deleteTexture(tex); gl.deleteBuffer(vb); gl.deleteBuffer(ib); gl.deleteVertexArray(vao); },
  };
}
