/**
 * @purpose The celebrations' few WebGL2 helpers: a program, a screen-filling triangle, instanced quads for sparks (docs/plans/PLAN_PURCHASE_CELEBRATION.md).
 * @subsystem membership
 */
export type GL = WebGL2RenderingContext;

export interface Program { use(): void; u(name: string): WebGLUniformLocation | null; attr(name: string): number; dispose(): void }

export function program(gl: GL, vs: string, fs: string): Program {
  const p = gl.createProgram()!;
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, `#version 300 es\nprecision highp float;\n${src}`);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s) ?? "shader");
    gl.attachShader(p, s);
    gl.deleteShader(s);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(p) ?? "link");
  const known = new Map<string, WebGLUniformLocation | null>();
  return {
    use: () => gl.useProgram(p),
    u(name) { if (!known.has(name)) known.set(name, gl.getUniformLocation(p, name)); return known.get(name)!; },
    attr: (name) => gl.getAttribLocation(p, name),
    dispose: () => gl.deleteProgram(p),
  };
}

/** Covers the screen; `p` is the place in story units: 1 is the width of the poster, y up, 0 in the middle. */
export const SCREEN_VS = `uniform vec2 uHalf; out vec2 p;
void main(){ vec2 q = vec2(gl_VertexID==1?3.:-1., gl_VertexID==2?3.:-1.); p = q*uHalf; gl_Position = vec4(q,0.,1.); }`;

export const NOISE = `
float hash(vec2 q){ q = fract(q*vec2(123.34,456.21)); q += dot(q,q+45.32); return fract(q.x*q.y); }
float noise(vec2 q){ vec2 i=floor(q), f=fract(q); f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y); }
float fbm(vec2 q){ float a=.5,s=0.; for(int i=0;i<4;i++){ s+=a*noise(q); q=q*2.03+7.1; a*=.5; } return s; }`;

/** One moving ember. Velocities are in story units a second. */
interface Spark { x: number; y: number; vx: number; vy: number; life: number; age: number; size: number; heat: number }
export interface Sparks {
  burst(x: number, y: number, count: number, speed: number, opts?: { up?: number; life?: number; size?: number }): void;
  draw(dt: number, half: [number, number], gravity: [number, number]): void;
  dispose(): void;
}

export function createSparks(gl: GL, max: number): Sparks {
  const prog = program(gl, `
in vec4 aPos; in vec3 aLook; uniform vec2 uHalf; out vec2 q; out vec2 look;
void main(){ vec2 c = vec2(gl_VertexID&1, gl_VertexID>>1)*2.-1.; q=c; look=aLook.yz;
  float sp=length(aPos.zw); vec2 d = sp>1e-4? aPos.zw/sp : vec2(1,0); vec2 n=vec2(-d.y,d.x);
  vec2 w = aPos.xy + d*c.x*(aLook.x+sp*.018) + n*c.y*aLook.x; gl_Position=vec4(w/uHalf,0.,1.); }`, `
in vec2 q; in vec2 look; out vec4 o;
void main(){ float a = exp(-3.5*dot(q,q))-.03; if(a<=0.) discard; a*=look.x;
  vec3 c = mix(vec3(1.,.22,.03), vec3(1.,.86,.6), look.y*look.x); o=vec4(c*a*1.6, 0.); }`);
  const vao = gl.createVertexArray(), buf = gl.createBuffer(), data = new Float32Array(max * 7);
  gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW);
  for (const [name, size, at] of [["aPos", 4, 0], ["aLook", 3, 16]] as const) {
    const a = prog.attr(name);
    gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, size, gl.FLOAT, false, 28, at); gl.vertexAttribDivisor(a, 1);
  }
  gl.bindVertexArray(null);
  let live: Spark[] = [];
  return {
    burst(x, y, count, speed, { up = 0, life = 0.9, size = 0.006 } = {}) {
      for (let i = 0; i < count && live.length < max; i++) {
        const a = Math.random() * Math.PI * 2, s = speed * Math.pow(Math.random(), 1.6);
        live.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s + up * Math.random(), life: life * (0.4 + Math.random()), age: 0, size: size * (0.5 + Math.random()), heat: Math.random() });
      }
    },
    draw(dt, half, g) {
      live = live.filter((s) => (s.age += dt) < s.life);
      if (!live.length) return;
      const drag = Math.exp(-dt * 1.4);
      live.forEach((s, i) => {
        s.vx = s.vx * drag + g[0] * dt; s.vy = s.vy * drag + g[1] * dt; s.x += s.vx * dt; s.y += s.vy * dt;
        if (s.y < -half[1] && s.vy < 0) { s.vy *= -0.35; s.y = -half[1]; }
        data.set([s.x, s.y, s.vx, s.vy, s.size, 1 - s.age / s.life, s.heat], i * 7);
      });
      prog.use(); gl.uniform2f(prog.u("uHalf"), ...half);
      gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, live.length * 7);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, live.length);
      gl.disable(gl.BLEND); gl.bindVertexArray(null);
    },
    dispose() { prog.dispose(); gl.deleteBuffer(buf); gl.deleteVertexArray(vao); },
  };
}
