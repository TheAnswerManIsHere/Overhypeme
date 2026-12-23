/**
 * @purpose The ink solver, shader stage and note rack that the star and honey shows are built on (plan docs/plans/PLAN_DRAWING_SHOW_LIVE.md).
 * @subsystem visual-pipeline
 */
import type { FrameState, Show, ShowContext, ShowPicture, SoundPort } from "../types";

export type Beat = FrameState & {
  down: boolean;
  reward: boolean;
  finale: boolean;
  shake: boolean;
  speed: number;
  // Positive toward the dipping edge, in screen coordinates.
  lean: { x: number; y: number };
  effort: number;
  overtime: number;
  low: boolean;
  aspect: number;
};

export class Sound {
  private rig: { port: SoundPort; bus: GainNode; voices: Set<OscillatorNode> } | null = null;
  private limit = 32;
  constructor(private port: () => SoundPort | null) {}
  // The host's current sound, or null. The bus stays connected until the
  // sound is replaced or the show ends, however long the silence.
  private live() {
    const port = this.port();
    if (port === (this.rig?.port ?? null)) return this.rig;
    this.dispose();
    if (!port) return null;
    const bus = port.audio.createGain();
    // Leave room for overlapping gestures. The host limits the sum.
    bus.gain.value = 0.85;
    bus.connect(port.out);
    return (this.rig = { port, bus, voices: new Set() });
  }
  private voice({ port, bus, voices }: NonNullable<typeof this.rig>, type: OscillatorType, hz: number) {
    const osc = port.audio.createOscillator();
    const gain = port.audio.createGain();
    osc.type = type;
    osc.frequency.value = hz;
    gain.gain.value = 0;
    osc.connect(gain).connect(bus);
    voices.add(osc);
    osc.onended = () => {
      osc.disconnect();
      gain.disconnect();
      voices.delete(osc);
    };
    return { osc, gain: gain.gain };
  }
  // Reserve a chord even if a flurry of touches filled the rack.
  finale() {
    this.limit += 12;
  }
  note(
    hz: number,
    volume: number,
    duration: number,
    delay = 0,
    end = hz,
    type: OscillatorType = "sine",
  ) {
    const rig = this.live();
    if (!rig || rig.voices.size >= this.limit) return;
    const { osc, gain } = this.voice(rig, type, hz);
    const t = rig.port.audio.currentTime + delay;
    osc.frequency.setValueAtTime(hz, t);
    osc.frequency.exponentialRampToValueAtTime(end, t + duration * 0.44);
    gain.setValueAtTime(0, t);
    gain.linearRampToValueAtTime(volume, t + 0.012);
    gain.exponentialRampToValueAtTime(0.0001, t + duration);
    osc.start(t);
    osc.stop(t + duration + 0.01);
  }
  dispose() {
    const rig = this.rig;
    this.rig = null;
    if (!rig || rig.port.audio.state === "closed") return;
    const { bus, voices } = rig;
    const now = rig.port.audio.currentTime;
    bus.gain.setValueAtTime(bus.gain.value, now);
    bus.gain.linearRampToValueAtTime(0, now + 0.12);
    for (const osc of voices) osc.stop(now + 0.14);
    setTimeout(() => bus.disconnect(), 200);
  }
}

interface Scene {
  // Extra texture holds the portrait distance field or the water surface.
  data?: { width: number; height: number; bytes: Uint8Array };
  update(b: Beat, uniforms: Float32Array): void;
}

type Design = {
  wink: string;
  /** How strongly this design feels a tilt; 1 unless set. */
  tiltGain?: number;
  /** How big a tap's ring and sparks are; 0.8 unless set, above 1 for the full burst. */
  tapForce?: number;
  setup(ctx: ShowContext, sound: Sound): Scene;
  shared: string;
  flow: string;
  paint: string;
};

const vertex = `#version 300 es
out vec2 uv;
void main(){
  uv=vec2((gl_VertexID<<1)&2, gl_VertexID&2);
  gl_Position=vec4(uv*2.-1.,0.,1.);
}`;

