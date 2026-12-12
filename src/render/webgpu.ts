import { BILLBOARD_BYTES } from './particles';
import { SUN, VERTEX_BYTES, type RegionMesh } from './mesh';
import type { Lighting, Renderer, RendererOptions } from './renderer';
import { clampScale, noteWebGPUContext } from './context';
import { LossState } from './loss';
import { joinBytes, splitTagged } from './geometry';

// WGSL port of the GLSL in webgl2.ts; the maths is kept term for term so both backends look the same.
// Clip z comes from the GL-style camera (-1..1) and is remapped to WebGPU's 0..1 in the vertex shader.
// Textures store row 0 at the top, so gl_uv flips V to read them with the GL convention (V up).
const SHADER = /* wgsl */ `
struct Scene {
  viewProj: mat4x4f,
  time: f32,
  aspect: f32,
  night: f32,
  windowsLit: f32,
  rain: f32,
  erupt: f32,
  fog: f32,
  pad2: f32,
  right: vec4f, // screen-right and screen-up directions in world space, for the billboard pass
  up: vec4f,
}
@group(0) @binding(0) var<uniform> scene: Scene;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var uScene: texture_2d<f32>;
@group(0) @binding(3) var uFx: texture_2d<f32>;

struct VsIn {
  @location(0) pos: vec4<u32>, // xyz integer voxel part, normal index in w
  @location(1) color: vec4f,
  @location(2) aux: vec4f, // x emissive, yzw fractional position
}

struct VsOut {
  @builtin(position) clip: vec4f,
  @location(0) world: vec3f,
  @location(1) color: vec4f,
  @location(2) normal: vec3f,
  @location(3) derived: f32,
  @location(4) emissive: f32,
  @location(5) window: f32,
  @location(6) flag: f32, // SURFACE_BIT: foam on water tops, mud
}

// Camera-facing quads: one instance per particle (centre, half extents along the screen axes, colour), drawn lit as
// a top face. Same vertex outputs as vs, so fs_lit shades them.
struct BillIn {
  @location(0) centre: vec3f,
  @location(1) half: vec2f,
  @location(2) color: vec4f,
}

@vertex
fn vs_billboard(@builtin(vertex_index) vi: u32, b: BillIn) -> VsOut {
  var corners = array<vec2f, 6>(vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0), vec2f(-1.0, -1.0), vec2f(1.0, 1.0), vec2f(-1.0, 1.0));
  let c = corners[vi];
  var o: VsOut;
  o.world = b.centre + scene.right.xyz * (c.x * b.half.x) + scene.up.xyz * (c.y * b.half.y);
  o.color = b.color;
  o.normal = vec3f(0.0, 1.0, 0.0);
  o.derived = 0.0;
  o.emissive = 0.0;
  o.window = 0.0;
  o.flag = 0.0;
  let clip = scene.viewProj * vec4f(o.world, 1.0);
  o.clip = vec4f(clip.xy, clip.z * 0.5 + clip.w * 0.5, clip.w);
  return o;
}

@vertex
fn vs(v: VsIn) -> VsOut {
  var axes = array<vec3f, 6>(vec3f(1.0, 0.0, 0.0), vec3f(-1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), vec3f(0.0, -1.0, 0.0), vec3f(0.0, 0.0, 1.0), vec3f(0.0, 0.0, -1.0));
  var o: VsOut;
  // The normal byte carries WINDOW_BIT (64) on window glass; the normal index is what is left.
  let raw = v.pos.w;
  let n = raw & 63u;
  o.world = vec3f(v.pos.xyz) + v.aux.yzw;
  o.color = v.color;
  o.normal = select(axes[0], axes[min(n, 5u)], n < 6u);
  o.derived = select(0.0, 1.0, n == 6u);
  o.window = select(0.0, 1.0, (raw & 64u) != 0u);
  o.flag = select(0.0, 1.0, (raw & 128u) != 0u);
  o.emissive = v.aux.x;
  let c = scene.viewProj * vec4f(o.world, 1.0);
  o.clip = vec4f(c.xy, c.z * 0.5 + c.w * 0.5, c.w);
  return o;
}

// Lava is opaque, strongly emissive and orange-red; its emissive byte (200..255) is its heat (see webgl2.ts).
fn is_lava(v: VsOut) -> bool {
  return v.window < 0.5 && v.emissive > 0.78 && v.color.a > 0.99 && v.color.r >= v.color.g * 0.9 && v.color.r > v.color.b * 1.3;
}

fn lava_heat(v: VsOut) -> f32 {
  return clamp((v.emissive - 0.78) / 0.22, 0.0, 1.0);
}

// Emissive amount: the baked value, or the window lighting for window glass.
fn emissive_of(v: VsOut) -> f32 {
  return max(v.emissive, v.window * scene.windowsLit);
}

// The one sun, shared with webgl2.ts (also baked into terrain normals).
const SUN = vec3f(${SUN.join(', ')});

fn hash2(p: vec2f) -> f32 {
  return fract(sin(dot(p, vec2f(127.1, 311.7))) * 43758.5453);
}

fn vnoise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash2(i), hash2(i + vec2f(1.0, 0.0)), u.x), mix(hash2(i + vec2f(0.0, 1.0)), hash2(i + vec2f(1.0, 1.0)), u.x), u.y);
}

// Same light and materials as the GLSL: ambient 0.56 plus 0.614 of the sun; lava, water, mud and windows picked by their
// vertex data. Water carries foam on its shore, mud a slow creep, and everything far or low takes the haze.
fn lit(v: VsOut) -> vec4f {
  let flicker = 1.0 + 0.06 * sin(scene.time * 6.0 + v.world.x * 1.7 + v.world.y * 2.3 + v.world.z * 0.9);
  let derived = abs(normalize(cross(dpdx(v.world), dpdy(v.world))));
  let n = select(v.normal, derived, v.derived > 0.5);
  let light = 0.56 + 0.614 * max(dot(n, SUN), 0.0);
  let tint = mix(vec3f(1.0), vec3f(0.4, 0.48, 0.66), scene.night) * mix(vec3f(1.0), vec3f(0.78, 0.82, 0.9), scene.rain);
  var base = v.color.rgb;
  let window = v.window > 0.5;
  if (window) {
    base = mix(vec3f(0.13, 0.16, 0.22), base, scene.windowsLit);
  }
  let emissive = emissive_of(v);
  let lava = is_lava(v);
  let heat = lava_heat(v);
  let water = !window && v.color.a > 0.5 && v.color.a < 0.65 && v.color.b > v.color.r * 1.8;
  let mud = !window && v.flag > 0.5 && v.color.a > 0.99;
  if (mud) {
    let q = v.world.xz;
    let creep = 0.6 * vnoise(q * 1.3 + vec2f(scene.time * 0.02, scene.time * 0.015)) + 0.4 * vnoise(q * 3.1 - vec2f(scene.time * 0.03, 0.0));
    base = base * (0.9 + 0.2 * creep);
  }
  // Cool skylight on faces turned away from the sun, warm direct daylight.
  if (emissive == 0.0) {
    base = base * mix(vec3f(0.86, 0.95, 1.1), vec3f(1.07, 1.025, 0.96), smoothstep(0.55, 1.1, light));
  }
  var glowing = base * flicker * (1.0 + 0.3 * scene.night);
  if (lava) {
    let q = v.world.xz;
    let cover = smoothstep(0.25, 0.85, 1.0 - heat);
    let plates = vnoise(q * 0.9 + vec2f(scene.time * 0.05, -scene.time * 0.03));
    let fine = vnoise(q * 2.7 + vec2f(-scene.time * 0.04, scene.time * 0.03));
    let streak = 0.5 + 0.5 * sin((q.x * 0.9 + q.y * 0.5) * 3.0 + plates * 6.0 - scene.time * 2.0);
    let pulse = 0.5 + 0.5 * sin(scene.time * 1.6 + plates * 9.0);
    let edge = mix(1.15, 0.2, cover);
    let plate = smoothstep(edge, edge + 0.1, plates);
    let fissure = (1.0 - smoothstep(0.0, 0.06, abs(fine - 0.5))) * cover;
    let fluid = base * (0.88 + 0.15 * streak + 0.05 * pulse);
    let crack = mix(fluid, vec3f(1.0, 0.42, 0.1) * (0.9 + 0.2 * pulse), cover);
    let crust = mix(base * 0.5, vec3f(0.1, 0.07, 0.07) * (0.8 + 0.4 * fine), cover);
    // Thin yellow channels move inside the hot flow. Cooler plates occlude them.
    let channel = smoothstep(0.73, 0.98, streak + 0.25 * (fine - 0.5)) * heat;
    glowing = mix(crust, mix(crack, vec3f(1.0, 0.94, 0.52), channel), max(1.0 - plate, fissure));
    glowing = mix(glowing, base * 1.35, step(abs(n.y), 0.5) * (0.2 + 0.4 * heat));
  }
  var col = mix(base * light * tint, glowing, emissive);
  var alpha = v.color.a;
  if (water) {
    let q = v.world.xz;
    let rip = vec2f(sin(q.x * 1.6 + scene.time * 0.9 + sin(q.y * 1.3 - scene.time * 0.5)), cos(q.y * 1.5 - scene.time * 0.8 + sin(q.x * 1.1)));
    let wn = normalize(vec3f(rip.x * 0.155, 1.0, rip.y * 0.155));
    let glint = pow(max(dot(wn, normalize(SUN + vec3f(0.0, 1.0, 0.0))), 0.0), 95.0);
    col = col * (0.97 + 0.03 * rip.x);
    col = col + vec3f(0.9, 0.95, 1.0) * glint * 0.7 * step(0.5, n.y) * (1.0 - scene.night * 0.6);
    let edge = v.flag + 0.25 * (vnoise(q * 2.2 + vec2f(scene.time * 0.5, scene.time * 0.3)) - 0.5) + 0.12 * sin(scene.time * 2.0 + q.x * 3.0 + q.y * 2.0);
    let foam = smoothstep(0.55, 0.7, edge) * (1.0 - scene.night * 0.5);
    // Turquoise shoal and a second faint wave rolling in behind the breakers.
    let shoal = smoothstep(0.0, 0.65, v.flag);
    let breaker = 1.0 - smoothstep(0.0, 0.09, abs(edge - 0.32));
    col = col + (vec3f(0.01, 0.19, 0.1) * shoal + vec3f(0.23, 0.29, 0.26) * breaker) * (1.0 - scene.night * 0.65);
    col = mix(col, vec3f(0.94, 0.97, 1.0), foam * 0.9);
    alpha = mix(alpha, 0.96, foam);
  }
  let erupt = scene.windowsLit * (1.0 - scene.night);
  let far = smoothstep(0.33, 0.46, v.clip.z);
  let low = 1.0 - smoothstep(0.0, 6.0, v.world.y);
  let haze = clamp((0.38 * far + 0.12 * low) * (1.0 + 0.3 * erupt), 0.0, 0.5) * scene.fog * (1.0 - emissive);
  let haze_col = mix(mix(vec3f(0.36, 0.41, 0.46), vec3f(0.45, 0.27, 0.17), erupt), vec3f(0.08, 0.1, 0.16), scene.night);
  col = mix(col, haze_col, haze);
  return vec4f(col, alpha);
}

struct FxOut {
  @location(0) colour: vec4f,
  @location(1) fx: vec4f,
}

@fragment
fn fs_opaque_fx(v: VsOut) -> FxOut {
  var o: FxOut;
  o.colour = lit(v);
  // Cooler lava glows and shimmers the air less.
  let lava = is_lava(v);
  let heat = lava_heat(v);
  o.fx = vec4f(select(emissive_of(v), emissive_of(v) * (0.3 + 0.35 * heat), lava), select(0.0, 0.25 + 0.75 * heat, lava), 0.0, 1.0);
  return o;
}

@fragment
fn fs_lit(v: VsOut) -> @location(0) vec4f {
  return lit(v);
}

struct PostOut {
  @builtin(position) clip: vec4f,
  @location(0) uv: vec2f,
}

@vertex
fn post_vs(@builtin(vertex_index) i: u32) -> PostOut {
  var corners = array<vec2f, 3>(vec2f(-1.0, -1.0), vec2f(3.0, -1.0), vec2f(-1.0, 3.0));
  let p = corners[i];
  var o: PostOut;
  o.clip = vec4f(p, 0.0, 1.0);
  o.uv = p * 0.5 + 0.5;
  return o;
}

fn gl_uv(uv: vec2f) -> vec2f {
  return vec2f(uv.x, 1.0 - uv.y);
}

const HAZE_STEP: f32 = 0.009;

@fragment
fn post_fs(v: PostOut) -> @location(0) vec4f {
  let vUv = v.uv;
  let f0 = textureSampleLevel(uFx, samp, gl_uv(vUv), 0.0);
  var heat = f0.g;
  for (var i = 1; i <= 6; i++) {
    heat = max(heat, textureSampleLevel(uFx, samp, gl_uv(vUv - vec2f(0.0, f32(i) * HAZE_STEP)), 0.0).g);
  }
  let uv = vUv + heat * 0.0035 * vec2f(sin(vUv.y * 220.0 + scene.time * 7.0), cos(vUv.x * 180.0 + scene.time * 5.0));
  var col = textureSampleLevel(uScene, samp, gl_uv(uv), 0.0).rgb;
  // Sky gradient, as in webgl2.ts: only pixels that show the clear colour with no geometry behind them.
  let sky_day = vec3f(0.106, 0.137, 0.188);
  let sky_night = vec3f(0.031, 0.043, 0.086);
  let top = mix(mix(sky_day, vec3f(0.09, 0.085, 0.09), scene.erupt), sky_night, scene.night);
  let horizon = mix(mix(vec3f(0.23, 0.27, 0.33), vec3f(0.42, 0.22, 0.12), scene.erupt), vec3f(0.05, 0.06, 0.11), scene.night);
  let sky = mix(horizon, top, smoothstep(0.4, 1.0, vUv.y));
  let clear = (1.0 - f0.a) * (step(distance(col, sky_day), 0.03) + step(distance(col, sky_night), 0.03));
  col = mix(col, sky, clamp(clear, 0.0, 1.0));
  // The air over hot ground takes a warm cast.
  col += vec3f(0.3, 0.11, 0.03) * heat * 0.18 * (1.0 - f0.r);
  var glow = vec3f(0.0);
  for (var i = 0; i < 8; i++) {
    let radius = select(0.014, 0.006, i < 4);
    let angle = f32(i) * 1.5707963 + select(0.7853982, 0.0, i < 4);
    let q = vUv + radius * vec2f(cos(angle) / scene.aspect, sin(angle));
    glow += textureSampleLevel(uScene, samp, gl_uv(q), 0.0).rgb * textureSampleLevel(uFx, samp, gl_uv(q), 0.0).r;
  }
  // Retain the channels inside bright flows while casting warm light onto their banks.
  col += glow * (1.6 / 8.0) * (1.0 + scene.night) * (1.0 - 0.85 * f0.g) * (vec3f(1.0) - 0.65 * col);
  let p = vUv * 2.0 - 1.0;
  col *= 1.0 - 0.12 * dot(p, p) * 0.5;
  return vec4f(col, 1.0);
}
`;

