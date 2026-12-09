import { VERTEX_BYTES, type RegionMesh } from './mesh';
import type { Lighting, Renderer } from './renderer';

// Normal index order matches mesh.ts faces: +x, -x, +y, -y, +z, -z.
const VERT = `#version 300 es
in vec3 aPos;      // integer voxel part
in float aNormal;  // 0..5 axis face (see geometry.ts), 6 = normal from screen derivatives
in vec4 aColor;
in vec4 aAux;      // x emissive, yzw fractional position
uniform mat4 uViewProj;
out vec3 vPos;
out vec4 vColor;
out float vEmissive;
out vec3 vNormal;
out float vDerived;
out float vWindow;
void main() {
  vec3 p = aPos + aAux.yzw;
  // Window glass carries WINDOW_BIT (64) on the normal byte; the normal index is what is left.
  vWindow = step(64.0, aNormal);
  float n = aNormal - 64.0 * vWindow;
  vNormal = n == 0.0 ? vec3(1.0, 0.0, 0.0) : n == 1.0 ? vec3(-1.0, 0.0, 0.0)
    : n == 2.0 ? vec3(0.0, 1.0, 0.0) : n == 3.0 ? vec3(0.0, -1.0, 0.0)
    : n == 4.0 ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 0.0, -1.0);
  vDerived = n == 6.0 ? 1.0 : 0.0;
  vPos = p;
  vColor = aColor;
  vEmissive = aAux.x;
  gl_Position = uViewProj * vec4(p, 1.0);
}`;

// Output 0 is the lit colour. Output 1 is the fx mask: r = emissive, g = heat (1 where emissive).
// Translucent and smoke passes bind only output 0, so they never write the mask.
const FRAG = `#version 300 es
precision highp float;
in vec3 vPos;
in vec4 vColor;
in float vEmissive;
in vec3 vNormal;
in float vDerived;
in float vWindow;
uniform float uTime;
uniform float uNight;
uniform float uRain;
uniform float uWindowsLit;
layout(location = 0) out vec4 fragColor;
layout(location = 1) out vec4 fxMask;
void main() {
  float flicker = 1.0 + 0.06 * sin(uTime * 6.0 + vPos.x * 1.7 + vPos.y * 2.3 + vPos.z * 0.9);
  vec3 n = vDerived > 0.5 ? normalize(cross(dFdx(vPos), dFdy(vPos))) : vNormal;
  // Axis faces: +x and -x 0.80, +z and -z 0.62, top 1.00, bottom 0.45. Derived normals are sign-free, so they take the top value.
  float up = vDerived > 0.5 || n.y > 0.0 ? 1.0 : 0.45;
  float light = 0.80 * n.x * n.x + 0.62 * n.z * n.z + up * n.y * n.y;
  // Night: a dim, cool sun and sky. Emissive surfaces keep their colour and get a little more gain.
  vec3 tint = mix(vec3(1.0), vec3(0.4, 0.48, 0.66), uNight) * mix(vec3(1.0), vec3(0.78, 0.82, 0.9), uRain);
  vec3 base = vColor.rgb;
  float emissive = vEmissive;
  if (vWindow > 0.5) {
    base = mix(vec3(0.13, 0.16, 0.22), base, uWindowsLit);
    emissive = max(emissive, uWindowsLit);
  }
  vec3 lit = base * light * tint;
  vec3 glowing = base * flicker * (1.0 + 0.3 * uNight);
  fragColor = vec4(mix(lit, glowing, emissive), vColor.a);
  fxMask = vec4(emissive, step(0.001, vEmissive), 0.0, 1.0);
}`;

// Fullscreen triangle; aPos covers the screen, vUv runs 0..1 across the visible area.
const POST_VERT = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

