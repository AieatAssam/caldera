import type { RegionMesh } from './mesh';
import { createWebGL2Renderer } from './webgl2';
import { createWebGPURenderer } from './webgpu';

export interface Renderer {
  readonly kind: 'webgl2' | 'webgpu';
  resize(width: number, height: number): void; // drawing-buffer pixels
  uploadRegion(index: number, mesh: RegionMesh): void; // replace GPU buffers for that region (positions are world coordinates)
  uploadChunks(vertices: Uint8Array): void; // falling chunks, replaced every frame
  uploadParticles(vertices: Uint8Array): void; // smoke puffs, replaced every frame, drawn translucent
  setEffects(on: boolean): void; // glow, heat haze and vignette; off draws the plain scene
  draw(viewProj: Float32Array, timeSec: number): void; // column-major 4x4
}

// WebGPU capability checks run before getContext, since a canvas can only hand out one context type.
export async function createRenderer(canvas: HTMLCanvasElement, prefer?: 'webgl2' | 'webgpu'): Promise<Renderer> {
  const gpu = prefer === 'webgl2' ? null : await createWebGPURenderer(canvas);
  const renderer = gpu ?? createWebGL2Renderer(canvas);
  console.info(`renderer: ${renderer.kind}`);
  return renderer;
}
