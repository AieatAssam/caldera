import { VERTEX_BYTES, type RegionMesh } from './mesh';
import type { Lighting, Renderer } from './renderer';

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
  pad0: f32,
  pad1: f32,
  pad2: f32,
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
  o.emissive = v.aux.x;
  let c = scene.viewProj * vec4f(o.world, 1.0);
  o.clip = vec4f(c.xy, c.z * 0.5 + c.w * 0.5, c.w);
  return o;
}

// Emissive amount: the baked value, or the window lighting for window glass.
fn emissive_of(v: VsOut) -> f32 {
  return max(v.emissive, v.window * scene.windowsLit);
}

// Same light as the GLSL: axis faces 0.80 along x, 0.62 along z, 1.00 up, 0.45 down; derived normals count as up.
fn lit(v: VsOut) -> vec4f {
  let flicker = 1.0 + 0.06 * sin(scene.time * 6.0 + v.world.x * 1.7 + v.world.y * 2.3 + v.world.z * 0.9);
  let derived = normalize(cross(dpdx(v.world), dpdy(v.world)));
  let n = select(v.normal, derived, v.derived > 0.5);
  let up = select(0.45, 1.0, v.derived > 0.5 || n.y > 0.0);
  let light = 0.80 * n.x * n.x + 0.62 * n.z * n.z + up * n.y * n.y;
  let tint = mix(vec3f(1.0), vec3f(0.4, 0.48, 0.66), scene.night) * mix(vec3f(1.0), vec3f(0.78, 0.82, 0.9), scene.rain);
  var base = v.color.rgb;
  if (v.window > 0.5) {
    base = mix(vec3f(0.13, 0.16, 0.22), base, scene.windowsLit);
  }
  let lit_colour = base * light * tint;
  let glowing = base * flicker * (1.0 + 0.3 * scene.night);
  return vec4f(mix(lit_colour, glowing, emissive_of(v)), v.color.a);
}

struct FxOut {
  @location(0) colour: vec4f,
  @location(1) fx: vec4f,
}

