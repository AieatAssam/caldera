import type { RegionMesh } from './mesh';
import { createWebGL2Renderer } from './webgl2';
import { createWebGPURenderer } from './webgpu';

// Per-frame lighting: fx adds glow, heat haze and vignette (off draws the plain scene); night dims and cools the sun
// and sky and strengthens the glow; rain dims and cools it a little less; windowsLit makes house windows emissive
// (night and eruption) instead of dark glass.
export interface Lighting {
  readonly fx: boolean;
  readonly night: boolean;
  readonly rain: boolean;
  readonly windowsLit: boolean;
}

export interface Renderer {
  readonly kind: 'webgl2' | 'webgpu';
  resize(width: number, height: number): void; // drawing-buffer pixels
  uploadRegion(index: number, mesh: RegionMesh): void; // replace GPU buffers for that region (positions are world coordinates)
  uploadChunks(vertices: Uint8Array): void; // falling chunks, replaced every frame
  uploadParticles(vertices: Uint8Array): void; // smoke puffs, replaced every frame, drawn translucent
  setLighting(lighting: Lighting): void;
  draw(viewProj: Float32Array, timeSec: number): void; // column-major 4x4
}

// WebGPU capability checks run before getContext, since a canvas can only hand out one context type.
export async function createRenderer(canvas: HTMLCanvasElement, prefer?: 'webgl2' | 'webgpu'): Promise<Renderer> {
  const gpu = prefer === 'webgl2' ? null : await createWebGPURenderer(canvas);
  const renderer = gpu ?? createWebGL2Renderer(canvas);
  console.info(`renderer: ${renderer.kind}`);
  return renderer;
}
