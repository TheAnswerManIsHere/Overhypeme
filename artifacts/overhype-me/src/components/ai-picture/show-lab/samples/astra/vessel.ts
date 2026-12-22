/**
 * @purpose Tilt a finite pool of luminous honey and play its surface like a glass harp.
 * @subsystem visual-pipeline
 */
import { entry, type Beat } from "./common";

// A shallow wave tank with reflecting walls. Integrate displacements only.
// The encoded mean is always zero, including the tilt and ambient ripples.
function tank() {
  const width = 128;
  const data = { width, height: 1, bytes: new Uint8Array(width * 4) };
  const y = new Float32Array(width),
    speed = y.slice(),
    wave = y.slice();
  const step = 1 / 120;
  let carry = 0,
    lean = 0,
    leanSpeed = 0;
  function kick(at: number, strength: number, spread: number) {
    for (let i = 0; i < width; i++) {
      const x = ((i + 0.5) / width - at) / spread;
      speed[i] += strength * (1 - 2 * x * x) * Math.exp(-x * x);
    }
  }
  function update({ input, dt, progress, aspect, t, longWait, shake }: Beat) {
    const { tilt, pointers, downs, longPress } = input;
    const gravity = 0.92 + tilt.y * 0.24;
    for (const pt of downs) kick(pt.x, -1.82, 0.079);
    for (const pt of input.ups) kick(pt.x, 0.85, 0.058);
    if (longPress) kick(longPress.x, 3.7, 0.093);
    if (shake) {
      kick(0.21, 3.15, 0.15);
      kick(0.64, -3.45, 0.18);
    }
    for (const pt of pointers) {
      const speed = Math.min(1, Math.hypot(pt.vx, pt.vy));
      const force = Math.max(-1, Math.min(1, -pt.vy));
      kick(pt.x, (force * 14 - speed * 6) * dt, 0.088);
    }
    carry += dt;
    const stiffness = ((width * 0.49 * gravity) / Math.max(1, aspect)) ** 2;
    while (carry >= step) {
      carry -= step;
      leanSpeed += ((tilt.x * 0.42) / gravity - lean) * 64 * step;
      leanSpeed *= Math.exp(-step * 4.25);
      lean += step * leanSpeed;
      for (let i = 0; i < width; i++) {
        const laplace = (y[i - 1] ?? y[i]) + (y[i + 1] ?? y[i]) - 2 * y[i];
        speed[i] += (stiffness * laplace - 11 * y[i] - 2.29 * speed[i]) * step;
      }
      for (let i = 0; i < width; i++) y[i] += speed[i] * step;
    }
    let sum = 0;
    const scale = Math.min(1, aspect);
    for (let i = 0; i < width; i++) {
      const x = (i + 0.5) / width;
      const ripple =
        0.019 * Math.sin(x * 7.4 + t * 2.11) +
        0.012 * Math.sin(x * 13 - t * 2.58) +
        0.006 * Math.sin(x * 21.4 + t * 3.57) +
        (longWait ? 0.014 * Math.cos(x * 10 - t * 4) : 0);
      wave[i] = (x - 0.5) * lean + (ripple + y[i]) * scale;
      sum += wave[i];
    }
    // Use one scale factor for the whole free surface. Even when it hits
    // the lid or floor, clipping individual peaks cannot change the volume.
    let gain = 1;
    for (const h of wave) {
      const d = h - sum / width;
      if (d !== 0)
        gain = Math.min(
          gain,
          Math.min(0.499, (d > 0 ? 1 - progress : progress) * 0.96) /
            Math.abs(d),
        );
    }
    for (let i = 0; i < width; i++) {
      const code = Math.round(32768 + (wave[i] - sum / width) * gain * 65534);
      data.bytes[i * 4] = code >> 8;
      data.bytes[i * 4 + 1] = code & 255;
    }
    return Math.abs(leanSpeed);
  }
  return { data, update };
}

