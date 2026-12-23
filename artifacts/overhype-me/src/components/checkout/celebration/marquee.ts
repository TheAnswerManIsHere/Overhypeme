/**
 * @purpose Lettering made of light (docs/plans/PLAN_PURCHASE_CELEBRATION.md): up to two poster letterings, metal or burning, a lamp behind them that streams light through, and a shock ring. The Entrance is built on it, and the Reaction's finale.
 * @subsystem membership
 */
import { NOISE, program, SCREEN_VS, type GL } from "./gl";
import { FIELD, type Lettering } from "./lettering";

export interface Word { art: Lettering; at: [number, number, number]; /** 0 unseen to 1. */ on: number; /** 0 steel, 1 burning. */ burn: number }
export interface Marquee {
  draw(o: { half: [number, number]; words: [Word, Word]; lamp: [number, number]; power: number; ring: number; bloom: number; t: number; light: boolean; add?: boolean }): void;
  dispose(): void;
}

export function createMarquee(gl: GL): Marquee {
  const make = (steps: number) => program(gl, SCREEN_VS, `
in vec2 p; out vec4 o;
uniform sampler2D uA, uB; uniform vec2 uHA, uHB, uHalf, uLamp; uniform vec3 uPA, uPB; uniform vec4 uOn; uniform float uPower, uRing, uBloom, uT, uAdd;
${NOISE}${FIELD}
float a(vec2 q){ return field(uA,uHA,uPA,q); } float b(vec2 q){ return field(uB,uHB,uPB,q); }
float glow(vec2 q){ return max(smoothstep(-.002,.004,a(q))*uOn.x*mix(.55,1.,uOn.z), smoothstep(-.002,.004,b(q))*uOn.y*mix(.55,1.,uOn.w)); }
vec3 metal(float d, vec2 g, float on, float burn, vec2 q, float lit){
  float face = smoothstep(-.0015,.0015,d)*on; if(face<=0.) return vec3(0.);
  float slope = 1.-smoothstep(0.,.016,d); vec3 n = normalize(vec3(-g*slope*1.5, 1.));
  vec3 l = normalize(vec3(uLamp-q, .22)); float r = length(uLamp-q);
  float dif = max(dot(n,l),0.), spec = pow(max(dot(reflect(-l,n),vec3(0,0,1)),0.), 26.);
  float brush = .82+.18*noise(vec2(q.x*9., q.y*420.));
  vec3 steel = vec3(.62,.58,.55)*brush*dif*lit*exp(-r*1.5)*2.3 + vec3(1.,.82,.62)*spec*lit*exp(-r*.9)*1.8 + vec3(.045,.038,.034)*brush*(1.+1.5*slope*max(n.y,0.));
  float fire = fbm(q*vec2(7.,5.)-vec2(0.,uT*.9));
  vec3 hot = mix(vec3(1.,.26,.03), vec3(1.,.62,.2), fire)*(1.05+.5*slope) + vec3(1.,.9,.75)*spec*.9;
  return mix(steel, hot, burn)*face; }
void main(){
  float d1=a(p), d2=b(p); const vec2 e=vec2(.0025,0.);
  vec2 g1=vec2(a(p+e)-a(p-e),a(p+e.yx)-a(p-e.yx))/.005, g2=vec2(b(p+e)-b(p-e),b(p+e.yx)-b(p-e.yx))/.005;
  float r=length(p-uLamp), rays=0., w=1., jit=hash(p*917.+fract(uT)); vec2 stepv=(uLamp-p)*(.72/float(${steps})); vec2 q=p+stepv*jit;
  for(int i=0;i<${steps};i++){ rays+=glow(q)*w; w*=${steps > 14 ? ".935" : ".84"}; q+=stepv; }
  rays/=float(${steps});
  float mist = .55+.65*fbm(p*3.+vec2(uT*.12,-uT*.2));
  vec3 warm = mix(vec3(1.,.36,.08), vec3(1.,.78,.5), exp(-r*2.2));
  vec3 c = warm*rays*uPower*mist*2.1 + warm*exp(-r*5.)*uPower*.34*mist + vec3(1.,.5,.18)*exp(-abs(p.y-uLamp.y)*85.)*exp(-abs(p.x-uLamp.x)*2.4)*uPower*.4;
  c = mix(c, metal(d1,g1,1.,uOn.z,p,uPower), smoothstep(-.0015,.0015,d1)*uOn.x);
  c = mix(c, metal(d2,g2,1.,uOn.w,p,uPower), smoothstep(-.0015,.0015,d2)*uOn.y);
  float ring = uRing>0. ? exp(-pow((length(p)-uRing*2.1)*(16.-10.*min(uRing,1.)),2.))*exp(-uRing*2.6) : 0.;
  c += vec3(1.,.6,.3)*ring*1.4 + vec3(1.,.72,.45)*uBloom*exp(-dot(p,p)*1.4);
  c = c/(1.+max(max(c.r,c.g),c.b)*.22); c += (hash(p*431.+uT)-.5)*.018;
  o = vec4(c, 1.-uAdd); }`);
  const full = make(30), low = make(9);
  const bind = (unit: number, w: Word, pr: ReturnType<typeof make>, k: "A" | "B") => {
    gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, w.art.texture);
    gl.uniform1i(pr.u(`u${k}`), unit); gl.uniform2f(pr.u(`uH${k}`), ...w.art.half); gl.uniform3f(pr.u(`uP${k}`), ...w.at);
  };
  return {
    draw({ half, words: [a, b], lamp, power, ring, bloom, t, light, add = false }) {
      const pr = light ? low : full;
      pr.use(); bind(0, a, pr, "A"); bind(1, b, pr, "B");
      gl.uniform2f(pr.u("uHalf"), ...half); gl.uniform2f(pr.u("uLamp"), ...lamp); gl.uniform4f(pr.u("uOn"), a.on, b.on, a.burn, b.burn);
      gl.uniform1f(pr.u("uPower"), power); gl.uniform1f(pr.u("uRing"), ring); gl.uniform1f(pr.u("uBloom"), bloom); gl.uniform1f(pr.u("uT"), t); gl.uniform1f(pr.u("uAdd"), add ? 1 : 0);
      if (add) { gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); }
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (add) gl.disable(gl.BLEND);
    },
    dispose() { full.dispose(); low.dispose(); },
  };
}
