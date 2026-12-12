import { BILLBOARD_BYTES } from './particles';
import { SUN, VERTEX_BYTES, type RegionMesh } from './mesh';
import type { Lighting, Renderer, RendererOptions } from './renderer';
import { LossState } from './loss';
import { clampScale } from './context';
import { joinBytes, splitTagged } from './geometry';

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
out float vFlag;
void main() {
  vec3 p = aPos + aAux.yzw;
  // SURFACE_BIT (128) flags foam and mud; WINDOW_BIT (64) marks window glass; the normal index is what is left.
  vFlag = step(128.0, aNormal);
  float raw = aNormal - 128.0 * vFlag;
  vWindow = step(64.0, raw);
  float n = raw - 64.0 * vWindow;
  vNormal = n == 0.0 ? vec3(1.0, 0.0, 0.0) : n == 1.0 ? vec3(-1.0, 0.0, 0.0)
    : n == 2.0 ? vec3(0.0, 1.0, 0.0) : n == 3.0 ? vec3(0.0, -1.0, 0.0)
    : n == 4.0 ? vec3(0.0, 0.0, 1.0) : vec3(0.0, 0.0, -1.0);
  vDerived = n == 6.0 ? 1.0 : 0.0;
  vPos = p;
  vColor = aColor;
  vEmissive = aAux.x;
  gl_Position = uViewProj * vec4(p, 1.0);
}`;

// Output 0 is the lit colour. Output 1 is the fx mask: r = emissive, g = lava heat.
// Translucent and smoke passes bind only output 0, so they never write the mask.
// Materials are told apart by what the vertex carries: lava is opaque, strongly emissive and orange-red, and its emissive
// byte (200..255) is its heat, from a crusting flow up to fresh lava at the vent (palette.ts LAVA_RAMP); water is translucent with
// alpha 0.59 and blue-dominant; a window is flagged by WINDOW_BIT (vWindow). The sun is shared with webgpu.ts.
const FRAG = `#version 300 es
precision highp float;
in vec3 vPos;
in vec4 vColor;
in float vEmissive;
in vec3 vNormal;
in float vDerived;
in float vWindow;
in float vFlag;
uniform float uTime;
uniform float uNight;
uniform float uRain;
uniform float uWindowsLit;
uniform float uFog;
layout(location = 0) out vec4 fragColor;
layout(location = 1) out vec4 fxMask;
const vec3 SUN = vec3(${SUN.join(', ')});
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
void main() {
  float flicker = 1.0 + 0.06 * sin(uTime * 6.0 + vPos.x * 1.7 + vPos.y * 2.3 + vPos.z * 0.9);
  vec3 n = vDerived > 0.5 ? abs(normalize(cross(dFdx(vPos), dFdy(vPos)))) : vNormal;
  // One sun: ambient 0.56 plus 0.614 of the sun's share, so a top face is 1.0, -x 0.82, +z 0.90 and a bottom face 0.56.
  float light = 0.56 + 0.614 * max(dot(n, SUN), 0.0);
  // Night: a dim, cool sun and sky. Emissive surfaces keep their colour and get a little more gain.
  vec3 tint = mix(vec3(1.0), vec3(0.4, 0.48, 0.66), uNight) * mix(vec3(1.0), vec3(0.78, 0.82, 0.9), uRain);
  vec3 base = vColor.rgb;
  float emissive = vEmissive;
  bool window = vWindow > 0.5;
  if (window) {
    base = mix(vec3(0.13, 0.16, 0.22), base, uWindowsLit);
    emissive = max(emissive, uWindowsLit);
  }
  bool lava = !window && vEmissive > 0.78 && vColor.a > 0.99 && vColor.r >= vColor.g * 0.9 && vColor.r > vColor.b * 1.3;
  float heat = clamp((vEmissive - 0.78) / 0.22, 0.0, 1.0);
  bool water = !window && vColor.a > 0.5 && vColor.a < 0.65 && vColor.b > vColor.r * 1.8;
  bool mud = !window && vFlag > 0.5 && vColor.a > 0.99;
  if (mud) {
    // Mud: matte and brown, with a slow low-contrast creep. No ripples or glints.
    vec2 q = vPos.xz;
    float creep = 0.6 * vnoise(q * 1.3 + vec2(uTime * 0.02, uTime * 0.015)) + 0.4 * vnoise(q * 3.1 - vec2(uTime * 0.03, 0.0));
    base *= 0.9 + 0.2 * creep;
  }
  // Cool skylight on faces turned away from the sun, warm direct daylight.
  if (emissive == 0.0) {
    base = base * mix(vec3(0.86, 0.95, 1.1), vec3(1.07, 1.025, 0.96), smoothstep(0.55, 1.1, light));
  }
  vec3 glowing = base * flicker * (1.0 + 0.3 * uNight);
  if (lava) {
    // Fresh lava is a bright fluid with streaks of heat drifting over it and a slow pulse. As it cools, dark crust plates
    // cover more of it, and the cracks between the plates and thin fissures through them keep glowing red-orange.
    vec2 q = vPos.xz;
    float cover = smoothstep(0.25, 0.85, 1.0 - heat);
    float plates = vnoise(q * 0.9 + vec2(uTime * 0.05, -uTime * 0.03));
    float fine = vnoise(q * 2.7 + vec2(-uTime * 0.04, uTime * 0.03));
    float streak = 0.5 + 0.5 * sin((q.x * 0.9 + q.y * 0.5) * 3.0 + plates * 6.0 - uTime * 2.0);
    float pulse = 0.5 + 0.5 * sin(uTime * 1.6 + plates * 9.0);
    float edge = mix(1.15, 0.2, cover);
    float plate = smoothstep(edge, edge + 0.1, plates);
    float fissure = (1.0 - smoothstep(0.0, 0.06, abs(fine - 0.5))) * cover;
    vec3 fluid = base * (0.88 + 0.15 * streak + 0.05 * pulse);
    vec3 crack = mix(fluid, vec3(1.0, 0.42, 0.1) * (0.9 + 0.2 * pulse), cover);
    vec3 crust = mix(base * 0.5, vec3(0.1, 0.07, 0.07) * (0.8 + 0.4 * fine), cover);
    // Thin yellow channels move inside the hot flow. Cooler plates occlude them.
    float channel = smoothstep(0.73, 0.98, streak + 0.25 * (fine - 0.5)) * heat;
    glowing = mix(crust, mix(crack, vec3(1.0, 0.94, 0.52), channel), max(1.0 - plate, fissure));
    glowing = mix(glowing, base * 1.35, step(abs(n.y), 0.5) * (0.2 + 0.4 * heat));
  }
  vec3 lit = base * light * tint;
  vec3 col = mix(lit, glowing, emissive);
  float alpha = vColor.a;
  if (water) {
    // Ripples bend the top face; the sun glints off them.
    vec2 q = vPos.xz;
    vec2 rip = vec2(sin(q.x * 1.6 + uTime * 0.9 + sin(q.y * 1.3 - uTime * 0.5)), cos(q.y * 1.5 - uTime * 0.8 + sin(q.x * 1.1)));
    vec3 wn = normalize(vec3(rip.x * 0.155, 1.0, rip.y * 0.155));
    float glint = pow(max(dot(wn, normalize(SUN + vec3(0.0, 1.0, 0.0))), 0.0), 95.0);
    col *= 0.97 + 0.03 * rip.x;
    col += vec3(0.9, 0.95, 1.0) * glint * 0.7 * step(0.5, n.y) * (1.0 - uNight * 0.6);
    // Shoreline foam: a white band where the water meets land (vFlag is 1 at the shore and falls inland), broken up by
    // noise that moves with the water and lapped by a slow wave.
    float edge = vFlag + 0.25 * (vnoise(q * 2.2 + vec2(uTime * 0.5, uTime * 0.3)) - 0.5) + 0.12 * sin(uTime * 2.0 + q.x * 3.0 + q.y * 2.0);
    float foam = smoothstep(0.55, 0.7, edge) * (1.0 - uNight * 0.5);
    // Turquoise shoal and a second faint wave rolling in behind the breakers.
    float shoal = smoothstep(0.0, 0.65, vFlag);
    float breaker = 1.0 - smoothstep(0.0, 0.09, abs(edge - 0.32));
    col = col + (vec3(0.01, 0.19, 0.1) * shoal + vec3(0.23, 0.29, 0.26) * breaker) * (1.0 - uNight * 0.65);
    col = mix(col, vec3(0.94, 0.97, 1.0), foam * 0.9);
    alpha = mix(alpha, 0.96, foam);
  }
  // Haze: far and low surfaces lean toward the horizon colour, warmer and thicker in an eruption, cooler at night. Depth
  // is the window's depth buffer value (the orthographic camera makes it linear in distance); lava and fx-off draw clear.
  float erupt = uWindowsLit * (1.0 - uNight);
  float far = smoothstep(0.33, 0.46, gl_FragCoord.z);
  float low = 1.0 - smoothstep(0.0, 6.0, vPos.y);
  float haze = clamp((0.38 * far + 0.12 * low) * (1.0 + 0.3 * erupt), 0.0, 0.5) * uFog * (1.0 - emissive);
  vec3 hazeCol = mix(mix(vec3(0.36, 0.41, 0.46), vec3(0.45, 0.27, 0.17), erupt), vec3(0.08, 0.1, 0.16), uNight);
  col = mix(col, hazeCol, haze);
  fragColor = vec4(col, alpha);
  // Cooler lava glows and shimmers the air less.
  fxMask = vec4(lava ? emissive * (0.3 + 0.35 * heat) : emissive, lava ? 0.25 + 0.75 * heat : 0.0, 0.0, 1.0);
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
uniform float uEruption;
in vec2 vUv;
out vec4 fragColor;
const float HAZE_STEP = 0.009; // 6 steps = 0.054 of the screen height, about 40px at 720p
// Sky gradient for pixels that show the clear colour (fx alpha 0 and the sky's own colour): warm and ash-dark in an
// eruption, cool and dim at night. Smoke and water over the sky keep their colours.
const vec3 SKY_DAY = vec3(0.106, 0.137, 0.188);
const vec3 SKY_NIGHT = vec3(0.031, 0.043, 0.086);
void main() {
  vec4 f0 = texture(uFx, vUv);
  float heat = f0.g;
  for (int i = 1; i <= 6; i++) heat = max(heat, texture(uFx, vUv - vec2(0.0, float(i) * HAZE_STEP)).g);
  vec2 uv = vUv + heat * 0.0035 * vec2(sin(vUv.y * 220.0 + uTime * 7.0), cos(vUv.x * 180.0 + uTime * 5.0));
  vec3 col = texture(uScene, uv).rgb;
  vec3 top = mix(mix(SKY_DAY, vec3(0.09, 0.085, 0.09), uEruption), SKY_NIGHT, uNight);
  vec3 horizon = mix(mix(vec3(0.23, 0.27, 0.33), vec3(0.42, 0.22, 0.12), uEruption), vec3(0.05, 0.06, 0.11), uNight);
  vec3 sky = mix(horizon, top, smoothstep(0.4, 1.0, vUv.y));
  float clear = (1.0 - f0.a) * step(distance(col, SKY_DAY), 0.03) + (1.0 - f0.a) * step(distance(col, SKY_NIGHT), 0.03);
  col = mix(col, sky, clamp(clear, 0.0, 1.0));
  // The air over hot ground takes a warm cast.
  col += vec3(0.3, 0.11, 0.03) * heat * 0.18 * (1.0 - f0.r);
  vec3 glow = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    float radius = i < 4 ? 0.006 : 0.014;
    float angle = float(i) * 1.5707963 + (i < 4 ? 0.0 : 0.7853982);
    vec2 q = vUv + radius * vec2(cos(angle) / uAspect, sin(angle));
    glow += texture(uScene, q).rgb * texture(uFx, q).r;
  }
  // Retain the channels inside bright flows while casting warm light onto their banks.
  col += glow * (1.6 / 8.0) * (1.0 + uNight) * (1.0 - 0.85 * f0.g) * (vec3(1.0) - 0.65 * col);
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

// Camera-facing quads: one instance per particle (centre, half extents along the screen axes, colour). The screen axes
// come from the rows of viewProj, so the quads face the orthographic camera at any yaw.
const VERT_BILL = `#version 300 es
in vec3 aCenter;
in vec2 aHalf;
in vec4 aColor;
uniform mat4 uViewProj;
uniform vec3 uRight;
uniform vec3 uUp;
out vec3 vPos;
out vec4 vColor;
out float vEmissive;
out vec3 vNormal;
out float vDerived;
out float vWindow;
out float vFlag;
const vec2 CORNER[6] = vec2[6](vec2(-1.0, -1.0), vec2(1.0, -1.0), vec2(1.0, 1.0), vec2(-1.0, -1.0), vec2(1.0, 1.0), vec2(-1.0, 1.0));
void main() {
  vec2 c = CORNER[gl_VertexID];
  vec3 p = aCenter + uRight * (c.x * aHalf.x) + uUp * (c.y * aHalf.y);
  vPos = p;
  vColor = aColor;
  vEmissive = 0.0;
  vNormal = vec3(0.0, 1.0, 0.0);
  vDerived = 0.0;
  vWindow = 0.0;
  vFlag = 0.0;
  gl_Position = uViewProj * vec4(p, 1.0);
}`;

// Lays out the screen-right and screen-up directions of a column-major viewProj (rows 0 and 1, normalised).
function screenAxes(m: Float32Array): { right: Float32Array; up: Float32Array } {
  const norm = (x: number, y: number, z: number): Float32Array => {
    const l = Math.hypot(x, y, z) || 1;
    return new Float32Array([x / l, y / l, z / l]);
  };
  return { right: norm(m[0], m[4], m[8]), up: norm(m[1], m[5], m[9]) };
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

interface GpuBuffer {
  vao: WebGLVertexArrayObject;
  vbo: WebGLBuffer;
  count: number; // vertices (or instances, for billboards)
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

// Everything that lives in one WebGL2 context. Rebuilt from the CPU-side region meshes after a context loss.
interface Gl {
  draw(viewProj: Float32Array, timeSec: number, lighting: Lighting): void;
  resize(width: number, height: number): void;
  uploadRegion(index: number, mesh: RegionMesh): void;
  uploadChunks(vertices: Uint8Array): void;
  uploadParticles(vertices: Uint8Array): void;
  uploadBillboards(instances: Uint8Array): void;
}

// Builds the GL objects, programs and buffers for a context that is not lost.
function buildGl(gl: WebGL2RenderingContext, canvas: HTMLCanvasElement): Gl {
  const program = linkProgram(gl, VERT, FRAG);
  const uViewProj = gl.getUniformLocation(program, 'uViewProj');
  const uTime = gl.getUniformLocation(program, 'uTime');
  const uNight = gl.getUniformLocation(program, 'uNight');
  const uRain = gl.getUniformLocation(program, 'uRain');
  const uWindowsLit = gl.getUniformLocation(program, 'uWindowsLit');
  const uFog = gl.getUniformLocation(program, 'uFog');
  const aPos = gl.getAttribLocation(program, 'aPos');
  const aNormal = gl.getAttribLocation(program, 'aNormal');
  const aColor = gl.getAttribLocation(program, 'aColor');
  const aAux = gl.getAttribLocation(program, 'aAux');

  const billProgram = linkProgram(gl, VERT_BILL, FRAG);
  const bViewProj = gl.getUniformLocation(billProgram, 'uViewProj');
  const bRight = gl.getUniformLocation(billProgram, 'uRight');
  const bUp = gl.getUniformLocation(billProgram, 'uUp');
  const bTime = gl.getUniformLocation(billProgram, 'uTime');
  const bNight = gl.getUniformLocation(billProgram, 'uNight');
  const bRain = gl.getUniformLocation(billProgram, 'uRain');
  const bWindowsLit = gl.getUniformLocation(billProgram, 'uWindowsLit');
  const bFog = gl.getUniformLocation(billProgram, 'uFog');
  const bCenter = gl.getAttribLocation(billProgram, 'aCenter');
  const bHalf = gl.getAttribLocation(billProgram, 'aHalf');
  const bColor = gl.getAttribLocation(billProgram, 'aColor');

  const postProgram = linkProgram(gl, POST_VERT, POST_FRAG);
  const pPos = gl.getAttribLocation(postProgram, 'aPos');
  const pScene = gl.getUniformLocation(postProgram, 'uScene');
  const pFx = gl.getUniformLocation(postProgram, 'uFx');
  const pTime = gl.getUniformLocation(postProgram, 'uTime');
  const pNight = gl.getUniformLocation(postProgram, 'uNight');
  const pErupt = gl.getUniformLocation(postProgram, 'uEruption');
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

  // One vao per instance buffer: centre (float x3), half extents (float x2), colour (unorm8 x4), 24 bytes each.
  const makeInstanceBuffer = (): GpuBuffer => {
    const vao = must(gl.createVertexArray(), 'vertex array');
    const vbo = must(gl.createBuffer(), 'buffer');
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.enableVertexAttribArray(bCenter);
    gl.vertexAttribPointer(bCenter, 3, gl.FLOAT, false, BILLBOARD_BYTES, 0);
    gl.vertexAttribDivisor(bCenter, 1);
    gl.enableVertexAttribArray(bHalf);
    gl.vertexAttribPointer(bHalf, 2, gl.FLOAT, false, BILLBOARD_BYTES, 12);
    gl.vertexAttribDivisor(bHalf, 1);
    gl.enableVertexAttribArray(bColor);
    gl.vertexAttribPointer(bColor, 4, gl.UNSIGNED_BYTE, true, BILLBOARD_BYTES, 20);
    gl.vertexAttribDivisor(bColor, 1);
    gl.bindVertexArray(null);
    return { vao, vbo, count: 0 };
  };

  const fill = (b: GpuBuffer, bytes: Uint8Array, usage: number, stride: number): void => {
    gl.bindBuffer(gl.ARRAY_BUFFER, b.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, bytes, usage);
    b.count = bytes.length / stride;
  };

  const drawBuffer = (b: GpuBuffer): void => {
    if (b.count === 0) return;
    gl.bindVertexArray(b.vao);
    gl.drawArrays(gl.TRIANGLES, 0, b.count);
  };

  const drawInstances = (b: GpuBuffer): void => {
    if (b.count === 0) return;
    gl.bindVertexArray(b.vao);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, b.count);
  };

  const regions = new Map<number, { opaque: GpuBuffer; translucent: GpuBuffer }>();
  const chunks = makeBuffer();
  let chunkShadows: Uint8Array = new Uint8Array(0); // shadow quads of the last chunk upload, drawn with the particles
  const particles = makeBuffer();
  const billboards = makeInstanceBuffer();
  const BOTH = [gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1];
  const LIT_ONLY = [gl.COLOR_ATTACHMENT0];

  // Effects targets exist only while fx is on, and are rebuilt at the next draw after a resize.
  let targets: Targets | null = null;
  let targetsStale = true;

  const clearScene = (fx: boolean, lighting: Lighting): void => {
    gl.depthMask(true);
    gl.clearBufferfv(gl.COLOR, 0, lighting.night ? NIGHT_SKY_RGBA : SKY_RGBA);
    if (fx) gl.clearBufferfv(gl.COLOR, 1, NO_FX);
    gl.clearBufferfv(gl.DEPTH, 0, FAR_DEPTH);
  };

  // Multisample resolve per attachment, then the post pass to the canvas.
  const postProcess = (t: Targets, timeSec: number, lighting: Lighting): void => {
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
    gl.uniform1f(pErupt, lighting.windowsLit && !lighting.night ? 1 : 0);
    gl.bindVertexArray(quadVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
  };

  // Frees the old targets and allocates the sized pair; called from draw only while fx is on.
  function rebuild(): Targets {
    if (targets) freeTargets(gl, targets);
    targets = createTargets(gl, canvas.width, canvas.height);
    targetsStale = false;
    return targets;
  }

  return {
    resize(width, height) {
      gl.viewport(0, 0, width, height);
      targetsStale = true;
      canvas.width = width;
      canvas.height = height;
    },
    uploadRegion(index, mesh: RegionMesh) {
      let r = regions.get(index);
      if (!r) {
        r = { opaque: makeBuffer(), translucent: makeBuffer() };
        regions.set(index, r);
      }
      // Shadow quads leave the opaque list and join the translucent one, so they blend over the ground they lie on.
      const shade = splitTagged(mesh.opaque);
      fill(r.opaque, shade.plain, gl.STATIC_DRAW, VERTEX_BYTES);
      fill(r.translucent, joinBytes([mesh.translucent, shade.shadow]), gl.STATIC_DRAW, VERTEX_BYTES);
    },
    uploadChunks(vertices) {
      const split = splitTagged(vertices);
      chunkShadows = split.shadow;
      fill(chunks, split.plain, gl.DYNAMIC_DRAW, VERTEX_BYTES);
    },
    uploadParticles(vertices) {
      // Point vertices are not drawn here: they reach the billboard pass through uploadBillboards.
      fill(particles, joinBytes([splitTagged(vertices).plain, chunkShadows]), gl.DYNAMIC_DRAW, VERTEX_BYTES);
    },
    uploadBillboards(instances) {
      fill(billboards, instances, gl.DYNAMIC_DRAW, BILLBOARD_BYTES);
    },
    draw(viewProj, timeSec, lighting) {
      const fxTargets = lighting.fx ? (targetsStale ? rebuild() : targets) : null;
      if (fxTargets) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, fxTargets.msaa);
        gl.drawBuffers(BOTH);
      } else {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      }
      clearScene(fxTargets !== null, lighting);
      gl.useProgram(program);
      gl.uniformMatrix4fv(uViewProj, false, viewProj);
      gl.uniform1f(uTime, timeSec);
      gl.uniform1f(uNight, lighting.night ? 1 : 0);
      gl.uniform1f(uRain, lighting.rain ? 1 : 0);
      gl.uniform1f(uWindowsLit, lighting.windowsLit ? 1 : 0);
      gl.uniform1f(uFog, lighting.fx ? 1 : 0);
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
      const { right, up } = screenAxes(viewProj);
      gl.useProgram(billProgram);
      gl.uniformMatrix4fv(bViewProj, false, viewProj);
      gl.uniform3fv(bRight, right);
      gl.uniform3fv(bUp, up);
      gl.uniform1f(bTime, timeSec);
      gl.uniform1f(bNight, lighting.night ? 1 : 0);
      gl.uniform1f(bRain, lighting.rain ? 1 : 0);
      gl.uniform1f(bWindowsLit, lighting.windowsLit ? 1 : 0);
      gl.uniform1f(bFog, lighting.fx ? 1 : 0);
      drawInstances(billboards);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
      if (fxTargets) {
        gl.drawBuffers(BOTH);
        postProcess(fxTargets, timeSec, lighting);
      }
    },
  };
}

// Renders through a WebGL2 context on canvas. The CPU-side region meshes are kept, so after a context loss recreate()
// rebuilds every GPU object from them. The canvas is scaled by renderScale (the post pass upscales it).
export function createWebGL2Renderer(canvas: HTMLCanvasElement, options: RendererOptions = {}): Renderer {
  const gl = canvas.getContext('webgl2', { antialias: true });
  if (!gl) throw new Error('WebGL2 is not available in this browser');
  const scale = clampScale(options.renderScale);
  const regionMeshes = new Map<number, RegionMesh>();
  let lighting: Lighting = { fx: true, night: false, rain: false, windowsLit: false };
  let size: [number, number] = [canvas.width, canvas.height];
  let inner: Gl | null = null;
  const loss = new LossState();
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    inner = null;
    loss.markLost('WebGL2 context lost');
  });

  const build = (): void => {
    inner = buildGl(gl, canvas);
    for (const [index, mesh] of regionMeshes) inner.uploadRegion(index, mesh);
    inner.resize(size[0], size[1]);
  };
  build();

  return {
    kind: 'webgl2',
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
      // A lost context is not restored by WebGL2 itself: the canvas must be replaced.
      if (gl.isContextLost()) return false;
      build();
      loss.recovered();
      return true;
    },
    resize(width, height) {
      size = [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
      inner?.resize(size[0], size[1]);
    },
    uploadRegion(index, mesh) {
      regionMeshes.set(index, mesh);
      inner?.uploadRegion(index, mesh);
    },
    uploadChunks(vertices) {
      inner?.uploadChunks(vertices);
    },
    uploadParticles(vertices) {
      inner?.uploadParticles(vertices);
    },
    uploadBillboards(instances) {
      inner?.uploadBillboards(instances);
    },
    setLighting(next) {
      lighting = next;
    },
    draw(viewProj, timeSec) {
      inner?.draw(viewProj, timeSec, lighting);
    },
  };
}
