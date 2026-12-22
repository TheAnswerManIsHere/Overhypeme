/**
 * @purpose Spin a portrait out of living threads of gold.
 * @subsystem visual-pipeline
 */
import { entry } from "./common";

// Paths in a 1000-unit square. Both profiles face the light at upper right.
// Quadratics after the initial move. A second set of paths engraves the
// brow, cheek, mane and collar without punching through the silhouette.
// prettier-ignore
const human = [
  35,952, 91,852,257,769, 316,727,363,666, 405,592,373,501,
  294,471,240,367, 276,387,301,381, 212,319,192,226,
  251,267,325,262, 205,186,233,92, 310,186,470,116,
  629,48,706,116, 758,157,692,229, 698,205,683,189,
  663,208,670,242, 678,292,708,325, 716,336,697,364,
  695,375,759,424, 780,444,733,456, 722,460,740,486,
  746,495,720,508, 746,517,731,530, 714,545,733,568,
  755,616,695,622, 639,624,586,618, 560,675,616,717,
  814,777,894,930, 554,874,299,941, 146,973,35,952,
];
const humanLines = [
  [591, 358, 635, 344, 688, 334, 657, 390, 612, 367],
  [626, 370, 653, 368, 665, 350],
  [536, 572, 587, 610, 659, 621],
  [379, 498, 391, 431, 438, 404, 473, 388, 480, 457],
  [399, 476, 434, 415, 456, 446],
  [714, 510, 684, 497, 671, 510],
  [250, 790, 466, 745, 571, 662],
  [195, 865, 396, 771, 577, 773, 735, 779, 863, 927],
  [332, 371, 425, 238, 540, 248, 626, 247, 678, 185],
  [321, 288, 505, 281, 654, 154],
];
// prettier-ignore
const pet = [
  59,929, 175,832,243,697, 201,743,143,744,
  239,667,270,545, 238,576,195,578, 286,478,296,386,
  279,264,315,57, 409,106,488,282,
  520,271,560,272, 572,198,647,119, 677,212,651,312,
  709,350,729,395, 744,423,874,385, 935,375,910,438,
  895,475,854,496, 848,539,764,569, 739,588,701,607,
  633,632,580,624, 545,715,672,789, 738,832,750,946,
  520,905,355,934, 185,967,59,929,
];
const petLines = [
  [325, 352, 312, 240, 333, 139, 414, 261, 435, 325, 379, 280, 325, 352],
  [607, 287, 614, 228, 634, 198],
  [567, 405, 610, 369, 676, 376, 645, 421, 587, 406],
  [617, 404, 638, 403, 648, 383],
  [825, 405, 853, 451, 890, 454],
  [858, 490, 776, 547, 699, 508, 671, 493, 666, 470],
  [440, 492, 496, 585, 603, 619],
  [255, 670, 356, 623, 389, 543],
  [223, 750, 446, 821, 573, 691],
  [194, 790, 402, 884, 593, 720],
];

function portrait(isPet: boolean) {
  const size = 384,
    count = size * size;
  const bytes = new Uint8Array(count * 4);
  const crossings = new Uint8Array(count);
  const edge = new Float32Array(count).fill(10000);
  const etch = new Float32Array(count).fill(24 * 24);
  function trace(path: number[], outline: boolean) {
    const out = outline ? edge : etch,
      radius = outline ? 100 : 24;
    const unit = size / 1000;
    for (let i = 0; i < path.length - 2; i += 4) {
      const [x, y, cx, cy, ex, ey] = path.slice(i, i + 6).map((k) => k * unit);
      let a = x,
        b = y;
      for (let j = 1; j <= 10; j++) {
        const t = j / 10,
          u = 1 - t;
        const X = x * u * u + 2 * cx * t * u + ex * t * t,
          Y = y * u * u + 2 * cy * t * u + ey * t * t;
        const dx = X - a,
          dy = Y - b,
          len = dx * dx + dy * dy || 1;
        const left = Math.max(0, Math.floor(Math.min(a, X) - radius));
        const right = Math.min(size, Math.ceil(Math.max(a, X) + radius));
        const bottom = Math.min(size, Math.ceil(Math.max(b, Y) + radius));
        for (
          let row = Math.max(0, Math.floor(Math.min(b, Y) - radius));
          row < bottom;
          row++
        ) {
          if (outline && row < b !== row < Y)
            crossings[row * size + Math.ceil(a + (dx * (row - b)) / dy)] ^= 1;
          for (let col = left; col < right; col++) {
            const h = Math.min(
              1,
              Math.max(0, ((col - a) * dx + (row - b) * dy) / len),
            );
            const d = (col - a - dx * h) ** 2 + (row - b - dy * h) ** 2;
            const k = row * size + col;
            if (d < out[k]) out[k] = d;
          }
        }
        a = X;
        b = Y;
      }
    }
  }
  trace(isPet ? pet : human, true);
  for (const line of isPet ? petLines : humanLines) trace(line, false);
  let inside = 0;
  for (let k = 0; k < count; k++) {
    inside ^= crossings[k];
    const dist = Math.sqrt(edge[k]) * (inside ? -1 : 1);
    const code = Math.round(32768 + dist * 300);
    bytes[4 * k] = code >> 8;
    bytes[4 * k + 1] = code & 255;
    bytes[4 * k + 2] = Math.round(Math.sqrt(etch[k]) * 10);
  }
  return { width: size, height: size, bytes };
}

