/**
 * @purpose A miniature star fed by twisting currents and finger lightning.
 * @subsystem visual-pipeline
 */
import { entry } from "./common";

export default entry({
  story: "forge",
  wink: "The sun just asked for your autograph.",
  setup(_, sound) {
    const bass = sound.drone(62, "triangle");
    const rotor = sound.drone(124);
    const arc = sound.drone(250, "triangle");
    let phase = 0,
      last = -1,
      lastArc = -1;
    return {
      update(
        {
          t,
          dt,
          speed,
          progress,
          reveal,
          input,
          finale,
          down,
          reward,
          longWait,
        },
        u,
      ) {
        const heat = Math.min(1, progress * 1.19);
        phase += dt * (0.66 + heat * 0.86 + speed);
        u[0] = phase;
        u[1] = Math.max(input.shake, u[1] - dt * 0.88, reward ? 1 : 0);
        u[2] = Number(longWait);
        const hz = 61.74 + 20.67 * heat;
        const fade = Math.max(0, 1 - 4 * reveal);
        bass(hz, 0.104 * fade);
        rotor(hz * 2 + 0.82, (0.059 + 0.019 * Math.sin(phase * 6)) * fade);
        arc(hz * (3 + speed), (0.012 + heat * 0.019 + speed * 0.033) * fade);
        if (finale) {
          sound.note(310, 0.14, 1.23, 0, 49, "triangle");
          sound.note(164.81, 0.15, 1.49, 0.09, 82.41);
          sound.note(329.63, 0.064, 1.28, 0.17);
          sound.note(493.88, 0.042, 1.1, 0.25);
          sound.note(659.26, 0.031, 1, 0.32);
        } else if (!reveal) {
          if (phase - last > Math.PI) {
            sound.note(hz * 2.4, 0.064, 0.62, 0, hz);
            last = phase;
          }
          if (reward) {
            for (let i = 0; i < 5; i++)
              sound.note(
                98 + i * 37,
                0.06,
                0.5,
                i * 0.068,
                392 + i * 74,
                "triangle",
              );
          } else if (down || (speed > 0.23 && t - lastArc > 0.23)) {
            const freq = 222 + (input.pointers[0]?.x ?? 0.5) * 280;
            sound.note(freq, 0.055, 0.29, 0, freq * 0.45, "triangle");
            lastArc = t;
          }
        }
      },
    };
  },
  shared: `
#define TIME params.x
#define SURGE params.y
float heat(){return smoothstep(.0,.86,P);}
float radius(){return .121+.105*heat()+.005*sin(TIME*6.);}
vec2 center(){
  vec2 c=tilt*.084+vec2(.025*sin(T*.73),.031*cos(T*1.17));
  vec2 delta=fingers[0].xy-c;
  c+=delta*.42*exp2(-sq(delta)*4.);
  return c*(1.-smoothstep(0.,.35,R));
}
vec2 spin(vec2 q){
  return rot(.51*TIME+3.8*length(q)+.21*sin(8.*length(q)-TIME*2.))*q;
}
`,
  flow: `
void drive(vec2 v,inout vec2 force,inout float source){
  vec2 q=p-center();
  float r=length(q);
  vec2 unit=q/max(r,.01);
  vec2 j=spin(q);
  float stream=gauss((j.x+.038*sin(17.*j.y+T*2.))*12.);
  float belt=gauss((r-radius())*16.);
  source=stream*(1.4+.72*sin(j.y*32.-TIME*4.))+belt*.71;
  force=-unit*(.48+stream)+perp(unit)*(.62+belt*.7);
  force+=.76*(noise2(q*7.-TIME*.36)-.5);
}`,
  paint: `
// An inclined sheet of orbiting incandescent metal. Its front lip passes
// over the star while the far side disappears behind it.
vec3 ring(vec2 q,float rad,float ink){
  float l=length(q*vec2(1.,4.1));
  float r=l-rad*1.42;
  vec2 st=rot(-TIME*1.5+l*4.)*(q*vec2(4.,16.));
  float gas=folds(st*2.);
  r+=.043*(gas-.46);
  float a=gauss(r*10.)*(.16+gas*.6+ink*.27);
  a+=gauss(r*70.)*(.48+gas)+.55*gauss((r-.042)*163.);
  a+=gauss((r-.091)*100.)*gas;
  a+=.31*gauss(q.y*102.)*gauss(q.x*1.7);
  return gold(a*.95);
}
// Polar-coordinate streaks, each on its own orbit and lifetime.
float sparks(vec2 q,float r,float a,float radiusNow){
  float v=0.;
  for(int j=0;j<3;j++){
    if(LOW>.5 && j>0) break;
    float k=float(j);
    float lanes=51.+k*19.;
    float phi=(a/TAU+.5)*lanes+TIME*(.48+k*.29);
    float id=mod(floor(phi),lanes);
    vec2 seed=noise2(vec2(id,k*13.)+.5);
    float life=1.-fract(seed.x+TIME*(.21+.52*seed.y));
    float rr=radiusNow+life*life*.72;
    float len=.007+.027*life*seed.y;
    if(R>0.){
      rr=radiusNow*.7+(1.-pow(1.-R,3.))*(.45+seed.x*.85);
      len+=.071*(1.-R);
    }
    vec2 d=vec2((fract(phi)-.5)*TAU*r/lanes, r-rr);
    v+=gauss(d.x/(.0013+PX*.6))*gauss(d.y/len)*(.3+seed.y)*sin(life*3.14159);
  }
  return v;
}
float bolt(vec2 q,vec2 tip,float k){
  float h=sat(dot(q,tip)/max(sq(tip),.0001));
  float jitter=folds(vec2(h*12.,k+T*15.))-.5;
  vec2 d=q-tip*h-perp(tip)*(.32*jitter*sin(h*3.14159));
  float dist=length(d);
  return .84*gauss(dist/(.002+PX))+.71*exp2(-dist*92.)+.28*glint(q-tip);
}
vec3 paint(float ink,vec2 v){
  vec2 c=center();
  vec2 q=p-c;
  float h=heat();
  h*=h;
  float rad=radius();
  float r=length(q);
  float d=r-rad;
  vec2 dir=q/max(.0001,r);
  float a=atan(q.y,q.x+.00001);
  float flash=pulse(p);
  float blast=1.-pow(1.-R,2.4);
  float shock=r-1.24*blast;
  vec2 z=q+.026*v-.028*flash*dir;
  vec2 j=spin(z);
  float fog=folds(j*6.-v*.32+TIME*.18);
  float funnel=j.x+.039*sin(17.*j.y+T*2.)+.092*(fog-.5);
  float jets=gauss(funnel*9.)*(.24+.69*fog);
  float thread=.5+.5*cos(218.*funnel+fog*8.);
  jets+=gauss(funnel*23.)*(.33+thread*thread*.74);
  jets+=gauss((funnel+.09)*166.)*.48;
  jets*=.75+.25*cos(length(j)*32.+TIME*6.);
  float corona=folds(dir*3.4+q*4.-v*.31-TIME*.57);
  float rim=d-.062*(corona-.43);
  float glare=exp2(-abs(d)*(9.-h*3.));
  float energy=(.16+.44*h)*glare+jets*(.51+ink*.64)+ink*.35;
  energy+=gauss(rim*30.)*(.83+corona)+gauss(rim*123.)*.91;
  energy+=.32*gauss(d*8.)*sin(19.*d+1.4)*corona;
  vec3 col=vec3(.012,.006,.019)+gold(energy);
  col+=vec3(1.,.49,.16)*(.49*motes(p,16.,.45)+.34*motes(p,8.,-.18));
  vec2 orbit=rot(.38+.27*sin(T*.29)+tilt.x*.44)*q;
  orbit.y+=.009*sin(orbit.x*9.-TIME*2.);
  vec3 disk=ring(orbit,rad,ink);
  col+=disk*smoothstep(-.012,.011,orbit.y);
  if(d<.004){
    vec2 xy=q/rad;
    vec3 normal=vec3(xy,sqrt(max(0.,1.-dot(xy,xy))));
    vec2 uv1=rot(TIME*.4)*xy*2.45+normal.z*1.24;
    float lava=folds(uv1+v*.49+TIME*.41);
    float seam=folds(uv1*1.6+lava*1.93-TIME*.47);
    float molten=gauss((seam-.52)*16.);
    float fresnel=pow(1.-normal.z,3.);
    float core=.095+lava*lava*.85+molten*.66+1.45*fresnel;
    core+=h*(.53+1.72*normal.z+.85*lava)+.26*ink;
    vec3 sphere=gold(core)+vec3(1.,.57,.16)*gauss(d*172.);
    col=mix(col,sphere,1.-smoothstep(-PX,PX,d));
  }
  col+=disk*(1.-smoothstep(-.012,.011,orbit.y))*.92;
  float fire=sparks(q,r,a-2.7*r*(1.-blast),rad);
  col+=vec3(1.,.72,.3)*fire*(.63+.65*h+blast);
  float lightning=0.;
  for(int i=0;i<3;i++){
    if(fingers[i].x>-4.) lightning+=bolt(q,fingers[i].xy-c,float(i)*16.);
  }
  if(age<.55) lightning+=exp2(-age*6.)*bolt(q,hit-c,17.);
  float loops=gauss((d-.058-.021*sin(a*11.-T*6.)-.066*corona)*89.);
  col+=mix(vec3(1.,.71,.38),ice,.83)*(lightning+flash*.42+SURGE*loops*1.3);
  col+=ice*(.52*SURGE+params.z*.24)*gauss((rim-.048)*135.);
  col+=vec3(1.,.71,.39)*glint(vec2(abs(orbit.x)-rad*1.44,orbit.y))*(.48+.31*sin(TIME*5.));
  if(charm<3. && R==0.){
    float pop=smoothstep(.0,.36,charm)*(1.-smoothstep(2.38,3.,charm));
    vec2 path=rot(.86)*q*vec2(1.,1.65);
    float orbitSize=rad+.158;
    float lane=length(path)-orbitSize;
    float phase=charm*5.2;
    vec2 moon=vec2(cos(phase),sin(phase))*orbitSize;
    float shine=glint((path-moon)*.58)+glint((path+moon)*.79);
    col+=pop*(.52*ice*gauss(lane*223.)+ice*shine+vec3(.2,.65,1.)*gauss(lane*42.)*.33);
  }
  if(R>0.){
    float split=shock+.061*(fog-.5);
    float open=1.-smoothstep(-.085,.048,split);
    float wave=gauss(split*17.);
    float rays=pow(n(dir*52.),4.);
    vec3 flare=vec3(1.,.77,.51)*exp2(-abs(shock)*5.)*(.56+rays);
    flare+=ice*gauss(split*68.)+wave*lightTint;
    flare+=gauss(q.y*36.)*exp2(-R*7.)*2.;
    vec3 img=picture(dir*.091*wave*(1.-R));
    col=mix(drift(col),img,open)+(flare+fire*vec3(1.,.64,.34))*(1.-smoothstep(.51,.96,R));
    col=mix(col,picture(vec2(0)),smoothstep(.81,1.,R));
  }
  return col;
}`,
});
