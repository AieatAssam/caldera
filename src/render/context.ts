// Canvas-level facts shared by the render backends.

// Canvases that have handed out a WebGPU context. Such a canvas cannot serve WebGL2 any more.
const gpuCanvases = new WeakSet<HTMLCanvasElement>();
export function noteWebGPUContext(canvas: HTMLCanvasElement): void {
  gpuCanvases.add(canvas);
}
export function holdsWebGPUContext(canvas: HTMLCanvasElement): boolean {
  return gpuCanvases.has(canvas);
}

// Render scale in (0, 1]; anything else means full size.
export function clampScale(scale: number | undefined): number {
  return scale !== undefined && scale > 0 && scale <= 1 ? scale : 1;
}