export default entry({
  story: "hero",
  wink: "Even your shadow has a fan club.",
  setup(ctx, sound) {
    const dog = ctx.picture.figure === "pet";
    const data = portrait(dog);
    const pad = sound.drone(146.83),
      fifth = sound.drone(220),
      string = sound.drone(440, "triangle");
    const scale = [293.66, 369.99, 440, 554.37, 587.33, 739.99, 880, 1108.73];
    let next = 0,
      index = 0,
      last = -1;
    function harp(i: number, delay = 0) {
      const hz = scale[i % scale.length];
      sound.note(hz, 0.113, 1.55, delay, hz * 1.001, "triangle");
      sound.note(hz * 2.003, 0.038, 0.86, delay + 0.024);
    }
    return {
      data,
      update(
        {
          t,
          input,
          speed,
          down,
          progress,
          reveal,
          reward,
          finale,
          lean,
          effort,
          overtime,
        },
        u,
      ) {
        u[0] = Number(dog);
        const pull = Math.min(1, Math.hypot(lean.x, lean.y));
        string(
          440 * 2 ** ((5 * lean.x - 7 * lean.y) / 12),
          (0.021 + 0.053 * pull + 0.012 * effort) * (1 - reveal),
        );
        u[2] = input.shake;
        pad(146.83, (0.049 + 0.014 * Math.sin(t * 1.1)) * (1 - reveal));
        fifth(220.3 + speed * 1.4, (0.02 + progress * 0.03) * (1 - reveal));
        if (finale) {
          [0, 2, 3, 4, 6].forEach((v, i) => harp(v, i * 0.09));
          sound.note(146.83, 0.11, 1.6);
        }
        if (reveal) return;
        if (reward) [2, 4, 6, 7].forEach((v, i) => harp(v, i * 0.07));
        else if (down || (speed > 0.17 && t - last > 0.19)) {
          harp(
            Math.max(
              0,
              Math.min(
                7,
                Math.round((1 - (input.pointers[0]?.y ?? 0.5)) * 6) + 1,
              ),
            ),
          );
          last = t;
        } else if (t >= next) {
          harp(
            [0, 2, 1, 3, 2, 0, 3, 1][index++ % 8] + Math.floor(progress * 4),
          );
          if (overtime && index % 2) harp(6, 0.22);
          next =
            t +
            (index % 4 ? 1.09 : 2.18) *
              (1.24 - progress * 0.51 - 0.16 * effort);
        }
      },
    };
  },
  shared: `
float focus(){return smoothstep(.01,.87,P);}
// Side lean banks the bust around the shoulders. Pitch pulls it
// through the loose threads, which move faster in the foreground.
float extent(){return min(1.,.91+.15*(A.y-1.))*(1.-.17*tilt.y-.09*abs(tilt.x));}
vec2 local(vec2 q){
  vec2 shift=vec2(.105*tilt.x,.14*tilt.y*min(A.y,1.3)+.012*sin(T*1.7));
  return rot(.46*tilt.x)*(q-shift)/extent();
}
// The hair and the ear end at different heights in the two paths.
float seam(){return mix(-.46,mix(.418,.443,params.x),P);}
vec2 lines(vec2 q){
  vec2 st=vec2(q.x,-q.y)+.5;
  vec3 v=texture(extra,st).rgb;
  float d=(dot(v.rg,vec2(256.,1.))*255.-32768.)/115200.;
  float margin=length(st-clamp(st,0.,1.));
  return vec2(d+margin,v.b*.0664+margin);
}
// Wind the outline into a loose vortex, then let the last coil unwind.
vec2 gather(vec2 q){
  float loose=1.-smoothstep(.03,.64,P);
  float a=loose*(5.4*exp2(-sq(q)*5.6)+.25*sin(T+q.y*6.));
  return rot(a)*q;
}
vec2 eddy(vec2 q){
  vec2 a=vec2(sin(T*.73+q.y*8.),cos(T*.92-q.x*7.));
  return a*.052 + .09*(noise2(q*4.+a*.41+T*.19)-.5);
}
`,
  flow: `
void drive(vec2 v,inout vec2 force,inout float source){
  vec2 q=local(p);
  float f=focus();
  vec2 z=gather(q+eddy(q)*(.92-.85*f));
  float d=lines(z).x;
  vec2 grad=vec2(lines(z+vec2(.007,0)).x,lines(z+vec2(0,.007)).x)-d;
  grad/=max(.004,length(grad));
  grad=rot(-atan(z.y,z.x+.0001)+atan(q.y,q.x+.0001))*grad;
  force=-grad*clamp(d*13.,-1.,1.)*(.64+.55*f)+perp(grad)*.66+eddy(q)*9.;
  source=.85*gauss(d*36.)*(.4+n(z*8.-T*.58));
  source+=gauss((q.y-seam())*34.)*gauss(q.x*3.)*2.4;
  for(int i=0;i<4;i++){
    float a=T*.66+float(i)*1.571;
    vec2 seed=.36*vec2(cos(a),sin(a*1.57))*(1.35-.44*f);
    float w=exp2(-sq(q-seed)*142.);
    force+=w*perp(q-seed)*31.;
    source+=w*2.7;
  }
}`,
  paint: `
vec3 paint(float ink,vec2 v){
  float f=focus(), span=extent();
  vec2 q=local(p);
  vec2 z=q+eddy(q)*(1.42-1.403*f)-v*(.062-.055*f);
  z=gather(z);
  z+=params.z*.04*sin(q.yx*13.+T*15.);
  for(int i=0;i<3;i++){
    vec2 delta=p-fingers[i].xy;
    z+=delta*.74*exp2(-sq(delta)*22.);
  }
  float flash=pulse(p);
  z+=flash*(q-local(hit))*.082;
  // The untwisted profile stays legible even when the loose gold
  // is still in a vortex. A shuttle works across the current row.
  vec2 guide=q+clamp(z-q,vec2(-.04),vec2(.04))*.13;
  guide+=params.z*.034*sin(q.yx*13.+T*15.);
  vec2 shape=lines(guide);
  float row=q.y-seam()+.006*sin(q.x*24.+T*3.);
  float woven=1.-smoothstep(-.009,.009,row);
  float inside=1.-smoothstep(-PX,PX,shape.x);
  vec2 signedLines=lines(z);
  float d=signedLines.x;
  float grit=folds(z*7.-v*.81+vec2(T*.27,0));
  float warp=grit-.5;
  float mask=1.-smoothstep(-.01,.01,d);
  float belt=exp2(-abs(d)*(11.+12.*f));
  float hot=gauss((d+warp*.024*(1.-f))/(.012-.009*f+PX));
  float incise=gauss(signedLines.y/(.003+PX));
  float sweep=.5+.5*sin(z.y*12.-z.x*8.-T*2.4);
  float energy=(.18+.77*ink)*(.54+.67*grit);
  energy*=belt*1.2+ink;
  energy+=hot*(.21+f*1.16)*(.57+.77*sweep);
  energy+=f*(mask*(.13+.33*grit)+incise*(.31+grit)+.22*belt);
  // Fine streamlines split and recombine as they round the forehead and cape.
  float fil=0.;
  for(int i=0;i<7;i++){
    if(LOW>.5 && i==3) break;
    float k=float(i)-3.;
    float u=sin(T*(.88+k*.05)+k*.73+q.y*6.+q.x*4.);
    float w=d+(.037-.015*f)*k*(.65+.45*u)
             +(.16-.136*f)*warp+.013*u;
    fil+=gauss(w/(.0013+PX*.62))*(.37+.42*sweep)+.12*gauss(w*94.);
  }
  energy+=fil*(.31+grit);
  // Loose strands arrive from beyond the frame, then join the profile.
  float hair=0.;
  for(int i=0;i<3;i++){
    float k=float(i);
    float h=q.y-.31+k*.26+q.x*(.31+tilt.y*.72)-tilt.x*.25+.17*sin(6.*q.x+T*1.4+k*2.)+.049*warp-v.y*.075;
    float ribbon=.5+.5*cos(h*326.+k+q.x*27.);
    hair+=gauss(h*17.)*(.09+pow(ribbon,5.))*(.6+.4*sin(T*3.+k*2.+q.x*11.));
  }
  energy+=hair*(1.-smoothstep(-.31,-.02,q.x))*(1.25-.59*f);
  float rim=gauss(shape.x/(.002+PX));
  float needle=gauss(row/(.003+PX));
  float glow=exp2(-abs(row)*38.);
  float reach=exp2(-max(0.,shape.x)*31.);
  float thread=.5+.5*cos(guide.y*271.+warp*6.+guide.x*19.);
  float relief=gauss(shape.y/(.003+PX));
  float metal=.57+grit*.81+thread*.23+.45*exp2(-abs(shape.x)*22.);
  metal*=1.-.76*relief;
  float intensity=energy*mix(.63,.16,inside);
  intensity+=rim*(.38+1.51*woven)+woven*inside*metal;
  intensity+=reach*(needle*1.55+glow*.7)+flash*.85+.035*gauss(length(q)*2.3);
  vec3 col=gold(intensity)+vec3(.014,.008,.018);
  float shuttle=q.x-.34*sin(T*3.7);
  col+=mix(vec3(1.,.91,.67),ice,.67)*reach*(needle*.91+glint(vec2(shuttle,row)*.72));
  float stars=motes(p-v*.14-tilt*.29,12.,.44)+.5*motes(q,23.,.83);
  col+=vec3(1.,.68,.31)*stars*(.54+ink+EFFORT*.6);
  vec2 eye=mix(vec2(.15,.142),vec2(.135,.107),params.x);
  float blink=pow(.5+.5*cos(T*1.67),9.);
  float star=glint((guide-eye)*.72)*woven*(.95+blink);
  col+=mix(vec3(1.,.74,.34),ice,blink)*star;
  col+=ice*flash*.42;
  // Re-polish the completed threads in travelling bands. In overtime
  // a second set of blue filaments races along the outside of the bust.
  if(EFFORT>0.){
    float polish=q.y-.48*sin(T*1.73)+q.x*.47+.06*warp;
    col+=EFFORT*vec3(1.,.73,.37)*woven*gauss(polish*12.)*(inside*.57+rim+relief);
    if(OVERTIME>0.){
      float path=shape.x-.047-.022*sin(17.*q.y+T*4.+q.x*8.);
      float chase=.5+.5*cos(12.*q.y-8.*q.x-T*5.);
      col+=ice*OVERTIME*(.2+chase)*(gauss(path*246.)+.32*gauss(path*42.)+.55*fil*reach);
    }
  }
  if(charm<3. && R==0.){
    float pop=smoothstep(0.,.35,charm)*(1.-smoothstep(2.33,3.,charm));
    vec2 at=vec2(.031+.27*tilt.x,min(.5*A.y-.096,.54*span+.13*tilt.y)+.013*sin(T*5.));
    vec2 jewel=rot(-.18-.09*sin(T*3.))*(p-at)/max(.01,pop);
    jewel.x=abs(jewel.x);
    // Three tips, a rolled brim and a glint on each finial.
    float top=abs(jewel.x-.058)*1.09-.011;
    float dist=max(max(jewel.y-top,-.046-jewel.y),jewel.x-.104-.29*jewel.y);
    float shine=.91*glint(jewel-vec2(.12,.061))+.89*glint(jewel-vec2(0.,.064));
    vec3 crown=gold(1.12+1.4*gauss((jewel.y+.036)*230.));
    col=mix(col,crown,pop*(1.-smoothstep(-PX,PX,dist)));
    col+=pop*(ice*shine+vec3(1.,.68,.27)*gauss(dist*94.));
  }
  if(R>0.){
    float front=length(q-eye)+.22*warp-.11*ink;
    float level=mix(-.29,1.63,smoothstep(0.,.98,R));
    float open=1.-smoothstep(level-.1,level+.1,front);
    col=drift(col)+mix(ice,lightTint,R)*gauss((front-level)*17.);
    vec2 bend=(v*.11+eddy(q)*.65)*(1.-R);
    col=mix(col,picture(bend),max(open,smoothstep(.77,1.,R)));
  }
  return col;
}`,
});
