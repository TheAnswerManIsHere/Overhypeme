/**
 * @purpose The Crowd (docs/plans/PLAN_PURCHASE_CELEBRATION.md): a full stadium at night. Phone lights come on, beams snap up, the big screen shows the name and the crowd stamps along; a tap makes it roar and sends a wave of camera flashes out. Then LEGENDARY on the screen and flames either side. A pack runs its number up the scoreboard.
 * @subsystem membership
 */
import { clamp, smooth } from "@/components/ai-picture/show/math";
import { createSparks, NOISE, program, SCREEN_VS } from "./gl";
import { breakName, FACE } from "./lettering";
import { passed, type Scene, type SceneContext } from "./scene";

const LIT = 1.5, BEAT = 0.62, W = 132, H = 88;

export function crowd(c: SceneContext): Scene {
  const { gl, purchase, sound } = c, L = purchase.legendary, name = breakName(c.name);
  // The big screen: a small canvas whose every pixel is one lamp.
  const board = document.createElement("canvas"); board.width = W; board.height = H; const g = board.getContext("2d")!;
  const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]] as const) gl.texParameteri(gl.TEXTURE_2D, k, v);
  let showing = "";
  const show = (key: string, make: () => Array<{ text: string; high: number; color: string }>) => {
    if (key === showing) return;
    showing = key; const rows = make();
    g.fillStyle = "#000"; g.fillRect(0, 0, W, H); g.textAlign = "center"; g.textBaseline = "alphabetic";
    const total = rows.reduce((s, r) => s + r.high, 0) + (rows.length - 1) * 5; let y = (H - total) / 2;
    for (const r of rows) {
      g.font = `700 100px ${FACE}, sans-serif`; const wide = g.measureText(r.text).width, size = r.high / 0.81, squeeze = Math.min(1, (W - 16) / ((wide * size) / 100));
      y += r.high; g.save(); g.translate(W / 2, y); g.scale(squeeze, 1); g.font = `700 ${size}px ${FACE}, sans-serif`; g.fillStyle = r.color; g.fillText(r.text, 0, 0); g.restore(); y += 5;
    }
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, board); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  };
  const WHITE = "#fff1de", FIRE = "#ffa35a";
  const pr = program(gl, SCREEN_VS, `in vec2 p; out vec4 o; uniform sampler2D uB; uniform vec2 uHalf; uniform vec3 uWave[3]; uniform float uT,uOn,uBoard,uBeam,uLean,uHop,uJoy,uGrow; ${NOISE}
const float CY=.27;
float seats(vec2 q, float dens, float row0){ float u=q.y; if(u<.05) return 0.; float r=log(u/.05)*11., id=floor(r)+row0, sz=u/11.*1.3; float cx=q.x/sz+hash(vec2(id,3.))*7.; vec2 cell=vec2(floor(cx),id); float h=hash(cell);
  vec2 f=vec2(fract(cx)-.5-(hash(cell+9.)-.5)*.4, fract(r)-.5); float lit=step(1.-dens*uOn, h); float dot_=exp(-dot(f,f)*34.);
  float flash=0.; for(int i=0;i<3;i++){ if(uWave[i].z<0.) continue; float d=length(vec2(p.x,p.y)-uWave[i].xy); flash+=exp(-pow((d-uWave[i].z*1.7)*8.,2.))*exp(-uWave[i].z*1.6)*step(.35,hash(cell+floor(uT*9.))); }
  float pop=step(.9965-.012*uJoy, hash(cell+floor(uT*7.)*1.7));
  return dot_*(lit*(.42+.4*sin(uT*(1.5+h*3.)+h*50.)*.5+.2*uJoy)+(flash*2.4+pop*2.)*step(.05,uOn)); }
float cap(vec2 q, vec2 a, vec2 b, float r){ vec2 e=b-a, w=q-a; return length(w-e*clamp(dot(w,e)/dot(e,e),0.,1.))-r; }
float fan(vec2 q, float w, float seed, float joy){ float cx=q.x/w+seed; float id=floor(cx), h=hash(vec2(id,seed)); vec2 f=vec2((fract(cx)-.5)*w, q.y-w*.55*uHop*(.4+.6*h)-w*.25*h); float s=w*.27;
  float d=min(length(f-vec2(0.,s*.42))-s*.78, cap(f,vec2(-s*.5,-s*2.),vec2(s*.5,-s*2.),s*1.5)); float up=.35+.65*joy*step(.3,h);
  d=min(d,cap(f,vec2(-s*1.3,-s*.9),vec2(-s*(1.5+.5*h),s*3.6*up-s*.9),s*.33)); return min(d,cap(f,vec2(s*1.3,-s*.9),vec2(s*(1.8-.6*h),s*3.9*up-s*.9),s*.33)); }
void main(){
  vec3 c=vec3(.012,.011,.016)+vec3(.05,.022,.012)*exp(-abs(p.y-.02)*3.);
  float bowl=p.x*p.x*.35; vec3 warm=vec3(1.,.83,.62), cool=vec3(.62,.82,1.);
  float s1=seats(vec2(p.x,.02-p.y+bowl),.74,0.), s2=seats(vec2(p.x+.07,p.y-.05+bowl),.5,40.)*.5; float tint=hash(floor(p*60.));
  c+=mix(warm,cool,step(.72,tint))*(s1+s2);
  for(int i=0;i<4;i++){ float k=float(i); vec2 a=vec2((k-1.5)*.42, uHalf.y+.05); float an=(k-1.5)*-.2+.34*sin(uT*(.5+.13*k)+k*2.1)+uLean*.55; vec2 d=vec2(sin(an),-cos(an)), w=p-a; float al=dot(w,d), pe=abs(dot(w,vec2(d.y,-d.x)));
    c+=mix(vec3(1.,.45,.14),vec3(1.,.84,.62),step(1.5,mod(k,3.)))*uBeam*exp(-pow(pe/(.022+al*.075),2.))*exp(-al*.62)*.34*(.6+.7*fbm(p*3.+vec2(uT*.15,uT*.1))); }
  vec2 b=(p-vec2(0.,CY))/uGrow; vec2 hb=vec2(.46,.46*${(H / W).toFixed(4)}); vec2 e=abs(b)-hb; float box_=max(e.x,e.y);
  c+=vec3(1.,.42,.14)*uBoard*exp(-max(box_,0.)*7.)*.24*(.8+.2*uHop);
  if(box_<.016){ c=mix(vec3(.05,.045,.045),vec3(.13,.1,.085),smoothstep(.016,.004,box_)); if(box_<0.){ vec2 uv=b/hb*.5+.5, gr=uv*vec2(${W}.,${H}.); vec3 l=texture(uB,uv).rgb; l*=l; vec2 f=fract(gr)-.5; float dt=smoothstep(.5,.18,length(f)); float scan=.9+.1*sin(gr.y*.7-uT*9.);
      c=vec3(.016,.013,.013)+vec3(.03,.02,.016)*dt+l*dt*1.75*uBoard*scan+l*.22*uBoard; } }
  float base=-uHalf.y; float d1=fan(vec2(p.x,p.y-base-.30),.17,3.3,uJoy), d2=fan(vec2(p.x,p.y-base-.12),.27,8.7,uJoy);
  float rim=.25+.9*uBoard; c=mix(c,vec3(.035,.022,.017)*rim,smoothstep(.003,-.003,d1)); c+=vec3(1.,.42,.13)*smoothstep(.009,0.,abs(d1+.003))*.20*rim*smoothstep(-.02,.1,p.y-base-.26)*step(d1,.004);
  c=mix(c,vec3(.010,.008,.008),smoothstep(.003,-.003,d2)); c+=vec3(1.,.42,.13)*smoothstep(.008,0.,abs(d2+.003))*.13*rim*smoothstep(-.02,.12,p.y-base-.08)*step(d2,.004);
  o=vec4(c/(1.+max(max(c.r,c.g),c.b)*.18)+(hash(p*431.+uT)-.5)*.014,1.); }`);
  const sparks = createSparks(gl, c.light() ? 260 : 600), waves: Array<[number, number, number]> = [];
  let joy = 0, hop = 0, stamp = -1, flames = 0;

  return {
    frame(m) {
      const { t, dt, after, input } = m, half = c.half(), lit = L ? LIT : 0.35;
      const wave = (x: number, y: number) => { waves.unshift([x, y, 0]); waves.length = Math.min(3, waves.length); };
      for (const w of waves) w[2] += dt;
      if (passed(m, 0.1)) sound.roar(0.35, L ? 3 : 1.5);
      if (passed(m, lit)) { sound.boom(0.9); c.shake(0.3); c.haptic(30); joy = Math.max(joy, 0.6); sound.roar(0.7, 2); wave(0, 0.2); }
      // Stamp, stamp, clap.
      const beat = Math.floor((t - lit) / (BEAT / 2));
      if (t > lit + 0.4 && beat !== stamp) { stamp = beat; const b = ((beat % 4) + 4) % 4; if (b < 2) { sound.stamp(); hop = 1; } else if (b === 2) { sound.clap(); hop = 0.6; } }
      hop *= Math.exp(-dt * 7); joy += ((after === null ? 0.35 : 0.8) * smooth(t / 1.5) - joy) * (1 - Math.exp(-dt * 1.1));
      if (L && passed(m, 5.2)) sound.rise(1.8);
      for (const [x, y] of m.taps) { wave(x, y); joy = 1; hop = 1; sound.roar(0.9, 1.8); c.haptic(15); sparks.burst(x, y, 30, 1); }
      if (m.finale) { sound.boom(L ? 1.5 : 0.8); sound.brass(L); sound.roar(1.2, L ? 4 : 2.5); c.shake(L ? 1 : 0.4); c.haptic(L ? [100, 40, 160] : 35); if (L) c.flash(0.6); joy = 1; hop = 1; wave(0, 0.27); flames = L ? 1.5 : 0.7; }
      if (flames > 0) { flames -= dt; for (const s of [-1, 1]) sparks.burst(s * 0.4, -0.08, Math.ceil(dt * 260), 0.35, { up: 2.6, life: 0.9, size: 0.011 }); }

      const blink = after !== null && after < 0.75 && Math.floor(after / 0.25) % 2 === 1;
      if (L && after !== null) { const s = name.length > 2 ? 11 : name.length > 1 ? 15 : 24; show(`finale ${blink}`, () => [...name.map((n) => ({ text: n, high: s, color: WHITE })), { text: "LEGENDARY", high: 36, color: blink ? WHITE : FIRE }]); }
      else if (L) show(t < lit ? "dark" : "name", () => t < lit ? [] : name.map((n) => ({ text: n, high: Math.min(46, (H - 14 - (name.length - 1) * 5) / name.length), color: WHITE })));
      else { const to = m.t < lit ? 0 : after === null ? Math.min(purchase.hy - 1, Math.floor(purchase.hy * smooth((t - lit) / 2))) : purchase.hy; show(`${to} ${after === null} ${blink}`, () => [{ text: `+${to}`, high: 50, color: after === null ? WHITE : blink ? WHITE : FIRE }, { text: "HYPIUM", high: 17, color: FIRE }]); }
      gl.disable(gl.DEPTH_TEST); pr.use(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(pr.u("uB"), 0);
      gl.uniform2f(pr.u("uHalf"), ...half); const w = new Float32Array([0, 0, -1, 0, 0, -1, 0, 0, -1]); waves.forEach((v, i) => w.set(v, i * 3)); gl.uniform3fv(pr.u("uWave[0]"), w);
      const on = clamp((t - lit) / 0.12);
      gl.uniform1f(pr.u("uT"), t); gl.uniform1f(pr.u("uOn"), smooth(t / (L ? 1.8 : 0.8))); gl.uniform1f(pr.u("uBoard"), on * (after !== null ? 1.15 : 1)); gl.uniform1f(pr.u("uBeam"), on * (0.8 + 0.6 * (after !== null ? 1 : 0)));
      gl.uniform1f(pr.u("uLean"), input.tilt.x); gl.uniform1f(pr.u("uHop"), hop); gl.uniform1f(pr.u("uJoy"), clamp(joy)); gl.uniform1f(pr.u("uGrow"), 1 + (after !== null ? 0.07 * smooth(after / 0.2) : 0) + 0.012 * hop);
      gl.drawArrays(gl.TRIANGLES, 0, 3); sparks.draw(dt, half, [input.tilt.x, -2.2]);
    },
    dispose() { pr.dispose(); sparks.dispose(); gl.deleteTexture(tex); },
  };
}