const preface = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 uv;
out vec4 color;
uniform sampler2D field, grain, photo, extra;
uniform vec4 clockData, screenData, action, params, fingers[3];
uniform vec2 tilt, crop, work;
#define EFFORT work.x
#define OVERTIME work.y
uniform float charm; // elapsed time since the secret gesture
uniform vec3 tint, lightTint;
#define T clockData.x
#define DT clockData.y
#define P clockData.z
#define R clockData.w
#define A screenData.xy
#define PX screenData.z
#define LOW screenData.w
#define hit action.xy
#define age action.z
#define powerHit action.w
const float TAU=6.2831853;
const vec3 ice=vec3(.14,.85,1.);
vec2 p=vec2(0.);
float sat(float x){return clamp(x,0.,1.);}
vec2 perp(vec2 q){return vec2(-q.y,q.x);}
mat2 rot(float a){float c=cos(a),s=sin(a);return mat2(c,s,-s,c);}
float sq(vec2 x){return dot(x,x);}
float gauss(float x){return exp2(-x*x);}
float hash(vec2 q){
  vec3 h=fract(q.xyx*vec3(.1031,.1030,.0973));
  h+=dot(h,h.yzx+33.33);
  return fract((h.x+h.y)*h.z);
}
vec2 noise2(vec2 q){return texture(grain,q/128.).rg;}
float n(vec2 q){return noise2(q).x;}
float folds(vec2 q){
  mat2 m=mat2(1.64,1.23,-1.23,1.64);
  float a=.54*n(q)+.27*n(m*q)+.13*n(m*m*q);
  if(LOW<.5) a+=.06*n(m*m*m*q);
  return a;
}
vec3 gold(float x){
  x=max(0.,x);
  return 1.-exp2(-vec3(2.5*x,.76*x*x,.105*x*x*x));
}
float glint(vec2 q){
  return .00005/(.000036+sq(q))+.6*exp2(-130.*min(abs(q.x),abs(q.y))-19.*length(q));
}
float motes(vec2 q,float scale,float speed){
  q*=scale;
  q.y-=T*speed;
  vec2 id=floor(q);
  vec2 r=noise2(id+.5);
  vec2 d=fract(q)-.18-.64*r;
  float b=.5+.5*sin(T*2.7+r.y*88.);
  return (gauss(length(d)/(.014+.042*b+PX*scale*.45))+.09*exp2(-65.*sq(d)))*b*smoothstep(.35,.95,r.x);
}
float pulse(vec2 q){
  return powerHit*gauss((length(q-hit)-age*.52)/.026)*exp2(-age*3.4);
}
vec2 vel(vec4 v){return (v.rg-128./255.)*2.;}
`;

// RG = velocity, B = dye, A = signed pressure. Semi-Lagrangian transport
// with a damped pressure wave. All targets are linearly filterable RGBA8.
const stepInk = `
void main(){
  p=(uv-.5)*A;
  vec2 dx=1./vec2(textureSize(field,0));
  vec2 x=vec2(dx.x,0), y=vec2(0,dx.y);
  vec4 l=texture(field,uv-x),r=texture(field,uv+x);
  vec4 b=texture(field,uv-y),u=texture(field,uv+y);
  vec4 here=texture(field,uv);
  float dt=min(.034,DT), k=min(dt*60.,1.35);
  vec2 departure=uv-vel(here)*dt/A;
  vec4 adv=texture(field,departure);
  // Diffuse sharp dye boundaries before they turn into pixel staircases.
  float mean=(l.b+r.b+u.b+b.b)*.25;
  vec2 v=mix(vel(adv),vel((l+r+b+u)*.25),.18*k);
  float press=(adv.a-128./255.)*.86-.21*k*(r.r-l.r+u.g-b.g);
  v-=.44*k*vec2(r.a-l.a,u.a-b.a);
  float dye=mix(adv.b,mean,.22*k);
  vec2 force=vec2(0.);
  float source=0.;
  drive(v,force,source);
  v+=dt*(force+tilt*.26);
  v*=exp2(-dt*1.45);
  for(int i=0;i<3;i++){
    vec2 d=p-fingers[i].xy;
    float w=exp2(-sq(d)*115.);
    vec2 drag=fingers[i].zw;
    v+=k*w*(.24*drag + perp(d)*(2.35-29.*dot(perp(d),drag)));
    source+=w*3.9;
  }
  vec2 d=p-hit;
  float shock=powerHit*exp2(-age*6.-sq(d)*29.);
  v+=k*(perp(d)*1.52+d*.53)*shock;
  source+=shock*5.;
  v/=max(1.,length(v)*1.09);
  dye=clamp(dye*exp2(-dt*1.65)+source*dt,0.,1.);
  color=vec4(v*.5+128./255.,dye,press+128./255.);
}`;

const pictureHelpers = `
vec3 picture(vec2 bend){
  return texture(photo,.5+(uv-.5+bend/A)*crop).rgb;
}
vec3 drift(vec3 rgb){
  return mix(rgb,tint*length(rgb)+lightTint*rgb.g,R*.75);
}
`;

const finish = `
void main(){
  p=(uv-.5)*A;
  if(R>=1.){ color=vec4(picture(vec2(0)),1.); return; }
  vec4 data=texture(field,uv);
  vec3 rgb=paint(data.b,vel(data));
  if(powerHit>0. && age<1.18 && R==0.){
    float burst=powerHit>1. ? 1. : .43;
    vec2 d=p-hit;
    float r=length(d);
    float lane=(atan(d.y,d.x+.00001)/TAU+.5)*28.+age*3.;
    vec2 seed=noise2(vec2(mod(floor(lane),28.),17.)+.5);
    float radius=burst*(.13+.45*seed.x)*(1.-exp2(-age*4.7));
    vec2 delta=vec2((fract(lane)-.5)*r*.224,r-radius);
    float spark=burst*glint(delta*1.82)*smoothstep(.01,.085,age)*(1.-smoothstep(.26,1.17,age));
    rgb+=mix(vec3(1.,.65,.14),ice,step(.68,seed.y))*spark;
  }
  color=vec4(rgb+(hash(gl_FragCoord.xy)-.5)/255.,1.);
}`;

export function stageShow(design: Design): Show {
  let gl: WebGL2RenderingContext;
  let ctx: ShowContext;
  let picture: ShowPicture | null = null;
  let sound: Sound | undefined;
  let scene: Scene;
  let quality = 0,
    width = 1,
    height = 1,
    gridW = 0,
    gridH = 0;
  const cleanup: Array<() => void> = [];
  const params = new Float32Array(4);
  const fingers = new Float32Array(12);
  let impact = { x: 0, y: 0, t: -10, force: 0 };
  let revealed = false,
    lastShake = -10,
    lastTap = -10,
    lastWink = -10;
  let taps = 0,
    overtimeSeconds = 0;
  let front = 0;
  const buffers: WebGLFramebuffer[] = [];
  const textures: WebGLTexture[] = [];

  function shader(type: number, code: string) {
    const s = gl.createShader(type)!;
    cleanup.push(() => gl.deleteShader(s));
    gl.shaderSource(s, code);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS))
      throw Error(gl.getShaderInfoLog(s) || "Shader failed");
    return s;
  }
  function program(vs: WebGLShader, source: string) {
    const fs = shader(gl.FRAGMENT_SHADER, preface + design.shared + source);
    const prog = gl.createProgram()!;
    cleanup.push(() => gl.deleteProgram(prog));
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS))
      throw Error(gl.getProgramInfoLog(prog) || "Link failed");
    gl.useProgram(prog);
    const loc = (name: string) => gl.getUniformLocation(prog, name);
    ["field", "grain", "photo", "extra"].forEach((name, i) =>
      gl.uniform1i(loc(name), i),
    );
    const tint = loc("tint"), lightTint = loc("lightTint");
    const charm = loc("charm");
    const clock = loc("clockData"),
      screen = loc("screenData"),
      crop = loc("crop");
    const finger = loc("fingers[0]"),
      tilt = loc("tilt"),
      work = loc("work"),
      action = loc("action"),
      custom = loc("params");
    return (s: Beat) => {
      gl.useProgram(prog);
      const m = Math.min(width, height);
      const ratio = picture ? (s.aspect * picture.height) / picture.width : 1;
      const palette = picture?.palette ?? [];
      gl.uniform3fv(tint, palette[0] ?? [1, 1, 1]);
      gl.uniform3fv(lightTint, palette[2] ?? palette[0] ?? [1, 1, 1]);
      gl.uniform1f(charm, s.t - lastWink);
      gl.uniform2f(crop, Math.min(1, ratio), Math.min(1, 1 / ratio));
      gl.uniform4f(clock, s.t, s.dt, s.progress, s.reveal);
      gl.uniform4f(screen, width / m, height / m, 1 / m, Number(s.low));
      gl.uniform2f(tilt, s.lean.x, -s.lean.y);
      gl.uniform2f(work, s.effort, s.overtime);
      gl.uniform4fv(finger, fingers);
      gl.uniform4fv(custom, params);
      gl.uniform4f(action, impact.x, impact.y, s.t - impact.t, impact.force);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, textures[front]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
  }
  let flow: ReturnType<typeof program>, draw: ReturnType<typeof program>;

  function texture(unit: number, repeat = false) {
    const tex = gl.createTexture()!;
    cleanup.push(() => gl.deleteTexture(tex));
    textures.push(tex);
    gl.activeTexture(gl.TEXTURE0 + unit);
    const target = gl.TEXTURE_2D;
    gl.bindTexture(target, tex);
    gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(
      target,
      gl.TEXTURE_WRAP_S,
      repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE,
    );
    gl.texParameteri(
      target,
      gl.TEXTURE_WRAP_T,
      repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE,
    );
  }
  function upload(w: number, h: number, bytes: Uint8Array | null) {
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      w,
      h,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      bytes,
    );
  }
  function grid() {
    const size = Math.min(quality === 2 ? 72 : 176, Math.min(width, height));
    const scale = Math.min(
      size / Math.min(width, height),
      512 / Math.max(width, height),
    );
    const w = Math.max(1, Math.round(width * scale)),
      h = Math.max(1, Math.round(height * scale));
    if (gridW === w && gridH === h) return;
    gridW = w;
    gridH = h;
    gl.activeTexture(gl.TEXTURE0);
    for (let i = 0; i < 2; i++) {
      gl.bindTexture(gl.TEXTURE_2D, textures[i]);
      upload(w, h, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, buffers[i]);
      gl.framebufferTexture2D(
        gl.FRAMEBUFFER,
        gl.COLOR_ATTACHMENT0,
        gl.TEXTURE_2D,
        textures[i],
        0,
      );
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
        throw Error("No ink target");
      gl.clearColor(128 / 255, 128 / 255, 0, 128 / 255);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  function dispose() {
    sound?.dispose();
    sound = undefined;
    if (gl) gl.useProgram(null);
    while (cleanup.length) cleanup.pop()!();
    // Browsers allow only so many at once, and one is otherwise held until the canvas is collected.
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
  }
  return {
    init(context) {
      ctx = context;
      const gpu = ctx.canvas.getContext("webgl2", {
        alpha: false,
        antialias: false,
        depth: false,
      });
      if (!gpu) throw Error("WebGL2 unavailable");
      gl = gpu;
      try {
        gl.disable(gl.DITHER);
        const vs = shader(gl.VERTEX_SHADER, vertex);
        flow = program(vs, design.flow + stepInk);
        draw = program(vs, pictureHelpers + design.paint + finish);
        for (let i = 0; i < 2; i++) {
          texture(0);
          const fb = gl.createFramebuffer()!;
          buffers.push(fb);
          cleanup.push(() => gl.deleteFramebuffer(fb));
        }
        texture(1, true);
        const noise = new Uint8Array(128 * 128 * 4);
        let seed = 71;
        for (let i = 0; i < noise.length; i++) {
          seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
          noise[i] = seed >>> 24;
        }
        upload(128, 128, noise);
        texture(2);
        upload(1, 1, null); // the picture, once it has loaded
        sound = new Sound(() => ctx.sound());
        scene = design.setup(ctx, sound);
        texture(3);
        const d = scene.data;
        upload(d?.width ?? 1, d?.height ?? 1, d?.bytes ?? null);
        grid();
      } catch (error) {
        dispose();
        throw error;
      }
    },
    resize(w, h, scale) {
      ctx.canvas.width = width = Math.max(1, Math.round(w * scale));
      ctx.canvas.height = height = Math.max(1, Math.round(h * scale));
      grid();
    },
    setQuality(level) {
      quality = level;
      if (scene) grid();
    },
    setPicture(p) {
      picture = p;
      gl.activeTexture(gl.TEXTURE2);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, p.image);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    },
    frame(s) {
      const { input, t } = s;
      const down = input.downs[0];
      const shake = input.shake > 0.42 && t - lastShake > 1.2;
      if (shake) lastShake = t;
      let reward = !!input.longPress || shake;
      const finale = !revealed && s.reveal > 0;
      revealed ||= finale;
      const m = Math.min(width, height);
      const target = input.longPress ?? down ?? { x: 0.5, y: 0.5 };
      if (!revealed && (reward || down)) {
        impact = {
          x: ((target.x - 0.5) * width) / m,
          y: ((0.5 - target.y) * height) / m,
          t,
          force: reward ? 2.5 : (design.tapForce ?? 0.8),
        };
        const tapPulse = t - lastTap > 0.26;
        if (down) {
          taps = t - lastTap < 0.42 ? taps + 1 : 1;
          lastTap = t;
        }
        if ((taps >= 3 || input.pointers.length >= 2 || reward) && t - lastWink > 8) {
          ctx.wink(design.wink);
          impact.force = 3;
          reward = true;
          lastWink = t;
          taps = 0;
        }
        if (reward || tapPulse) ctx.haptic(reward ? [12, 42, 18] : 8);
      }
      if (finale) {
        sound?.finale();
        ctx.haptic([18, 55, 28]);
      }
      let speed = 0;
      fingers.fill(0);
      for (let i = 0; i < 3; i++) {
        const pt = input.pointers[i];
        fingers[i * 4] = -9;
        if (!pt) continue;
        const vx = (pt.vx * width) / m,
          vy = (-pt.vy * height) / m;
        const len = Math.hypot(vx, vy);
        speed = Math.max(speed, Math.min(1, len));
        fingers[i * 4] = ((pt.x - 0.5) * width) / m;
        fingers[i * 4 + 1] = ((0.5 - pt.y) * height) / m;
        fingers[i * 4 + 2] = vx / Math.max(1, len);
        fingers[i * 4 + 3] = vy / Math.max(1, len);
      }
      // Fast around rest, bounded at steep angles. The host already
      // smooths both axes. Only activity, never completion, runs on time.
      overtimeSeconds = s.longWait ? overtimeSeconds + s.dt : 0;
      const beat = {
        lean: {
          x: Math.tanh(1.4 * (design.tiltGain ?? 1) * input.tilt.x),
          y: Math.tanh(1.4 * (design.tiltGain ?? 1) * input.tilt.y),
        },
        effort: Math.min(1, Math.max(0, (t - 42) / 46)),
        overtime: s.longWait
          ? 0.4 + 0.6 * Math.min(1, overtimeSeconds / 27)
          : 0,
        ...s,
        speed,
        down: !!down,
        shake,
        reward,
        finale,
        low: quality === 2,
        aspect: width / height,
      };
      scene.update(beat, params);
      if (scene.data?.height === 1) {
        gl.activeTexture(gl.TEXTURE3);
        gl.texSubImage2D(
          gl.TEXTURE_2D,
          0,
          0,
          0,
          scene.data.width,
          1,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          scene.data.bytes,
        );
      }
      if (s.reveal < 1) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, buffers[1 - front]);
        gl.viewport(0, 0, gridW, gridH);
        flow(beat);
        front = 1 - front;
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, width, height);
      draw(beat);
    },
    dispose,
  };
}