// Taps: haze 7 (fx), scene 1, glow 8 x 2 (scene + fx). 24 texture reads per pixel.
const POST_FRAG = `#version 300 es
precision highp float;
uniform sampler2D uScene;
uniform sampler2D uFx;
uniform float uTime;
uniform float uAspect;
uniform float uNight;
in vec2 vUv;
out vec4 fragColor;
const float HAZE_STEP = 0.009; // 6 steps = 0.054 of the screen height, about 40px at 720p
void main() {
  float heat = texture(uFx, vUv).g;
  for (int i = 1; i <= 6; i++) heat = max(heat, texture(uFx, vUv - vec2(0.0, float(i) * HAZE_STEP)).g);
  vec2 uv = vUv + heat * 0.0035 * vec2(sin(vUv.y * 220.0 + uTime * 7.0), cos(vUv.x * 180.0 + uTime * 5.0));
  vec3 col = texture(uScene, uv).rgb;
  vec3 glow = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    float radius = i < 4 ? 0.006 : 0.014;
    float angle = float(i) * 1.5707963 + (i < 4 ? 0.0 : 0.7853982);
    vec2 q = vUv + radius * vec2(cos(angle) / uAspect, sin(angle));
    glow += texture(uScene, q).rgb * texture(uFx, q).r;
  }
  col += glow * (1.8 / 8.0) * (1.0 + uNight);
  vec2 p = vUv * 2.0 - 1.0;
  col *= 1.0 - 0.12 * dot(p, p) * 0.5;
  fragColor = vec4(col, 1.0);
}`;

const SKY = [0x1b / 255, 0x23 / 255, 0x30 / 255];
const SKY_RGBA = new Float32Array([SKY[0], SKY[1], SKY[2], 1]);
const NIGHT_SKY = [0x08 / 255, 0x0b / 255, 0x16 / 255];
const NIGHT_SKY_RGBA = new Float32Array([NIGHT_SKY[0], NIGHT_SKY[1], NIGHT_SKY[2], 1]);
const NO_FX = new Float32Array([0, 0, 0, 0]);
const FAR_DEPTH = new Float32Array([1]);
const QUAD = new Float32Array([-1, -1, 3, -1, -1, 3]);

interface GpuBuffer {
  vao: WebGLVertexArrayObject;
  vbo: WebGLBuffer;
  count: number; // vertices
}

interface RegionBuffers {
  opaque: GpuBuffer;
  translucent: GpuBuffer;
}

// Multisampled scene target, resolved into two single-sample textures for the post pass.
interface Targets {
  width: number;
  height: number;
  msaa: WebGLFramebuffer;
  renderbuffers: WebGLRenderbuffer[];
  resolve: WebGLFramebuffer;
  scene: WebGLTexture;
  fx: WebGLTexture;
}

// Throws a clear error where WebGL returned null (lost context, or an unsupported object).
function must<T>(v: T | null, what: string): T {
  if (v === null) throw new Error(`webgl2: could not create ${what}`);
  return v;
}

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const s = must(gl.createShader(type), 'shader');
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`shader compile failed: ${gl.getShaderInfoLog(s)}`);
  return s;
}

function linkProgram(gl: WebGL2RenderingContext, vert: string, frag: string): WebGLProgram {
  const p = must(gl.createProgram(), 'program');
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vert));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, frag));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`program link failed: ${gl.getProgramInfoLog(p)}`);
  return p;
}

function createTargets(gl: WebGL2RenderingContext, width: number, height: number): Targets {
  const samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES) as number);
  const renderbuffers: WebGLRenderbuffer[] = [];
  const msaa = must(gl.createFramebuffer(), 'framebuffer');
  gl.bindFramebuffer(gl.FRAMEBUFFER, msaa);
  const attach = (attachment: number, format: number): void => {
    const rb = must(gl.createRenderbuffer(), 'renderbuffer');
    gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, format, width, height);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, attachment, gl.RENDERBUFFER, rb);
    renderbuffers.push(rb);
  };
  attach(gl.COLOR_ATTACHMENT0, gl.RGBA8);
  attach(gl.COLOR_ATTACHMENT1, gl.RGBA8);
  attach(gl.DEPTH_ATTACHMENT, gl.DEPTH_COMPONENT24);
  if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('msaa framebuffer incomplete');

  const resolve = must(gl.createFramebuffer(), 'framebuffer');
  gl.bindFramebuffer(gl.FRAMEBUFFER, resolve);
  const texture = (): WebGLTexture => {
    const t = must(gl.createTexture(), 'texture');
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  };
  const scene = texture();
  const fx = texture();
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, scene, 0);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, fx, 0);

  if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('resolve framebuffer incomplete');
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return { width, height, msaa, renderbuffers, resolve, scene, fx };
}

