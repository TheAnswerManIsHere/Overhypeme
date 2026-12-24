/**
 * @purpose The Forge (docs/plans/PLAN_PURCHASE_CELEBRATION.md): the name in dull iron. Each blow heats it and throws sparks, the last takes it to white heat and stamps LEGENDARY; blows nobody strikes strike themselves. A pack is one blow on a six-sided coin.
 * @subsystem membership
 */
import { clamp, smooth } from "@/components/ai-picture/show/math";
import { createSparks, NOISE, program, SCREEN_VS } from "./gl";
import { breakName, FIELD, letter } from "./lettering";
import { passed, type Scene, type SceneContext } from "./scene";

const BLOWS = [1.5, 3.3], PACK_BLOWS = [0.95, 1.65];
const HITS = 6;

export function forge(c: SceneContext): Scene {
  const { gl, purchase, sound } = c, L = purchase.legendary, px = c.light() ? 480 : 860;
  const top = letter(gl, L ? breakName(c.name) : [String(purchase.hy)], L ? 0.86 : 0.46, L ? 0.42 : 0.27, px);
  const low = letter(gl, [L ? "LEGENDARY" : "Hy"], L ? 0.88 : 0.15, 0.3, px);
  const pr = program(gl, SCREEN_VS, `
in vec2 p; out vec4 o;
uniform sampler2D uA,uB; uniform vec2 uHA,uHB,uHalf,uKey; uniform vec3 uPA,uPB; uniform vec4 uHit[${HITS}]; uniform float uHeat,uStamp,uT,uCoin,uDrop,uCool;
${NOISE}${FIELD}
float hex(vec2 q,float r){ q=abs(q); return max(dot(q,vec2(.866025,.5)),q.y)-r; }
float top(vec2 q){ return max(field(uA,uHA,uPA,q), -1.); } float low(vec2 q){ return field(uB,uHB,uPB,q); }
float dents(vec2 q){ float s=0.; for(int i=0;i<${HITS};i++){ if(uHit[i].w<=0.) continue; float r=length(q-uHit[i].xy); s-=.010*uHit[i].w*exp(-r*r*90.); } return s; }
float height(vec2 q){
  float iron = (fbm(q*vec2(15.,15.))*.006 + noise(q*90.)*.0011)*(1.-.65*uCool);
  float h = iron + dents(q);
  float a = smoothstep(-.001,.013,top(q))*.013;
  h += a*mix(1.,-1.,uCoin)*mix(1.,uStamp,uCoin);
  h -= smoothstep(-.001,.011,low(q))*.014*uStamp;
  if(uCoin>.5){ float d=-hex(q.yx-uDrop*vec2(0.,1.).yx,.36); h += smoothstep(0.,.02,d)*.03 - smoothstep(.028,.034,d)*(1.-smoothstep(.04,.046,d))*.008; }
  return h; }
// Fissures in the scale, that glow where the plate is hot beneath them.
float veins(vec2 q){ q=q*4.6+.35*vec2(noise(q*9.),noise(q*9.+7.)); vec2 g=floor(q), f=fract(q); float a=9., b=9.;
  for(int y=-1;y<=1;y++) for(int x=-1;x<=1;x++){ vec2 c=vec2(x,y); float d=length(c+vec2(hash(g+c),hash(g+c+41.))-f); if(d<a){ b=a; a=d; } else if(d<b) b=d; }
  float w=.4+.9*noise(q*2.3); return smoothstep(.075*w,.0,b-a)+.22*smoothstep(.3*w,.0,b-a); }
vec3 heatColor(float h){ return vec3(1.,.13,.01)*smoothstep(.08,.55,h) + vec3(.75,.40,.04)*smoothstep(.42,.95,h) + vec3(.4,.5,.55)*smoothstep(.85,1.5,h); }
void main(){
  const vec2 e=vec2(.0022,0.);
  vec3 n=normalize(vec3(-(height(p+e)-height(p-e))/.0044*1.25, -(height(p+e.yx)-height(p-e.yx))/.0044*1.25, 1.));
  float dA=top(p), dB=low(p), inA=smoothstep(-.002,.003,dA), inB=smoothstep(-.002,.003,dB)*uStamp, spill=max(exp(min(dA,0.)*8.), exp(min(dB,0.)*8.)*uStamp), near=max(exp(min(dA,0.)*24.), exp(min(dB,0.)*24.)*uStamp);
  float local=0., wave=0., crack=0.;
  for(int i=0;i<${HITS};i++){ if(uHit[i].w<=0.) continue; float r=length(p-uHit[i].xy), a=uHit[i].z;
    local+=uHit[i].w*exp(-r*r*(26.+60.*a))*exp(-a*1.7)*1.25; crack+=uHit[i].w*exp(-r*r*(7.+5.*a))*exp(-a*.75); wave+=uHit[i].w*exp(-pow((r-a*2.3)*13.,2.))*exp(-a*4.); }
  vec3 l=normalize(vec3(uKey-p,.42)); float dif=max(dot(n,l),0.), sp=pow(max(dot(reflect(-l,n),vec3(0.,0.,1.)),0.), mix(12.,42.,uCool));
  float plate = uCoin>.5 ? smoothstep(-.002,.002,-hex(p.yx-uDrop*vec2(0.,1.).yx,.36)) : 1.;
  float letters=max(inA,inB), vig=1.-smoothstep(.35,1.25,length(p*vec2(1.,.72)));
  vec3 base=mix(vec3(.085,.078,.075), vec3(.27,.245,.23), letters*(1.-uCoin)); base=mix(base, mix(vec3(.62,.56,.52),vec3(1.,.40,.10),inB), uCool*letters*(1.-uCoin)); base=mix(base, mix(vec3(.25,.10,.035),vec3(.95,.40,.10),uStamp), uCoin*plate);
  vec3 col=base*dif*1.7*(.35+.65*vig)*(1.+1.1*uCool)+vec3(1.,.72,.46)*sp*(.10+.55*letters+.4*uCoin*plate)*(.4+.6*uCool+.2);
  float mott=.72+.5*fbm(p*8.+uT*.25);
  float h=(uHeat*max(letters, near*.42)*mott + local*mott*mix(.55,1.,letters));
  if(uCoin>.5) h=(uHeat*(.35+.75*letters)+local)*mott;
  // It cools as steel does: thin edges first, the heart of each letter last.
  if(uCoin<.5) h*=mix(1., .30+1.0*smoothstep(0.,.022,max(dA,dB*uStamp))+.45*(fbm(p*11.)-.5), uCool*letters);
  float open=veins(p)*(1.-letters)*(1.-uCoin);
  col+=vec3(1.,.34,.06)*open*(crack*1.5+uHeat*spill*.75);
  col+=vec3(1.,.36,.09)*uHeat*spill*(1.-letters)*(1.-uCoin)*(.10+.30*dif);
  col+=heatColor(h)*(1.25);
  // The colours heat leaves on steel, straw to violet to blue, passing through the letters as they cool.
  float pass=uCool*(1.-uCool)*4.*letters*(1.-uCoin);
  float hue=clamp(uCool*1.25-.1+(fbm(p*6.)-.5)*.6,0.,1.); vec3 temper=mix(mix(vec3(1.,.62,.16),vec3(.62,.30,.62),smoothstep(.2,.55,hue)),vec3(.25,.50,.95),smoothstep(.5,.85,hue));
  col=mix(col, col*(.45+1.5*temper), pass*.55*(1.-smoothstep(.5,1.1,h)));
  if(uCoin>.5){ float d=max(hex(p.yx-uDrop*vec2(0.,1.).yx,.36),0.); vec3 anvil=vec3(.03,.027,.026)*(.6+fbm(p*20.))*max(1.-length(p)*.9,0.); col=mix(anvil*exp(-.0*d)+vec3(1.,.3,.06)*uHeat*exp(-d*9.)*.35, col, plate); }
  col+=vec3(1.,.55,.2)*wave*.5; col=col/(1.+max(max(col.r,col.g),col.b)*.25);
  o=vec4(col+(hash(p*431.+uT)-.5)*.015,1.); }`);
  const sparks = createSparks(gl, c.light() ? 220 : 520);
  const hits: Array<{ x: number; y: number; age: number; force: number }> = [];
  let heat = 0.04, embers = 0, key: [number, number] = [-0.35, 0.7];
  const y0 = L ? 0.03 : 0.06, half0 = c.half();

  const strike = (x: number, y: number, force: number) => {
    hits.unshift({ x, y, age: 0, force }); hits.length = Math.min(hits.length, HITS);
    sparks.burst(x, y, Math.round(50 + 170 * force), 1.1 + 1.7 * force, { up: 0.9 * force, life: 1.1 });
    sound.clang(force); c.shake(0.22 + 0.4 * force); c.haptic(Math.round(15 + 30 * force));
  };

  return {
    frame(m) {
      const { t, dt, after, input } = m, half = c.half();
      for (const h of hits) h.age += dt;
      for (const [x, y] of m.taps) if (!m.finale) { strike(x, y, after === null ? 0.55 : 0.3); if (L && after === null) heat = Math.min(0.75, heat + 0.1); }
      for (const [i, at] of (L ? BLOWS : PACK_BLOWS).entries()) if (passed(m, at)) { strike(i ? 0.24 : -0.22, y0 + (i ? -0.04 : 0.05), 0.6 + i * 0.15); heat = Math.max(heat, 0.38 + i * 0.26); }
      if (L && passed(m, 5.2)) sound.rise(1.8);
      if (m.finale) {
        const [x, y] = m.taps[0] ?? [0, L ? -0.18 : 0];
        strike(x, y, 1); heat = L ? 1.7 : 1.25;
        sound.boom(L ? 1.4 : 0.7); sound.brass(L); c.shake(L ? 1 : 0.55); c.haptic(L ? [80, 40, 140] : 45); if (L) c.flash(0.75);
        if (L) for (let i = -2; i <= 2; i++) sparks.burst(i * 0.18, -0.24, 60, 2.4, { up: 1.6, life: 1.7 });
      }
      heat *= Math.exp(-dt * (after === null ? 0.05 : L ? 0.85 : 0.8));
      // Embers lift off the hot metal, more of them the hotter it is.
      for (embers += dt * Math.min(heat, 1.2) * (L ? 26 : 14); embers >= 1; embers--) sparks.burst((Math.random() - 0.5) * half[0] * 1.7, y0 - 0.12 + (Math.random() - 0.5) * 0.4, 1, 0.12, { up: 1.5, life: 0.95, size: 0.004 });
      const cool = after === null ? 0 : smooth(after / (L ? 2.6 : 1.9)), stamp = after === null ? 0 : clamp(after / 0.05);
      const k = 1 - Math.exp(-dt * 6);
      const want: [number, number] = [-0.3 + 0.35 * Math.sin(t * 0.8) + input.tilt.x * 0.9 + cool * 0.9 * Math.sin(t * 1.7), 0.62 - input.tilt.y * 0.8];
      key = [key[0] + (want[0] - key[0]) * k, key[1] + (want[1] - key[1]) * k];
      pr.use();
      for (const [i, art, n, at] of [[0, top, "A", [0, L ? y0 + top.half[1] * 0.55 : 0.06, 1]], [1, low, "B", [0, L ? -0.26 : -0.19, 1]]] as const) {
        gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, art.texture); gl.uniform1i(pr.u(`u${n}`), i);
        gl.uniform2f(pr.u(`uH${n}`), ...art.half); gl.uniform3f(pr.u(`uP${n}`), at[0]!, at[1]!, at[2]!);
      }
      const flat = new Float32Array(HITS * 4); hits.forEach((h, i) => flat.set([h.x, h.y, h.age, h.force], i * 4));
      gl.uniform4fv(pr.u("uHit[0]"), flat); gl.uniform2f(pr.u("uHalf"), ...half); gl.uniform2f(pr.u("uKey"), ...key);
      gl.uniform1f(pr.u("uHeat"), heat); gl.uniform1f(pr.u("uStamp"), stamp); gl.uniform1f(pr.u("uCool"), cool); gl.uniform1f(pr.u("uT"), t); gl.uniform1f(pr.u("uCoin"), L ? 0 : 1);
      // The blank drops onto the anvil in time for its one blow.
      gl.uniform1f(pr.u("uDrop"), L ? 0 : half0[1] * 1.4 * Math.pow(1 - clamp(t / 0.45), 2));
      if (!L && passed(m, 0.45)) { sound.knock(1); c.shake(0.12); }
      gl.disable(gl.DEPTH_TEST); gl.drawArrays(gl.TRIANGLES, 0, 3);
      sparks.draw(dt, half, [input.tilt.x * 1.4, -2.6]);
    },
    dispose() { pr.dispose(); sparks.dispose(); },
  };
}
