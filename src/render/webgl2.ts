import { VERTEX_BYTES, type RegionMesh } from './mesh';
import type { Renderer } from './renderer';

// Normal index order matches mesh.ts faces: +x, -x, +y, -y, +z, -z.
const VERT = `#version 300 es
in vec3 aPos;
in float aNormal;
in vec4 aColor;
in float aEmissive;
uniform mat4 uViewProj;
out vec3 vPos;
out vec4 vColor;
out float vLight;
out float vEmissive;
void main() {
  vLight = aNormal == 2.0 ? 1.0 : aNormal == 3.0 ? 0.45 : aNormal >= 4.0 ? 0.62 : 0.80;
  vPos = aPos;
  vColor = aColor;
  vEmissive = aEmissive;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}`;

const FRAG = `#version 300 es
precision highp float;
in vec3 vPos;
in vec4 vColor;
in float vLight;
in float vEmissive;
uniform float uTime;
out vec4 fragColor;
void main() {
  float flicker = 1.0 + 0.06 * sin(uTime * 6.0 + vPos.x * 1.7 + vPos.y * 2.3 + vPos.z * 0.9);
  vec3 shaded = mix(vColor.rgb * vLight, vColor.rgb * flicker, vEmissive);
  fragColor = vec4(shaded, vColor.a);
}`;

const SKY = [0x1b / 255, 0x23 / 255, 0x30 / 255];

interface GpuBuffer {
  vao: WebGLVertexArrayObject;
  vbo: WebGLBuffer;
  count: number; // vertices
}

interface RegionBuffers {
  opaque: GpuBuffer;
  translucent: GpuBuffer;
}

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const s = gl.createShader(type)!;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`shader compile failed: ${gl.getShaderInfoLog(s)}`);
  return s;
}

function linkProgram(gl: WebGL2RenderingContext): WebGLProgram {
  const p = gl.createProgram()!;
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, VERT));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, FRAG));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`program link failed: ${gl.getProgramInfoLog(p)}`);
  return p;
}

export function createWebGL2Renderer(canvas: HTMLCanvasElement): Renderer {
  const gl = canvas.getContext('webgl2', { antialias: true });
  if (!gl) throw new Error('WebGL2 is not available in this browser');

  const program = linkProgram(gl);
  const uViewProj = gl.getUniformLocation(program, 'uViewProj');
  const uTime = gl.getUniformLocation(program, 'uTime');
  const aPos = gl.getAttribLocation(program, 'aPos');
  const aNormal = gl.getAttribLocation(program, 'aNormal');
  const aColor = gl.getAttribLocation(program, 'aColor');
  const aEmissive = gl.getAttribLocation(program, 'aEmissive');

  const makeBuffer = (): GpuBuffer => {
    const vao = gl.createVertexArray()!;
    const vbo = gl.createBuffer()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 3, gl.UNSIGNED_BYTE, false, VERTEX_BYTES, 0);
    gl.enableVertexAttribArray(aNormal);
    gl.vertexAttribPointer(aNormal, 1, gl.UNSIGNED_BYTE, false, VERTEX_BYTES, 3);
    gl.enableVertexAttribArray(aColor);
    gl.vertexAttribPointer(aColor, 4, gl.UNSIGNED_BYTE, true, VERTEX_BYTES, 4);
    gl.enableVertexAttribArray(aEmissive);
    gl.vertexAttribPointer(aEmissive, 1, gl.UNSIGNED_BYTE, true, VERTEX_BYTES, 8);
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

  return {
    kind: 'webgl2',
    resize(width, height) {
      canvas.width = width;
      canvas.height = height;
      gl.viewport(0, 0, width, height);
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
    draw(viewProj, timeSec) {
      gl.clearColor(SKY[0], SKY[1], SKY[2], 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.useProgram(program);
      gl.uniformMatrix4fv(uViewProj, false, viewProj);
      gl.uniform1f(uTime, timeSec);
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
      for (const r of regions.values()) drawBuffer(r.translucent);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    },
  };
}
