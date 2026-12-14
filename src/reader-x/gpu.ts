// reader-x/gpu.ts — engine X's two ways to the GPU, behind one face: WebGPU, else WebGL2. Each takes a decoded
// page (a VideoFrame or an ImageBitmap) once, makes it the size it is shown with a Lanczos-3 filter in two
// passes (across, then down: the quality the browser's own "high" resize has, done on the GPU), and keeps only
// that; and draws a frame of quads: pages, and the placeholder colour where a page has no picture yet. Runs in
// the render worker (an OffscreenCanvas).

export type Tex = { w: number; h: number; bytes: number; handle: unknown };
// text: the page's text layer, drawn over it in the same pass (a picture of the page's own size, transparent but for its text)
export type Quad = { x: number; y: number; w: number; h: number; tex: Tex | null; text?: Tex | null };
export interface Backend {
  kind: 'webgpu' | 'webgl2';
  maxDim: number;
  adapter?: string;   // the GPU's maker and family, where the browser tells (stats for nerds)
  resize(w: number, h: number): void;
  // `src` decoded at sw×sh, kept at dw×dh. Throws when the GPU has no room (the caller shrinks its budget).
  upload(src: unknown, sw: number, sh: number, dw: number, dh: number): Promise<Tex> | Tex;
  // A page's text layer as the browser painted it (an ElementImage of the canvas's own drawable child, HTML-in-canvas):
  // WebGL2 only (WebGPU's drawElementImageToTexture drew nothing, Chrome 159).
  uploadElement?(im: unknown, w: number, h: number): Tex;
  free(t: Tex): void;
  draw(ground: number[], card: number[], quads: Quad[], dim: number): void;
  // Called once if the device is lost; the backend is dead after it.
  onLost(fn: () => void): void;
  // Called when a page kept turns out grey and is kept in a quarter of the memory: the bytes given back.
  onSaved?(fn: (t: Tex, bytes: number) => void): void;
  destroy(): void;
}

const LANCZOS_WGSL = /* wgsl */ `
struct R { src: vec2f, dir: vec2f, scale: f32, pad0: f32, pad1: f32, pad2: f32 };
@group(0) @binding(0) var<uniform> r: R;
@group(0) @binding(1) var t: texture_2d<f32>;
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = array<vec2f, 3>(vec2f(-1, -1), vec2f(3, -1), vec2f(-1, 3));
  return vec4f(p[i], 0, 1);
}
fn lz(x: f32) -> f32 {
  let a = abs(x);
  if (a < 1e-5) { return 1.0; }
  if (a >= 3.0) { return 0.0; }
  let px = 3.14159265 * x;
  return 3.0 * sin(px) * sin(px / 3.0) / (px * px);
}
@fragment fn fs(@builtin(position) p: vec4f) -> @location(0) vec4f {
  let horiz = r.dir.x > 0.5;
  let along = select(p.y, p.x, horiz);
  let c = along * r.scale - 0.5;
  let f = 1.0 / max(r.scale, 1.0);
  let sup = 3.0 * max(r.scale, 1.0);
  let lo = i32(floor(c - sup)) + 1;
  let hi = i32(floor(c + sup));
  let n = i32(select(r.src.y, r.src.x, horiz));
  var acc = vec4f(0.0);
  var ws = 0.0;
  for (var i = lo; i <= hi; i++) {
    let w = lz((f32(i) - c) * f);
    let ii = clamp(i, 0, n - 1);
    let at = select(vec2i(i32(p.x), ii), vec2i(ii, i32(p.y)), horiz);
    acc += w * textureLoad(t, at, 0);
    ws += w;
  }
  return vec4f((acc / ws).rgb, 1.0);
}`;