@fragment
fn fs_opaque_fx(v: VsOut) -> FxOut {
  var o: FxOut;
  o.colour = lit(v);
  o.fx = vec4f(emissive_of(v), step(0.001, v.emissive), 0.0, 1.0);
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
  var heat = textureSampleLevel(uFx, samp, gl_uv(vUv), 0.0).g;
  for (var i = 1; i <= 6; i++) {
    heat = max(heat, textureSampleLevel(uFx, samp, gl_uv(vUv - vec2f(0.0, f32(i) * HAZE_STEP)), 0.0).g);
  }
  let uv = vUv + heat * 0.0035 * vec2f(sin(vUv.y * 220.0 + scene.time * 7.0), cos(vUv.x * 180.0 + scene.time * 5.0));
  var col = textureSampleLevel(uScene, samp, gl_uv(uv), 0.0).rgb;
  var glow = vec3f(0.0);
  for (var i = 0; i < 8; i++) {
    let radius = select(0.014, 0.006, i < 4);
    let angle = f32(i) * 1.5707963 + select(0.7853982, 0.0, i < 4);
    let q = vUv + radius * vec2f(cos(angle) / scene.aspect, sin(angle));
    glow += textureSampleLevel(uScene, samp, gl_uv(q), 0.0).rgb * textureSampleLevel(uFx, samp, gl_uv(q), 0.0).r;
  }
  col += glow * (1.8 / 8.0) * (1.0 + scene.night);
  let p = vUv * 2.0 - 1.0;
  col *= 1.0 - 0.12 * dot(p, p) * 0.5;
  return vec4f(col, 1.0);
}
`;

const SAMPLES = 4;
const DEPTH_FORMAT: GPUTextureFormat = 'depth24plus';
const SCENE_FORMAT: GPUTextureFormat = 'rgba8unorm';
const UNIFORM_FLOATS = 24; // mat4 viewProj, time, aspect, night, windowsLit, rain, 3 pad (a 16-byte multiple)
const NIGHT_SKY: GPUColor = { r: 0x08 / 255, g: 0x0b / 255, b: 0x16 / 255, a: 1 };
const SKY: GPUColor = { r: 0x1b / 255, g: 0x23 / 255, b: 0x30 / 255, a: 1 };
const ALPHA: GPUBlendComponent = { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' };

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
  msaaSwap: GPUTexture; // effects off: draws straight to the canvas format
  scene: GPUTexture;
  fx: GPUTexture;
  postBind: GPUBindGroup;
}

// Returns null when WebGPU cannot be used. Capability checks run before getContext so the canvas stays free for WebGL2.
export async function createWebGPURenderer(canvas: HTMLCanvasElement): Promise<Renderer | null> {
  try {
    if (!navigator.gpu) return null;
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) return null;
    const device = await adapter.requestDevice();
    const context = canvas.getContext('webgpu');
    if (!context) {
      device.destroy();
      return null;
    }
    return buildRenderer(canvas, device, context);
  } catch (err) {
    console.warn(`WebGPU initialisation failed: ${err}`);
    return null;
  }
}

function buildRenderer(canvas: HTMLCanvasElement, device: GPUDevice, context: GPUCanvasContext): Renderer {
  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format, alphaMode: 'opaque' });
  device.lost.then((info) => console.error(`WebGPU device lost: ${info.message}`));
  device.addEventListener('uncapturederror', (e) => console.error(`WebGPU error: ${e.error.message}`));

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

  const scenePipeline = (
    entryPoint: string,
    targets: GPUColorTargetState[],
    depthWrite: boolean,
  ): GPURenderPipeline =>
    device.createRenderPipeline({
      layout: scenePipelineLayout,
      vertex,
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

  // Grows by doubling; the buffer is rewritten every frame.
  const dynamicBuffer = (): { write(bytes: Uint8Array): void; draw(pass: GPURenderPassEncoder): void } => {
    let buffer: GPUBuffer | null = null;
    let size = 0;
    let count = 0;
    return {
      write(bytes) {
        count = bytes.length / VERTEX_BYTES;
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
        pass.draw(count);
      },
    };
  };

  const regions = new Map<number, RegionBuffers>();
  const chunks = dynamicBuffer();
  const particles = dynamicBuffer();
  let lighting: Lighting = { fx: true, night: false, rain: false, windowsLit: false };
  let targets: Targets | null = null;

  const drawStatic = (pass: GPURenderPassEncoder, b: VertexBuffer | null): void => {
    if (!b) return;
    pass.setVertexBuffer(0, b.buffer);
    pass.draw(b.count);
  };

  const createTargets = (width: number, height: number): Targets => {
    const texture = (format: GPUTextureFormat, usage: GPUTextureUsageFlags, sampleCount = 1): GPUTexture =>
      device.createTexture({ size: { width, height }, format, sampleCount, usage });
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
      msaaSwap: texture(format, GPUTextureUsage.RENDER_ATTACHMENT, SAMPLES),
      scene,
      fx,
      postBind,
    };
  };

  const freeTargets = (t: Targets): void => {
    for (const tex of [t.msaaScene, t.msaaFx, t.msaaDepth, t.msaaSwap, t.scene, t.fx]) tex.destroy();
  };

  const drawScene = (pass: GPURenderPassEncoder, opaquePipe: GPURenderPipeline, translucentPipe: GPURenderPipeline): void => {
    pass.setBindGroup(0, sceneBind);
    pass.setPipeline(opaquePipe);
    for (const r of regions.values()) drawStatic(pass, r.opaque);
    chunks.draw(pass);
    pass.setPipeline(translucentPipe);
    for (const r of regions.values()) drawStatic(pass, r.translucent);
    particles.draw(pass);
  };

  return {
    kind: 'webgpu',
    resize(width, height) {
      canvas.width = width;
      canvas.height = height;
      if (targets) freeTargets(targets);
      targets = createTargets(width, height);
    },
    uploadRegion(index, mesh: RegionMesh) {
      const old = regions.get(index);
      old?.opaque?.buffer.destroy();
      old?.translucent?.buffer.destroy();
      regions.set(index, { opaque: createStatic(mesh.opaque), translucent: createStatic(mesh.translucent) });
    },
    uploadChunks(vertices) {
      chunks.write(vertices);
    },
    uploadParticles(vertices) {
      particles.write(vertices);
    },
    setLighting(next) {
      lighting = next;
    },
    draw(viewProj, timeSec) {
      if (!targets) return;
      const sky = lighting.night ? NIGHT_SKY : SKY;
      uniforms.set(viewProj);
      uniforms[16] = timeSec;
      uniforms[17] = canvas.width / canvas.height;
      uniforms[18] = lighting.night ? 1 : 0;
      uniforms[19] = lighting.windowsLit ? 1 : 0;
      uniforms[20] = lighting.rain ? 1 : 0;
      device.queue.writeBuffer(uniformBuffer, 0, uniforms);

      const t = targets;
      const swap = context.getCurrentTexture().createView();
      const encoder = device.createCommandEncoder();
      const depthAttachment: GPURenderPassDepthStencilAttachment = {
        view: t.msaaDepth.createView(),
        depthClearValue: 1,
        depthLoadOp: 'clear',
        depthStoreOp: 'discard',
      };
      if (lighting.fx) {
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
          depthStencilAttachment: depthAttachment,
        });
        drawScene(pass, opaqueFx, translucentFx);
        pass.end();

        const post = encoder.beginRenderPass({
          colorAttachments: [{ view: swap, clearValue: sky, loadOp: 'clear', storeOp: 'store' }],
        });
        post.setPipeline(postPipeline);
        post.setBindGroup(0, t.postBind);
        post.draw(3);
        post.end();
      } else {
        const pass = encoder.beginRenderPass({
          colorAttachments: [
            {
              view: t.msaaSwap.createView(),
              resolveTarget: swap,
              clearValue: sky,
              loadOp: 'clear',
              storeOp: 'discard',
            },
          ],
          depthStencilAttachment: depthAttachment,
        });
        drawScene(pass, opaque, translucent);
        pass.end();
      }
      device.queue.submit([encoder.finish()]);
    },
  };
}
