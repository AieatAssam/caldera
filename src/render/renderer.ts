import type { RegionMesh } from './mesh';
import { holdsWebGPUContext } from './context';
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

export interface RendererOptions {
  readonly renderScale?: number; // 0.5..1 of the drawing buffer the scene is rendered at; the canvas is upscaled
}

export interface Renderer {
  readonly kind: 'webgl2' | 'webgpu';
  // True once the GPU device or context is gone: draw() does nothing until recreate() succeeds.
  readonly lost: boolean;
  readonly lostReason: string | null;
  onLost(callback: (reason: string) => void): void; // called once per loss, with the reason
  // Rebuilds GPU resources from the CPU-side region meshes given to uploadRegion. Resolves true when drawing again;
  // false when the canvas itself must be replaced (see FreshCanvasRequired) before a renderer can exist again.
  recreate(): Promise<boolean>;
  resize(width: number, height: number): void; // drawing-buffer pixels
  uploadRegion(index: number, mesh: RegionMesh): void; // replace GPU buffers for that region (positions are world coordinates)
  uploadChunks(vertices: Uint8Array): void; // falling chunks, replaced every frame
  uploadParticles(vertices: Uint8Array): void; // translucent cube-mesh overlays, replaced every frame
  // Camera-facing quads, one 24-byte instance each (see BILLBOARD_BYTES in particles.ts), drawn translucent.
  uploadBillboards(instances: Uint8Array): void;
  setLighting(lighting: Lighting): void;
  draw(viewProj: Float32Array, timeSec: number): void; // column-major 4x4
}

// Thrown when a canvas already holds a WebGPU context, which it cannot give up for WebGL2: the caller must replace
// the canvas and create the renderer again.
export class FreshCanvasRequired extends Error {
  constructor() {
    super('canvas already holds a WebGPU context; a fresh canvas is needed for WebGL2');
    this.name = 'FreshCanvasRequired';
  }
}

// WebGPU capability checks run before getContext, since a canvas can only hand out one context type.
export async function createRenderer(
  canvas: HTMLCanvasElement,
  prefer?: 'webgl2' | 'webgpu',
  options: RendererOptions = {},
): Promise<Renderer> {
  const gpu = prefer === 'webgl2' ? null : await createWebGPURenderer(canvas, options);
  if (gpu) {
    console.info(`renderer: ${gpu.kind}`);
    return gpu;
  }
  if (holdsWebGPUContext(canvas)) throw new FreshCanvasRequired();
  const renderer = createWebGL2Renderer(canvas, options);
  console.info(`renderer: ${renderer.kind}`);
  return renderer;
}