const DRAW_WGSL = /* wgsl */ `
struct Q { rect: vec4f, color: vec4f, mode: vec4f, pad: vec4f };
@group(0) @binding(0) var<uniform> q: Q;
@group(0) @binding(1) var t: texture_2d<f32>;
@group(0) @binding(2) var s: sampler;
struct VO { @builtin(position) p: vec4f, @location(0) uv: vec2f };
@vertex fn vs(@builtin(vertex_index) i: u32) -> VO {
  let c = array<vec2f, 6>(vec2f(0, 0), vec2f(1, 0), vec2f(0, 1), vec2f(0, 1), vec2f(1, 0), vec2f(1, 1));
  let k = c[i];
  var o: VO;
  o.p = vec4f(mix(q.rect.x, q.rect.z, k.x), mix(q.rect.y, q.rect.w, k.y), 0.0, 1.0);
  o.uv = k;
  return o;
}
@fragment fn fs(v: VO) -> @location(0) vec4f {
  let c = textureSample(t, s, v.uv);
  let pic = vec4f(select(c.rgb, c.rrr, q.mode.z > 0.5) * q.mode.y, 1.0);
  return select(pic, vec4f(q.color.rgb * q.mode.y, 1.0), q.mode.x > 0.5);
}`;

const STRIDE = 256, MAX_QUADS = 64;

// Whether a page is grey: one flag set by any pixel whose channels differ (more than a step of rounding).
const GREY_WGSL = /* wgsl */ `
@group(0) @binding(0) var t: texture_2d<f32>;
@group(0) @binding(1) var<storage, read_write> flag: atomic<u32>;
@compute @workgroup_size(16, 16) fn main(@builtin(global_invocation_id) id: vec3u) {
  let d = textureDimensions(t);
  if (id.x >= d.x || id.y >= d.y) { return; }
  let c = textureLoad(t, vec2i(id.xy), 0);
  if (max(abs(c.r - c.g), abs(c.g - c.b)) > 1.5 / 255.0) { atomicOr(&flag, 1u); }
}`;
// A grey page's one channel, copied from its colour texture.
const PACK_WGSL = /* wgsl */ `
@group(0) @binding(0) var t: texture_2d<f32>;
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  let p = array<vec2f, 3>(vec2f(-1, -1), vec2f(3, -1), vec2f(-1, 3));
  return vec4f(p[i], 0, 1);
}
@fragment fn fs(@builtin(position) p: vec4f) -> @location(0) vec4f { return vec4f(textureLoad(t, vec2i(p.xy), 0).g, 0, 0, 1); }`;