export default entry({
  story: "vessel",
  wink: "The moon blames you for the tides.",
  setup(_, sound) {
    const water = tank();
    const glass = sound.drone(261.63),
      bowl = sound.drone(130.81);
    let next = 0,
      pitch = 0,
      tick = 0;
    function drop(hz: number, delay = 0, amp = 0.065) {
      sound.note(hz * 0.64, amp, 0.22, delay, hz);
      sound.note(hz * 2.17, amp * 0.24, 0.35, delay + 0.016, hz * 2.02);
    }
    return {
      data: water.data,
      update(b, u) {
        const {
          t,
          dt,
          speed,
          input,
          progress,
          reveal,
          finale,
          reward,
          down,
          longWait,
        } = b;
        const roll = water.update(b);
        u[0] = Math.max(u[0] - dt * 0.91, input.shake, reward ? 1 : 0);
        u[1] = Math.min(1, roll + speed);
        u[2] = Number(longWait);
        const hz = 261.63 * (1 + progress * 0.5);
        glass(
          hz,
          (0.01 + 0.021 * u[1] + 0.006 * Math.sin(t * 1.8)) * (1 - reveal),
        );
        bowl(hz * 0.5, (0.031 + 0.009 * Math.cos(t * 2.41)) * (1 - reveal));
        if (finale) {
          [523.25, 659.25, 783.99, 1046.5].forEach((n, i) =>
            drop(n, i * 0.081),
          );
          sound.note(523.25, 0.054, 1.3, 0.29);
          sound.note(392, 0.047, 1.1, 0.42);
        } else if (!reveal) {
          if (reward) {
            for (let j = 0; j < 7; j++)
              drop(hz * (1 + j * 0.25), j * 0.062, 0.046);
          } else if (down || t >= next || (u[1] > 0.32 && t - tick > 0.16)) {
            const x = input.pointers[0]?.x;
            pitch = (pitch + 3) % 7;
            const i =
              x == null ? pitch : Math.max(0, Math.min(6, Math.floor(x * 7)));
            drop(
              hz * [1, 1.125, 1.25, 1.5, 1.67, 2, 2.5][i],
              0,
              down ? 0.082 : 0.044,
            );
            next =
              t + (1.21 + 0.39 * Math.sin(t * 4.2)) * (1.5 - progress * 0.77);
            tick = t;
          }
        }
      },
    };
  },
  shared: `
#define fizz params.x
float sampleHeight(int i){
  vec2 code=texelFetch(extra,ivec2(i,0),0).rg;
  return (dot(code,vec2(256.,1.))*255.-32768.)/65534.;
}
float heightAt(float x){
  float pos=clamp(x*128.-.5,0.,127.);
  int i=int(pos);
  return mix(sampleHeight(i),sampleHeight(min(127,i+1)),fract(pos));
}
float depth(vec2 st){
  return (P+heightAt(st.x)-st.y)*A.y;
}
`,
  flow: `
void drive(vec2 v,inout vec2 force,inout float source){
  float d=depth(uv);
  float surface=gauss(d*18.);
  vec2 rolls=noise2(p*4.+T*.32)-.5;
  force=rolls*1.6+vec2(.3*sin(13.*p.y+T),.24+.28*sin(14.*p.x+T));
  force.x+=(heightAt(uv.x-.02)-heightAt(uv.x+.02))*surface*32.;
  source=surface*(1.3+rolls.x)+.48*gauss((p.x+.12*sin(T+p.y*6.))*12.)*step(.0,d);
}`,
  paint: `
// Two nearest moving wave foci give the bright boundaries on the floor.
float caustic(vec2 x){
  vec2 tile=floor(x);
  vec2 f=fract(x);
  float a=5., b=5.;
  for(int i=-1;i<=1;i++) for(int j=-1;j<=1;j++){
    vec2 offset=vec2(i,j);
    vec2 seed=noise2(tile+offset+.5);
    vec2 focus=offset+.5+.42*sin(seed*TAU+T*vec2(.89,1.18));
    float d=sq(focus-f);
    b=min(b,max(d,a));
    a=min(a,d);
  }
  float line=sqrt(b)-sqrt(a);
  return (.42*gauss(line*7.)+.85*gauss(line*24.))*(.31+a);
}
// Catch a crescent of the surface light inside each rising air pocket.
vec3 bubbles(vec2 pos,float scale,float speed,float d){
  vec2 q=pos*scale;
  q.x+=.23*sin(q.y*.73+T*1.86);
  q.y-=T*speed;
  vec2 tile=floor(q);
  vec2 seed=noise2(tile+.5);
  vec2 z=fract(q)-.25-.5*seed;
  float radius=.025+.117*pow(seed.x,3.);
  float dist=length(z);
  float ring=gauss((dist-radius)/(.012+PX*scale*.54));
  float light=sat(.48+dot(z,vec2(-.68,.71))/radius);
  float shine=gauss(length(z-vec2(-.41,.49)*radius)/(.016+radius*.26));
  float visible=smoothstep(.48-fizz*.4,.84,seed.y)*smoothstep(.002,.061,d);
  return visible*(vec3(1.,.51,.16)*ring*(.23+.58*light)+vec3(1.,.93,.68)*shine);
}
vec3 paint(float ink,vec2 v){
  float d=depth(uv);
  float fill=smoothstep(0.,.047,P);
  float flash=pulse(p);
  float slope=(heightAt(uv.x+.009)-heightAt(uv.x-.009))*A.y/(.018*A.x);
  float nd=d*inversesqrt(1.+slope*slope);
  vec2 q=p+.021*v+.012*flash;
  vec2 bend=noise2(q*3.5+vec2(.13,-.22)*T)-.5;
  vec2 ca=q*5.1+bend*.45+v*.061;
  ca.x+=.31*sin(ca.y*1.62+T*1.46);
  ca.y+=.27*sin(ca.x*1.15-T);
  float textureLight=folds(q*4.+bend-T*.14);
  float glow=exp2(-abs(d)*6.)*fill;
  float dust=motes(p,12.,.35);
  vec3 air=vec3(.014,.008,.025)+vec3(.55,.27,.095)*dust;
  air+=gold(.19*glow+.023*ink+.19*flash);
  air+=vec3(.48,.17,.04)*exp2(-abs(nd)*41.)*fill;
  vec3 col=air;
  if(d>-.008){
    float z=max(d,0.);
    float net=caustic(ca);
    float x=q.x+.22*q.y-.17*tilt.x*z+.025*bend.y;
    float beam=n(vec2(x*8.+sin(T*.4),T*.42));
    beam*=.5+.5*n(vec2(x*33.,T*.6));
    float sun=exp2(-1.88*z);
    float base=.12+.28*textureLight+.09*ink;
    float light=base+(.30+beam*1.13)*sun+.23*net*(.37+sun);
    light+=.36*net*textureLight+.11*flash+.57*exp2(-z*24.);
    light+=.18*exp2(-uv.y*18.)+.18*exp2(-(1.-abs(uv.x*2.-1.))*24.);
    vec3 liquid=gold(light)*vec3(1.,.94,.75);
    liquid*=.61+.39*sun;
    liquid+=vec3(1.,.76,.29)*(.41*net+beam*.46*sun);
    liquid+=vec3(1.,.78,.44)*(dust+.47*motes(q,27.,1.34))*(.65+fizz+params.z*.39);
    liquid+=bubbles(p+.034*v,7.,1.15,d);
    if(LOW<.5) liquid+=bubbles(q,14.,2.47,d)*.72;
    col=mix(air,liquid,smoothstep(-PX,PX,nd)*fill);
  }
  // A narrow reflective meniscus and its moving reflection underneath.
  float band=.032+.036*textureLight+.018*sin(8.*q.x+T*2.);
  float edge=gauss(nd/(.003+PX));
  float mirror=gauss((nd-band)*134.);
  float sparkle=pow(sat(n(vec2(q.x*22.,T*1.32))+.18),9.);
  float spec=gauss((nd-.013)*89.)*(.25+sparkle);
  col+=fill*(vec3(1.,.86,.62)*(edge+spec)+vec3(.9,.51,.12)*mirror*(.29+textureLight));
  col+=vec3(1.,.84,.49)*gauss(nd*30.)*sparkle*fill;
  // Spray follows the crest. Its short ballistic arcs never form a second surface.
  vec2 trail=vec2(p.x,-d);
  float activity=.36+params.y*.4+.74*fizz;
  if(d<0. && d>-.32){
    float lane=uv.x*19.;
    vec2 seed=noise2(vec2(floor(lane),7.)+.5);
    float life=fract(T*(.81+seed.y)+seed.x);
    float h=(life-life*life)*.72*activity*(.24+.76*seed.y);
    vec2 delta=vec2((fract(lane)-.5)*A.x/19.+.036*(life-.5),trail.y-h);
    col+=vec3(1.,.77,.43)*gauss(length(delta)/(.002+.005*seed.x))*seed.y*activity*fill;
  }
  float suspended=motes(p-.056*v,22.,.92)*ink;
  col+=vec3(1.,.63,.18)*suspended*2.+gold(ink*.12*smoothstep(.0,.15,d)+flash*.39);
  for(int i=0;i<3;i++) col+=vec3(1.,.76,.39)*glint(p-fingers[i].xy);
  col+=ice*(flash*.56+fizz*edge*.86);
  if(charm<3. && R==0.){
    // One impossibly buoyant heart-shaped bubble.
    float pop=smoothstep(.0,.32,charm)*(1.-smoothstep(2.38,3.,charm));
    vec2 center=vec2(.13*sin(T*2.)-.12*tilt.x,A.y*(-.36+.26*charm));
    vec2 heart=(p-center)/max(.01,pop);
    heart.y-=.047*sqrt(abs(heart.x)*10.);
    float dist=length(heart)-.105;
    vec3 shell=mix(ice,vec3(1.,.76,.32),sat(.55+heart.y*6.));
    col*=1.-.51*pop*(1.-smoothstep(-.01,.0,dist));
    col+=pop*(shell*(gauss(dist*201.)+.62*gauss(dist*48.))+ice*glint(heart-vec2(-.06,.069)));
  }
  if(R>0.){
    // The pool turns transparent from the top down. Refraction settles last.
    float front=(1.22*R-.1)*A.y;
    float boundary=d-front+.08*(textureLight-.5)*(1.-R);
    float clear=1.-smoothstep(-.12,.12,boundary);
    float bandLight=gauss(boundary*22.);
    vec2 lens=(bend*.088+v*.058+vec2(0.,-.06*bandLight))*(1.-R);
    col=mix(drift(col),picture(lens),max(clear,smoothstep(.81,1.,R)));
    col+=mix(ice,lightTint,R)*bandLight*(1.-smoothstep(.7,.99,R));
  }
  return col;
}`,
});