const SAMPLES = 4;
const DEPTH_FORMAT: GPUTextureFormat = 'depth24plus';
const SCENE_FORMAT: GPUTextureFormat = 'rgba8unorm';
const UNIFORM_FLOATS = 32; // mat4 viewProj, time, aspect, night, windowsLit, rain, erupt, fog, pad, right and up (16-byte aligned)
const NIGHT_SKY: GPUColor = { r: 0x08 / 255, g: 0x0b / 255, b: 0x16 / 255, a: 1 };
const SKY: GPUColor = { r: 0x1b / 255, g: 0x23 / 255, b: 0x30 / 255, a: 1 };
const ALPHA: GPUBlendComponent = { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' };
const BILLBOARD_VERTEX_STATE_BUFFERS: GPUVertexBufferLayout[] = [
  {
    arrayStride: BILLBOARD_BYTES,
    stepMode: 'instance',
    attributes: [
      { shaderLocation: 0, offset: 0, format: 'float32x3' },
      { shaderLocation: 1, offset: 12, format: 'float32x2' },
      { shaderLocation: 2, offset: 20, format: 'unorm8x4' },
    ],
  },
];

interface VertexBuffer {
  buffer: GPUBuffer;
  count: number; // vertices
}

interface RegionBuffers {
  opaque: VertexBuffer | null;
  translucent: VertexBuffer | null;
}

// Multisampled targets for the scene and fx, resolved into single-sample textures for the post pass.
interface Targets {
  msaaScene: GPUTexture;
  msaaFx: GPUTexture;
  msaaDepth: GPUTexture;
  scene: GPUTexture;
  fx: GPUTexture;
  postBind: GPUBindGroup;
}

// Acquires a device, or null where WebGPU is missing.
async function acquireDevice(): Promise<GPUDevice | null> {
  if (!navigator.gpu) return null;
  const adapter = await navigator.gpu.requestAdapter();
  if (!adapter) return null;
  return adapter.requestDevice();
}

// Returns null when WebGPU cannot be used. Capability checks run before getContext so the canvas stays free for WebGL2;
// a canvas that got a WebGPU context and then failed is noted, so createRenderer will not try WebGL2 on it.
export async function createWebGPURenderer(canvas: HTMLCanvasElement, options: RendererOptions = {}): Promise<Renderer | null> {
  try {
    const device = await acquireDevice();
    if (!device) return null;
    const context = canvas.getContext('webgpu');
    if (!context) {
      device.destroy();
      return null;
    }
    noteWebGPUContext(canvas);
    return createRendererOn(canvas, device, context, options);
  } catch (err) {
    console.warn(`WebGPU initialisation failed: ${err}`);
    return null;
  }
}

// The GPU objects of one device. Rebuilt from the CPU-side region meshes after a device loss.
interface Gpu {
  resize(width: number, height: number): void;
  uploadRegion(index: number, mesh: RegionMesh): void;
  uploadChunks(vertices: Uint8Array): void;
  uploadParticles(vertices: Uint8Array): void;
  uploadBillboards(instances: Uint8Array): void;
  draw(viewProj: Float32Array, timeSec: number, lighting: Lighting): void;
}

function createRendererOn(canvas: HTMLCanvasElement, first: GPUDevice, context: GPUCanvasContext, options: RendererOptions): Renderer {
  const format = navigator.gpu.getPreferredCanvasFormat();
  const scale = clampScale(options.renderScale);
  const regionMeshes = new Map<number, RegionMesh>();
  let device = first;
  let gpu: Gpu | null = null;
  const loss = new LossState();
  let size: [number, number] = [canvas.width, canvas.height];
  let lighting: Lighting = { fx: true, night: false, rain: false, windowsLit: false };

  const watch = (d: GPUDevice): void => {
    d.lost.then((info) => {
      if (d !== device || info.reason === 'destroyed') return;
      console.error(`WebGPU device lost: ${info.message}`);
      gpu = null;
      loss.markLost(info.message || 'WebGPU device lost');
    });
    d.addEventListener('uncapturederror', (e) => console.error(`WebGPU error: ${e.error.message}`));
  };

  const build = (d: GPUDevice): void => {
    context.configure({ device: d, format, alphaMode: 'opaque' });
    gpu = buildGpu(d, context, format);
    gpu.resize(size[0], size[1]);
    for (const [index, mesh] of regionMeshes) gpu.uploadRegion(index, mesh);
  };
  watch(first);
  build(first);

  return {
    kind: 'webgpu',
    get lost() {
      return loss.lost;
    },
    get lostReason() {
      return loss.lostReason;
    },
    onLost(callback) {
      loss.onLost(callback);
    },
    async recreate() {
      try {
        const next = await acquireDevice();
        if (!next) return false;
        device = next;
        watch(next);
        build(next);
        loss.recovered();
        return true;
      } catch (err) {
        console.warn(`WebGPU recreate failed: ${err}`);
        return false;
      }
    },
    resize(width, height) {
      size = [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
      canvas.width = size[0];
      canvas.height = size[1];
      gpu?.resize(size[0], size[1]);
    },
    uploadRegion(index, mesh) {
      regionMeshes.set(index, mesh);
      gpu?.uploadRegion(index, mesh);
    },
    uploadChunks(vertices) {
      gpu?.uploadChunks(vertices);
    },
    uploadParticles(vertices) {
      gpu?.uploadParticles(vertices);
    },
    uploadBillboards(instances) {
      gpu?.uploadBillboards(instances);
    },
    setLighting(next) {
      lighting = next;
    },
    draw(viewProj, timeSec) {
      gpu?.draw(viewProj, timeSec, lighting);
    },
  };
}

// Builds the pipelines, buffers and targets for one device. The canvas format is the preferred one.
function buildGpu(device: GPUDevice, context: GPUCanvasContext, format: GPUTextureFormat): Gpu {
  const module = device.createShaderModule({ code: SHADER });
  const stages = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
  const sceneLayout = device.createBindGroupLayout({
    entries: [{ binding: 0, visibility: stages, buffer: { type: 'uniform' } }],
  });
  const postLayout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: stages, buffer: { type: 'uniform' } },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
      { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: {} },
      { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: {} },
    ],
  });
  const scenePipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [sceneLayout] });
  const postPipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [postLayout] });

  // Vertex layout matches geometry.ts: pos uint8x4 (xyz + normal index), colour unorm8x4, aux unorm8x4 (emissive, fraction).
  const vertex: GPUVertexState = {
    module,
    entryPoint: 'vs',
    buffers: [
      {
        arrayStride: VERTEX_BYTES,
        attributes: [
          { shaderLocation: 0, offset: 0, format: 'uint8x4' },
          { shaderLocation: 1, offset: 4, format: 'unorm8x4' },
          { shaderLocation: 2, offset: 8, format: 'unorm8x4' },
        ],
      },
    ],
  };
  const billboardVertex: GPUVertexState = { module, entryPoint: 'vs_billboard', buffers: BILLBOARD_VERTEX_STATE_BUFFERS };

  const scenePipeline = (
    entryPoint: string,
    targets: GPUColorTargetState[],
    depthWrite: boolean,
    state: GPUVertexState = vertex,
  ): GPURenderPipeline =>
    device.createRenderPipeline({
      layout: scenePipelineLayout,
      vertex: state,
      fragment: { module, entryPoint, targets },
      primitive: { topology: 'triangle-list', frontFace: 'ccw', cullMode: 'back' },
      depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: depthWrite, depthCompare: 'less' },
      multisample: { count: SAMPLES },
    });

  const opaqueFx = scenePipeline('fs_opaque_fx', [{ format: SCENE_FORMAT }, { format: SCENE_FORMAT }], true);
  const opaque = scenePipeline('fs_lit', [{ format }], true);
  // Translucent pass keeps the fx attachment in the pass but never writes it.
  const translucentFx = scenePipeline(
    'fs_lit',
    [{ format: SCENE_FORMAT, blend: { color: ALPHA, alpha: ALPHA } }, { format: SCENE_FORMAT, writeMask: 0 }],
    false,
  );
  const translucent = scenePipeline('fs_lit', [{ format, blend: { color: ALPHA, alpha: ALPHA } }], false);
  const billboardFx = scenePipeline(
    'fs_lit',
    [{ format: SCENE_FORMAT, blend: { color: ALPHA, alpha: ALPHA } }, { format: SCENE_FORMAT, writeMask: 0 }],
    false,
    billboardVertex,
  );
  const billboard = scenePipeline('fs_lit', [{ format, blend: { color: ALPHA, alpha: ALPHA } }], false, billboardVertex);
  const postPipeline = device.createRenderPipeline({
    layout: postPipelineLayout,
    vertex: { module, entryPoint: 'post_vs' },
    fragment: { module, entryPoint: 'post_fs', targets: [{ format }] },
    primitive: { topology: 'triangle-list' },
  });

  const uniforms = new Float32Array(UNIFORM_FLOATS);
  const uniformBuffer = device.createBuffer({
    size: uniforms.byteLength,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  });
  const sceneBind = device.createBindGroup({
    layout: sceneLayout,
    entries: [{ binding: 0, resource: { buffer: uniformBuffer } }],
  });
  const sampler = device.createSampler({
    magFilter: 'linear',
    minFilter: 'linear',
    addressModeU: 'clamp-to-edge',
    addressModeV: 'clamp-to-edge',
  });

  const createStatic = (bytes: Uint8Array): VertexBuffer | null => {
    if (bytes.length === 0) return null;
    const buffer = device.createBuffer({ size: bytes.length, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(buffer, 0, bytes);
    return { buffer, count: bytes.length / VERTEX_BYTES };
  };

  // Grows by doubling; the buffer is rewritten every frame. Instanced buffers draw six vertices per instance.
  const dynamicBuffer = (stride: number, instanced: boolean): { write(bytes: Uint8Array): void; draw(pass: GPURenderPassEncoder): void } => {
    let buffer: GPUBuffer | null = null;
    let size = 0;
    let count = 0;
    return {
      write(bytes) {
        count = bytes.length / stride;
        if (bytes.length > size) {
          buffer?.destroy();
          size = Math.max(bytes.length, size * 2);
          buffer = device.createBuffer({ size, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
        }
        if (buffer && count > 0) device.queue.writeBuffer(buffer, 0, bytes);
      },
      draw(pass) {
        if (!buffer || count === 0) return;
        pass.setVertexBuffer(0, buffer);
        if (instanced) pass.draw(6, count);
        else pass.draw(count);
      },
    };
  };

  const regions = new Map<number, RegionBuffers>();
  const chunks = dynamicBuffer(VERTEX_BYTES, false);
  const particles = dynamicBuffer(VERTEX_BYTES, false);
  let chunkShadows: Uint8Array = new Uint8Array(0); // shadow quads of the last chunk upload, drawn with the particles
  const billboards = dynamicBuffer(BILLBOARD_BYTES, true);

  const drawStatic = (pass: GPURenderPassEncoder, b: VertexBuffer | null): void => {
    if (!b) return;
    pass.setVertexBuffer(0, b.buffer);
    pass.draw(b.count);
  };

  // Effects targets exist only while fx is on, and the direct pass's own pair only while it is off. Both are allocated
  // at the first draw in their mode after a resize.
  let width = 0;
  let height = 0;
  let targets: Targets | null = null;
  let targetsStale = true;
  let direct: { colour: GPUTexture; depth: GPUTexture } | null = null;
  let directStale = true;

  const createTargets = (w: number, h: number): Targets => {
    const texture = (fmt: GPUTextureFormat, usage: GPUTextureUsageFlags, sampleCount = 1): GPUTexture =>
      device.createTexture({ size: { width: w, height: h }, format: fmt, sampleCount, usage });
    const sampled = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING;
    const scene = texture(SCENE_FORMAT, sampled);
    const fx = texture(SCENE_FORMAT, sampled);
    const postBind = device.createBindGroup({
      layout: postLayout,
      entries: [
        { binding: 0, resource: { buffer: uniformBuffer } },
        { binding: 1, resource: sampler },
        { binding: 2, resource: scene.createView() },
        { binding: 3, resource: fx.createView() },
      ],
    });
    return {
      msaaScene: texture(SCENE_FORMAT, GPUTextureUsage.RENDER_ATTACHMENT, SAMPLES),
      msaaFx: texture(SCENE_FORMAT, GPUTextureUsage.RENDER_ATTACHMENT, SAMPLES),
      msaaDepth: texture(DEPTH_FORMAT, GPUTextureUsage.RENDER_ATTACHMENT, SAMPLES),
      scene,
      fx,
      postBind,
    };
  };

  const freeTargets = (t: Targets): void => {
    for (const tex of [t.msaaScene, t.msaaFx, t.msaaDepth, t.scene, t.fx]) tex.destroy();
  };

  const drawScene = (
    pass: GPURenderPassEncoder,
    opaquePipe: GPURenderPipeline,
    translucentPipe: GPURenderPipeline,
    billboardPipe: GPURenderPipeline,
  ): void => {
    pass.setBindGroup(0, sceneBind);
    pass.setPipeline(opaquePipe);
    for (const r of regions.values()) drawStatic(pass, r.opaque);
    chunks.draw(pass);
    pass.setPipeline(translucentPipe);
    for (const r of regions.values()) drawStatic(pass, r.translucent);
    particles.draw(pass);
    pass.setPipeline(billboardPipe);
    billboards.draw(pass);
  };

  return {
    resize(w, h) {
      width = w;
      height = h;
      targetsStale = true;
      directStale = true;
    },
    uploadRegion(index, mesh: RegionMesh) {
      const old = regions.get(index);
      old?.opaque?.buffer.destroy();
      old?.translucent?.buffer.destroy();
      // Shadow quads leave the opaque list and join the translucent one, so they blend over the ground they lie on.
      const shade = splitTagged(mesh.opaque);
      regions.set(index, { opaque: createStatic(shade.plain), translucent: createStatic(joinBytes([mesh.translucent, shade.shadow])) });
    },
    uploadChunks(vertices) {
      const split = splitTagged(vertices);
      chunkShadows = split.shadow;
      chunks.write(split.plain);
    },
    uploadParticles(vertices) {
      // Point vertices are not drawn here: they reach the billboard pass through uploadBillboards.
      particles.write(joinBytes([splitTagged(vertices).plain, chunkShadows]));
    },
    uploadBillboards(instances) {
      billboards.write(instances);
    },
    draw(viewProj, timeSec, lighting) {
      if (lighting.fx) {
        if (targetsStale) {
          if (targets) freeTargets(targets);
          targets = createTargets(width, height);
          targetsStale = false;
        }
      } else if (directStale) {
        direct?.colour.destroy();
        direct?.depth.destroy();
        direct = {
          colour: device.createTexture({ size: { width, height }, format, sampleCount: SAMPLES, usage: GPUTextureUsage.RENDER_ATTACHMENT }),
          depth: device.createTexture({ size: { width, height }, format: DEPTH_FORMAT, sampleCount: SAMPLES, usage: GPUTextureUsage.RENDER_ATTACHMENT }),
        };
        directStale = false;
      }
      const sky = lighting.night ? NIGHT_SKY : SKY;
      uniforms.set(viewProj);
      uniforms[16] = timeSec;
      uniforms[17] = width / height;
      uniforms[18] = lighting.night ? 1 : 0;
      uniforms[19] = lighting.windowsLit ? 1 : 0;
      uniforms[20] = lighting.rain ? 1 : 0;
      uniforms[21] = lighting.windowsLit && !lighting.night ? 1 : 0;
      uniforms[22] = lighting.fx ? 1 : 0;
      // Screen-right and screen-up in world space: the rows of viewProj, normalised.
      const right = Math.hypot(viewProj[0], viewProj[4], viewProj[8]) || 1;
      const up = Math.hypot(viewProj[1], viewProj[5], viewProj[9]) || 1;
      uniforms[24] = viewProj[0] / right;
      uniforms[25] = viewProj[4] / right;
      uniforms[26] = viewProj[8] / right;
      uniforms[28] = viewProj[1] / up;
      uniforms[29] = viewProj[5] / up;
      uniforms[30] = viewProj[9] / up;
      device.queue.writeBuffer(uniformBuffer, 0, uniforms);

      const swap = context.getCurrentTexture().createView();
      const encoder = device.createCommandEncoder();
      if (lighting.fx && targets) {
        const t = targets;
        const pass = encoder.beginRenderPass({
          colorAttachments: [
            {
              view: t.msaaScene.createView(),
              resolveTarget: t.scene.createView(),
              clearValue: sky,
              loadOp: 'clear',
              storeOp: 'discard',
            },
            {
              view: t.msaaFx.createView(),
              resolveTarget: t.fx.createView(),
              clearValue: { r: 0, g: 0, b: 0, a: 0 },
              loadOp: 'clear',
              storeOp: 'discard',
            },
          ],
          depthStencilAttachment: { view: t.msaaDepth.createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'discard' },
        });
        drawScene(pass, opaqueFx, translucentFx, billboardFx);
        pass.end();

        const post = encoder.beginRenderPass({
          colorAttachments: [{ view: swap, clearValue: sky, loadOp: 'clear', storeOp: 'store' }],
        });
        post.setPipeline(postPipeline);
        post.setBindGroup(0, t.postBind);
        post.draw(3);
        post.end();
      } else if (direct) {
        const pass = encoder.beginRenderPass({
          colorAttachments: [
            {
              view: direct.colour.createView(),
              resolveTarget: swap,
              clearValue: sky,
              loadOp: 'clear',
              storeOp: 'discard',
            },
          ],
          depthStencilAttachment: { view: direct.depth.createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'discard' },
        });
        drawScene(pass, opaque, translucent, billboard);
        pass.end();
      }
      device.queue.submit([encoder.finish()]);
    },
  };
}