// ── WebGPU ──
export async function webgpu(canvas: OffscreenCanvas, { grey = true } = {}): Promise<Backend | null> {
  const gpu = (navigator as unknown as { gpu?: any }).gpu;
  if (!gpu) return null;
  const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' }).catch(() => null);
  if (!adapter) return null;
  const maxDim = Math.min(16384, adapter.limits.maxTextureDimension2D);
  const device = await adapter.requestDevice({ requiredLimits: { maxTextureDimension2D: maxDim } }).catch(() => null);
  if (!device) return null;
  const ctx = canvas.getContext('webgpu') as any;
  if (!ctx) { device.destroy(); return null; }
  const format = gpu.getPreferredCanvasFormat();
  ctx.configure({ device, format, alphaMode: 'opaque' });
  const U = (globalThis as any).GPUBufferUsage, T = (globalThis as any).GPUTextureUsage, S = (globalThis as any).GPUShaderStage;

  const lzMod = device.createShaderModule({ code: LANCZOS_WGSL });
  const lzLayout = device.createBindGroupLayout({ entries: [
    { binding: 0, visibility: S.FRAGMENT, buffer: { type: 'uniform' } },
    { binding: 1, visibility: S.FRAGMENT, texture: { sampleType: 'unfilterable-float' } }] });
  const lzPipe = (fmt: string) => device.createRenderPipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [lzLayout] }),
    vertex: { module: lzMod, entryPoint: 'vs' }, fragment: { module: lzMod, entryPoint: 'fs', targets: [{ format: fmt }] }, primitive: { topology: 'triangle-list' } });
  const lzMid = lzPipe('rgba16float'), lzOut = lzPipe('rgba8unorm');
  const lzU = [0, 1].map(() => device.createBuffer({ size: 32, usage: U.UNIFORM | U.COPY_DST }));

  const drawMod = device.createShaderModule({ code: DRAW_WGSL });
  const drawLayout = device.createBindGroupLayout({ entries: [
    { binding: 0, visibility: S.VERTEX | S.FRAGMENT, buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: 64 } },
    { binding: 1, visibility: S.FRAGMENT, texture: {} },
    { binding: 2, visibility: S.FRAGMENT, sampler: {} }] });
  const drawPipe = device.createRenderPipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [drawLayout] }),
    vertex: { module: drawMod, entryPoint: 'vs' }, fragment: { module: drawMod, entryPoint: 'fs', targets: [{ format }] }, primitive: { topology: 'triangle-list' } });
  const quadU = device.createBuffer({ size: STRIDE * MAX_QUADS, usage: U.UNIFORM | U.COPY_DST });
  const sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
  const blank = device.createTexture({ size: [1, 1], format: 'rgba8unorm', usage: T.TEXTURE_BINDING | T.COPY_DST });
  const groupFor = (view: any) => device.createBindGroup({ layout: drawLayout, entries: [
    { binding: 0, resource: { buffer: quadU, size: 64 } }, { binding: 1, resource: view }, { binding: 2, resource: sampler }] });
  const blankGroup = groupFor(blank.createView());
  // grey pages: found by GREY_WGSL after a page is kept, then kept as one channel (r8unorm: a quarter)
  const greyMod = device.createShaderModule({ code: GREY_WGSL }), packMod = device.createShaderModule({ code: PACK_WGSL });
  const greyPipe = device.createComputePipeline({ layout: 'auto', compute: { module: greyMod, entryPoint: 'main' } });
  const packPipe = device.createRenderPipeline({ layout: 'auto', vertex: { module: packMod, entryPoint: 'vs' },
    fragment: { module: packMod, entryPoint: 'fs', targets: [{ format: 'r8unorm' }] }, primitive: { topology: 'triangle-list' } });
  let savedFn: ((t: Tex, bytes: number) => void) | null = null;
  async function greyen(t: Tex) {
    const h = t.handle as any, tex = h.tex;
    const flag = device.createBuffer({ size: 4, usage: U.STORAGE | U.COPY_SRC });
    const read = device.createBuffer({ size: 4, usage: U.MAP_READ | U.COPY_DST });
    const enc = device.createCommandEncoder();
    const c = enc.beginComputePass();
    c.setPipeline(greyPipe);
    c.setBindGroup(0, device.createBindGroup({ layout: greyPipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: tex.createView() }, { binding: 1, resource: { buffer: flag } }] }));
    c.dispatchWorkgroups(Math.ceil(t.w / 16), Math.ceil(t.h / 16));
    c.end();
    enc.copyBufferToBuffer(flag, 0, read, 0, 4);
    device.queue.submit([enc.finish()]);
    try {
      await read.mapAsync(1);
      const colour = new Uint32Array(read.getMappedRange())[0];
      read.unmap();
      if (colour || dead || h.tex !== tex || h.gone) return;
      const r8 = device.createTexture({ size: [t.w, t.h], format: 'r8unorm', usage: T.TEXTURE_BINDING | T.RENDER_ATTACHMENT });
      const e2 = device.createCommandEncoder();
      const p = e2.beginRenderPass({ colorAttachments: [{ view: r8.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }] });
      p.setPipeline(packPipe);
      p.setBindGroup(0, device.createBindGroup({ layout: packPipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: tex.createView() }] }));
      p.draw(3); p.end();
      device.queue.submit([e2.finish()]);
      h.tex = r8; h.group = groupFor(r8.createView()); h.grey = true;
      tex.destroy();
      const before = t.bytes;
      t.bytes = t.w * t.h;
      savedFn?.(t, before - t.bytes);
    } catch { /* lost or let go: nothing to keep */ } finally { flag.destroy(); read.destroy(); }
  }
  let lostFn: (() => void) | null = null, dead = false;
  device.lost.then(() => { if (!dead) { dead = true; lostFn?.(); } });
  const quadData = new Float32Array(STRIDE / 4 * MAX_QUADS);
  const scratches: ({ w: number; h: number; tex: any } | null)[] = [null, null];
  const scratch = (k: number, w: number, h: number, format: string, usage: number) => {
    const s = scratches[k];
    if (s && s.w === w && s.h === h) return s.tex;
    s?.tex.destroy();
    const tex = device.createTexture({ size: [w, h], format, usage });
    scratches[k] = { w, h, tex };
    return tex;
  };
  // textures let go, kept for the next page of their size (pages of a gallery mostly share one)
  const POOL = 3, pool: { w: number; h: number; tex: any }[] = [];
  const take = (w: number, h: number) => { const k = pool.findIndex((p) => p.w === w && p.h === h); return k < 0 ? null : pool.splice(k, 1)[0].tex; };

  const pass = (enc: any, pipe: any, src: any, u: any, target: any) => {
    const p = enc.beginRenderPass({ colorAttachments: [{ view: target.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }] });
    p.setPipeline(pipe);
    p.setBindGroup(0, device.createBindGroup({ layout: lzLayout, entries: [{ binding: 0, resource: { buffer: u } }, { binding: 1, resource: src.createView() }] }));
    p.draw(3);
    p.end();
  };

  return {
    kind: 'webgpu', maxDim, adapter: [adapter.info?.vendor, adapter.info?.architecture].filter(Boolean).join(' '),
    resize(w, h) { canvas.width = w; canvas.height = h; },
    async upload(src, sw, sh, dw, dh) {
      device.pushErrorScope('out-of-memory');
      device.pushErrorScope('validation');
      const usage = T.TEXTURE_BINDING | T.RENDER_ATTACHMENT;
      const resized = dw !== sw || dh !== sh;
      // the decoded page and the pass between are scratch, kept while pages come at one size (the queue keeps
      // each use in order); a kept page's own texture comes from those let go at its size where there is one
      const full = resized ? scratch(0, sw, sh, 'rgba8unorm', usage | T.COPY_DST) : take(sw, sh) || device.createTexture({ size: [sw, sh], format: 'rgba8unorm', usage: usage | T.COPY_DST });
      device.queue.copyExternalImageToTexture({ source: src }, { texture: full }, [sw, sh]);
      let out = full;
      if (resized) {
        const mid = scratch(1, dw, sh, 'rgba16float', usage);
        out = take(dw, dh) || device.createTexture({ size: [dw, dh], format: 'rgba8unorm', usage: usage | T.COPY_DST });
        device.queue.writeBuffer(lzU[0], 0, new Float32Array([sw, sh, 1, 0, sw / dw, 0, 0, 0]));
        device.queue.writeBuffer(lzU[1], 0, new Float32Array([dw, sh, 0, 1, sh / dh, 0, 0, 0]));
        const enc = device.createCommandEncoder();
        pass(enc, lzMid, full, lzU[0], mid);
        pass(enc, lzOut, mid, lzU[1], out);
        device.queue.submit([enc.finish()]);
      }
      const bad = await device.popErrorScope(), oom = await device.popErrorScope();
      if (oom || bad) { out.destroy(); throw new Error(oom ? 'out-of-memory' : `gpu: ${bad.message}`); }
      const t: Tex = { w: dw, h: dh, bytes: dw * dh * 4, handle: { tex: out, group: groupFor(out.createView()), grey: false } };
      if (grey) greyen(t);
      return t;
    },
    free(t) {
      const h = t.handle as any;
      h.gone = true;
      if (!h.grey && pool.length < POOL) pool.push({ w: t.w, h: t.h, tex: h.tex }); else h.tex.destroy();
    },
    draw(ground, card, quads, dim) {
      if (dead) return;
      const W = canvas.width, H = canvas.height, n = Math.min(MAX_QUADS, quads.length);
      for (let k = 0; k < n; k++) {
        const q = quads[k], o = k * STRIDE / 4;
        quadData[o] = q.x / W * 2 - 1; quadData[o + 1] = 1 - q.y / H * 2; quadData[o + 2] = (q.x + q.w) / W * 2 - 1; quadData[o + 3] = 1 - (q.y + q.h) / H * 2;
        quadData[o + 4] = card[0]; quadData[o + 5] = card[1]; quadData[o + 6] = card[2]; quadData[o + 7] = 1;
        quadData[o + 8] = q.tex ? 0 : 1; quadData[o + 9] = 1 - dim; quadData[o + 10] = q.tex && (q.tex.handle as any).grey ? 1 : 0;
      }
      if (n) device.queue.writeBuffer(quadU, 0, quadData, 0, n * STRIDE / 4);
      const enc = device.createCommandEncoder();
      const p = enc.beginRenderPass({ colorAttachments: [{ view: ctx.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store', clearValue: [ground[0], ground[1], ground[2], 1] }] });
      p.setPipeline(drawPipe);
      for (let k = 0; k < n; k++) {
        p.setBindGroup(0, quads[k].tex ? (quads[k].tex!.handle as any).group : blankGroup, [k * STRIDE]);
        p.draw(6);
      }
      p.end();
      device.queue.submit([enc.finish()]);
    },
    onLost(fn) { lostFn = fn; },
    onSaved(fn) { savedFn = fn; },
    destroy() { dead = true; try { ctx.unconfigure(); } catch {} device.destroy(); },
  };
}

// ── WebGL2 ──
const GL_VS = `#version 300 es
uniform vec4 u_rect; out vec2 v_uv;
void main() {
  vec2 c[6] = vec2[6](vec2(0,0), vec2(1,0), vec2(0,1), vec2(0,1), vec2(1,0), vec2(1,1));
  vec2 k = c[gl_VertexID];
  gl_Position = vec4(mix(u_rect.x, u_rect.z, k.x), mix(u_rect.y, u_rect.w, k.y), 0.0, 1.0);
  v_uv = k;
}`;
const GL_FS = `#version 300 es
precision highp float;
uniform sampler2D u_t; uniform vec4 u_color; uniform vec3 u_mode; in vec2 v_uv; out vec4 o;
void main() {
  vec4 c = u_mode.x > 0.5 ? u_color : texture(u_t, v_uv);
  // (u_mode.z: a text layer, as the browser painted it (not premultiplied), blended over its page; dimmed with it)
  o = u_mode.z > 0.5 ? vec4(c.rgb * c.a * u_mode.y, c.a) : vec4(c.rgb * u_mode.y, 1.0);
}`;
const GL_LZ_VS = `#version 300 es
void main() { vec2 p[3] = vec2[3](vec2(-1,-1), vec2(3,-1), vec2(-1,3)); gl_Position = vec4(p[gl_VertexID], 0.0, 1.0); }`;
const GL_LZ_FS = `#version 300 es
precision highp float; precision highp int;
uniform sampler2D u_t; uniform vec2 u_src; uniform vec2 u_dir; uniform float u_scale; out vec4 o;
float lz(float x) { float a = abs(x); if (a < 1e-5) return 1.0; if (a >= 3.0) return 0.0; float px = 3.14159265 * x; return 3.0 * sin(px) * sin(px / 3.0) / (px * px); }
void main() {
  bool horiz = u_dir.x > 0.5;
  vec2 p = gl_FragCoord.xy;
  float c = (horiz ? p.x : p.y) * u_scale - 0.5;
  float f = 1.0 / max(u_scale, 1.0), sup = 3.0 * max(u_scale, 1.0);
  int lo = int(floor(c - sup)) + 1, hi = int(floor(c + sup)), n = int(horiz ? u_src.x : u_src.y);
  vec4 acc = vec4(0.0); float ws = 0.0;
  for (int i = lo; i <= hi; i++) {
    float w = lz((float(i) - c) * f);
    int ii = clamp(i, 0, n - 1);
    acc += w * texelFetch(u_t, horiz ? ivec2(ii, int(p.y)) : ivec2(int(p.x), ii), 0);
    ws += w;
  }
  o = vec4((acc / ws).rgb, 1.0);
}`;

export function webgl2(canvas: OffscreenCanvas): Backend | null {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: false, preserveDrawingBuffer: false }) as WebGL2RenderingContext | null;
  if (!gl) return null;
  const prog = (vs: string, fs: string) => {
    const p = gl.createProgram()!;
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
      const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'shader');
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || 'link');
    return p;
  };
  const draw = prog(GL_VS, GL_FS), lz = prog(GL_LZ_VS, GL_LZ_FS);
  const loc = (p: WebGLProgram, n: string) => gl.getUniformLocation(p, n);
  const d = { rect: loc(draw, 'u_rect'), color: loc(draw, 'u_color'), mode: loc(draw, 'u_mode'), t: loc(draw, 'u_t') };
  const l = { src: loc(lz, 'u_src'), dir: loc(lz, 'u_dir'), scale: loc(lz, 'u_scale'), t: loc(lz, 'u_t') };
  const half = !!gl.getExtension('EXT_color_buffer_float');
  const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
  const fb = gl.createFramebuffer();
  const maxDim = Math.min(16384, gl.getParameter(gl.MAX_TEXTURE_SIZE) as number);
  const tex = (w: number, h: number, fmt: number) => {
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texStorage2D(gl.TEXTURE_2D, 1, fmt, w, h);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    return t;
  };
  const lzPass = (src: WebGLTexture, sw: number, sh: number, horiz: boolean, scale: number, dst: WebGLTexture, w: number, h: number) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, dst, 0);
    gl.viewport(0, 0, w, h);
    gl.useProgram(lz);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, src); gl.uniform1i(l.t, 0);
    gl.uniform2f(l.src, sw, sh); gl.uniform2f(l.dir, horiz ? 1 : 0, horiz ? 0 : 1); gl.uniform1f(l.scale, scale);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  let lostFn: (() => void) | null = null, dead = false;
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); if (!dead) { dead = true; lostFn?.(); } });
  return {
    kind: 'webgl2', maxDim,
    resize(w, h) { canvas.width = w; canvas.height = h; },
    upload(src, sw, sh, dw, dh) {
      gl.getError();
      const full = tex(sw, sh, gl.RGBA8);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, sw, sh, gl.RGBA, gl.UNSIGNED_BYTE, src as TexImageSource);
      let out = full;
      if (dw !== sw || dh !== sh) {
        const mid = tex(dw, sh, half ? gl.RGBA16F : gl.RGBA8);
        out = tex(dw, dh, gl.RGBA8);
        lzPass(full, sw, sh, true, sw / dw, mid, dw, sh);
        lzPass(mid, dw, sh, false, sh / dh, out, dw, dh);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.deleteTexture(full); gl.deleteTexture(mid);
      }
      if (gl.getError() === gl.OUT_OF_MEMORY) { gl.deleteTexture(out); throw new Error('out-of-memory'); }
      return { w: dw, h: dh, bytes: dw * dh * 4, handle: out };
    },
    uploadElement(im, w, h) {
      gl.getError();
      const t = tex(w, h, gl.RGBA8);
      (gl as unknown as { texElementSubImage2D(t: number, l: number, x: number, y: number, s: unknown): void }).texElementSubImage2D(gl.TEXTURE_2D, 0, 0, 0, im);
      const err = gl.getError();
      if (err) { gl.deleteTexture(t); throw new Error(err === gl.OUT_OF_MEMORY ? 'out-of-memory' : `upload ${err}`); }
      return { w, h, bytes: w * h * 4, handle: t };
    },
    free(t) { gl.deleteTexture(t.handle as WebGLTexture); },
    draw(ground, card, quads, dim) {
      if (dead) return;
      const W = canvas.width, H = canvas.height;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, W, H);
      gl.clearColor(ground[0], ground[1], ground[2], 1); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(draw);
      gl.uniform1i(d.t, 0); gl.activeTexture(gl.TEXTURE0);
      gl.uniform4f(d.color, card[0], card[1], card[2], 1);
      for (const q of quads) {
        // (a texture's first row is the page's top, drawn at the quad's top: v 0)
        gl.uniform4f(d.rect, q.x / W * 2 - 1, 1 - q.y / H * 2, (q.x + q.w) / W * 2 - 1, 1 - (q.y + q.h) / H * 2);
        gl.uniform3f(d.mode, q.tex ? 0 : 1, 1 - dim, 0);
        gl.bindTexture(gl.TEXTURE_2D, q.tex ? q.tex.handle as WebGLTexture : null);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
        if (!q.tex || !q.text) continue;
        // its text, on the same rectangle in the same pass: it can't drift from its page
        gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.uniform3f(d.mode, 0, 1 - dim, 1);
        gl.bindTexture(gl.TEXTURE_2D, q.text.handle as WebGLTexture);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
        gl.disable(gl.BLEND);
      }
    },
    onLost(fn) { lostFn = fn; },
    destroy() { dead = true; (gl.getExtension('WEBGL_lose_context') as { loseContext(): void } | null)?.loseContext(); },
  };
}
