/**
 * @purpose Small WebGL2 helpers for the lab's Claude samples (prototype phase, #2046): programs, render targets, ping-pong pairs and a full-screen triangle. PROTOTYPE.
 * @subsystem visual-pipeline
 */

export interface Target { tex: WebGLTexture; fbo: WebGLFramebuffer; w: number; h: number; texel: [number, number] }
export interface Pair { read: Target; write: Target; swap(): void; w: number; h: number; texel: [number, number] }
export interface Prog { p: WebGLProgram; u: Record<string, WebGLUniformLocation | null> }

export const VERT = `#version 300 es
precision highp float;
layout(location=0) in vec2 aPos;
out vec2 vUv;
void main(){ vUv = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }`;

export class GL {
  readonly gl: WebGL2RenderingContext;
  private vao: WebGLVertexArrayObject;
  private targets: Target[] = [];
  private progs: Prog[] = [];

  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl2", { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: false, preserveDrawingBuffer: true, powerPreference: "high-performance" });
    if (!gl) throw new Error("WebGL2 unavailable");
    // Half-float render targets: needed for the fluid. Without them the harness shows its still image.
    if (!gl.getExtension("EXT_color_buffer_float") && !gl.getExtension("EXT_color_buffer_half_float")) throw new Error("no float render targets");
    gl.getExtension("OES_texture_float_linear");
    this.gl = gl;
    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  }

  program(frag: string, vert = VERT): Prog {
    const gl = this.gl;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? "shader");
      return s;
    };
    const p = gl.createProgram()!;
    gl.attachShader(p, sh(gl.VERTEX_SHADER, vert));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, frag));
    gl.bindAttribLocation(p, 0, "aPos");
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? "link");
    const u: Prog["u"] = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) as number;
    for (let i = 0; i < n; i++) {
      const info = gl.getActiveUniform(p, i)!;
      const name = info.name.replace(/\[0\]$/, "");
      u[name] = gl.getUniformLocation(p, info.name);
    }
    const prog = { p, u };
    this.progs.push(prog);
    return prog;
  }

  target(w: number, h: number, linear = true, format: "rgba16f" | "rg16f" | "r16f" | "rgba8" = "rgba16f"): Target {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    const f = linear ? gl.LINEAR : gl.NEAREST;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const [ifmt, fmt, type] =
      format === "rgba8" ? [gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE]
      : format === "rg16f" ? [gl.RG16F, gl.RG, gl.HALF_FLOAT]
      : format === "r16f" ? [gl.R16F, gl.RED, gl.HALF_FLOAT]
      : [gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT];
    gl.texImage2D(gl.TEXTURE_2D, 0, ifmt, w, h, 0, fmt, type, null);
    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error(`framebuffer ${format} incomplete`);
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const t = { tex, fbo, w, h, texel: [1 / w, 1 / h] as [number, number] };
    this.targets.push(t);
    return t;
  }

  pair(w: number, h: number, linear = true, format: "rgba16f" | "rg16f" | "r16f" | "rgba8" = "rgba16f"): Pair {
    let a = this.target(w, h, linear, format), b = this.target(w, h, linear, format);
    return {
      get read() { return a; },
      get write() { return b; },
      swap() { const t = a; a = b; b = t; },
      w, h, texel: [1 / w, 1 / h],
    };
  }

  /** An RGBA8 texture from a canvas or image. */
  texture(src: TexImageSource): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }

  /** Bind textures to units in order: `bind(prog, {uA: tex, uB: tex})`. */
  use(prog: Prog, textures: Record<string, WebGLTexture> = {}): void {
    const gl = this.gl;
    gl.useProgram(prog.p);
    let unit = 0;
    for (const [name, tex] of Object.entries(textures)) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1i(prog.u[name] ?? null, unit);
      unit++;
    }
  }

  /** Draw the full-screen triangle into a target (null: the canvas). */
  draw(to: Target | null): void {
    const gl = this.gl;
    gl.bindVertexArray(this.vao);
    if (to) { gl.bindFramebuffer(gl.FRAMEBUFFER, to.fbo); gl.viewport(0, 0, to.w, to.h); }
    else { gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight); }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  freeTargets(list: Array<Target | Pair>): void {
    const gl = this.gl;
    for (const t of list) {
      const ts = "swap" in t ? [t.read, t.write] : [t];
      for (const x of ts) { gl.deleteTexture(x.tex); gl.deleteFramebuffer(x.fbo); this.targets = this.targets.filter((y) => y !== x); }
    }
  }

  dispose(): void {
    const gl = this.gl;
    for (const t of this.targets) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fbo); }
    for (const p of this.progs) gl.deleteProgram(p.p);
    this.targets = []; this.progs = [];
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}