function freeTargets(gl: WebGL2RenderingContext, t: Targets): void {
  gl.deleteFramebuffer(t.msaa);
  gl.deleteFramebuffer(t.resolve);
  for (const rb of t.renderbuffers) gl.deleteRenderbuffer(rb);
  gl.deleteTexture(t.scene);
  gl.deleteTexture(t.fx);
}

export function createWebGL2Renderer(canvas: HTMLCanvasElement): Renderer {
  const gl = canvas.getContext('webgl2', { antialias: true });
  if (!gl) throw new Error('WebGL2 is not available in this browser');

  const program = linkProgram(gl, VERT, FRAG);
  const uViewProj = gl.getUniformLocation(program, 'uViewProj');
  const uTime = gl.getUniformLocation(program, 'uTime');
  const uNight = gl.getUniformLocation(program, 'uNight');
  const uRain = gl.getUniformLocation(program, 'uRain');
  const uWindowsLit = gl.getUniformLocation(program, 'uWindowsLit');
  const aPos = gl.getAttribLocation(program, 'aPos');
  const aNormal = gl.getAttribLocation(program, 'aNormal');
  const aColor = gl.getAttribLocation(program, 'aColor');
  const aAux = gl.getAttribLocation(program, 'aAux');

  const postProgram = linkProgram(gl, POST_VERT, POST_FRAG);
  const pPos = gl.getAttribLocation(postProgram, 'aPos');
  const pScene = gl.getUniformLocation(postProgram, 'uScene');
  const pFx = gl.getUniformLocation(postProgram, 'uFx');
  const pTime = gl.getUniformLocation(postProgram, 'uTime');
  const pNight = gl.getUniformLocation(postProgram, 'uNight');
  const pAspect = gl.getUniformLocation(postProgram, 'uAspect');
  gl.useProgram(postProgram);
  gl.uniform1i(pScene, 0);
  gl.uniform1i(pFx, 1);
  gl.useProgram(null);
  const quadVao = must(gl.createVertexArray(), 'vertex array');
  gl.bindVertexArray(quadVao);
  const quadVbo = must(gl.createBuffer(), 'buffer');
  gl.bindBuffer(gl.ARRAY_BUFFER, quadVbo);
  gl.bufferData(gl.ARRAY_BUFFER, QUAD, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(pPos);
  gl.vertexAttribPointer(pPos, 2, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);

  const makeBuffer = (): GpuBuffer => {
    const vao = must(gl.createVertexArray(), 'vertex array');
    const vbo = must(gl.createBuffer(), 'buffer');
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 3, gl.UNSIGNED_BYTE, false, VERTEX_BYTES, 0);
    gl.enableVertexAttribArray(aNormal);
    gl.vertexAttribPointer(aNormal, 1, gl.UNSIGNED_BYTE, false, VERTEX_BYTES, 3);
    gl.enableVertexAttribArray(aColor);
    gl.vertexAttribPointer(aColor, 4, gl.UNSIGNED_BYTE, true, VERTEX_BYTES, 4);
    gl.enableVertexAttribArray(aAux);
    gl.vertexAttribPointer(aAux, 4, gl.UNSIGNED_BYTE, true, VERTEX_BYTES, 8);
    gl.bindVertexArray(null);
    return { vao, vbo, count: 0 };
  };

  const fill = (b: GpuBuffer, bytes: Uint8Array, usage: number): void => {
    gl.bindBuffer(gl.ARRAY_BUFFER, b.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, bytes, usage);
    b.count = bytes.length / VERTEX_BYTES;
  };

  const drawBuffer = (b: GpuBuffer): void => {
    if (b.count === 0) return;
    gl.bindVertexArray(b.vao);
    gl.drawArrays(gl.TRIANGLES, 0, b.count);
  };

  const regions = new Map<number, RegionBuffers>();
  const chunks = makeBuffer();
  const particles = makeBuffer();
  const BOTH = [gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1];
  const LIT_ONLY = [gl.COLOR_ATTACHMENT0];

  let lighting: Lighting = { fx: true, night: false, rain: false, windowsLit: false };
  let targets: Targets | null = null;

  const clearScene = (fx: boolean): void => {
    gl.depthMask(true);
    gl.clearBufferfv(gl.COLOR, 0, lighting.night ? NIGHT_SKY_RGBA : SKY_RGBA);
    if (fx) gl.clearBufferfv(gl.COLOR, 1, NO_FX);
    gl.clearBufferfv(gl.DEPTH, 0, FAR_DEPTH);
  };

  // Multisample resolve per attachment, then the post pass to the canvas.
  const postProcess = (t: Targets, timeSec: number): void => {
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, t.msaa);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, t.resolve);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.NONE]);
    gl.readBuffer(gl.COLOR_ATTACHMENT0);
    gl.blitFramebuffer(0, 0, t.width, t.height, 0, 0, t.width, t.height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.drawBuffers([gl.NONE, gl.COLOR_ATTACHMENT1]);
    gl.readBuffer(gl.COLOR_ATTACHMENT1);
    gl.blitFramebuffer(0, 0, t.width, t.height, 0, 0, t.width, t.height, gl.COLOR_BUFFER_BIT, gl.NEAREST);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.BLEND);
    gl.useProgram(postProgram);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, t.scene);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, t.fx);
    gl.uniform1f(pTime, timeSec);
    gl.uniform1f(pAspect, t.width / t.height);
    gl.uniform1f(pNight, lighting.night ? 1 : 0);
    gl.bindVertexArray(quadVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
  };

  return {
    kind: 'webgl2',
    resize(width, height) {
      canvas.width = width;
      canvas.height = height;
      gl.viewport(0, 0, width, height);
      if (targets) freeTargets(gl, targets);
      targets = createTargets(gl, width, height);
    },
    uploadRegion(index, mesh: RegionMesh) {
      let r = regions.get(index);
      if (!r) {
        r = { opaque: makeBuffer(), translucent: makeBuffer() };
        regions.set(index, r);
      }
      fill(r.opaque, mesh.opaque, gl.STATIC_DRAW);
      fill(r.translucent, mesh.translucent, gl.STATIC_DRAW);
    },
    uploadChunks(vertices) {
      fill(chunks, vertices, gl.DYNAMIC_DRAW);
    },
    uploadParticles(vertices) {
      fill(particles, vertices, gl.DYNAMIC_DRAW);
    },
    setLighting(next) {
      lighting = next;
    },
    draw(viewProj, timeSec) {
      const fxTargets = lighting.fx ? targets : null;
      if (fxTargets) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, fxTargets.msaa);
        gl.drawBuffers(BOTH);
      } else {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      }
      clearScene(fxTargets !== null);
      gl.useProgram(program);
      gl.uniformMatrix4fv(uViewProj, false, viewProj);
      gl.uniform1f(uTime, timeSec);
      gl.uniform1f(uNight, lighting.night ? 1 : 0);
      gl.uniform1f(uRain, lighting.rain ? 1 : 0);
      gl.uniform1f(uWindowsLit, lighting.windowsLit ? 1 : 0);
      gl.enable(gl.DEPTH_TEST);
      gl.enable(gl.CULL_FACE);
      gl.cullFace(gl.BACK);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
      for (const r of regions.values()) drawBuffer(r.opaque);
      drawBuffer(chunks);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);
      if (fxTargets) gl.drawBuffers(LIT_ONLY);
      for (const r of regions.values()) drawBuffer(r.translucent);
      drawBuffer(particles);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
      if (fxTargets) {
        gl.drawBuffers(BOTH);
        postProcess(fxTargets, timeSec);
      }
    },
  };
}
