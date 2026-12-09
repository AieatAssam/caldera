import { defineConfig } from '@playwright/test';

const PORT = 4173;
// GitHub runners have no GPU: everything is software-rendered on a few cores, so run serially with room to breathe.
const CI = !!process.env.CI;

export default defineConfig({
  testDir: 'e2e',
  workers: CI ? 1 : undefined,
  timeout: CI ? 180_000 : 30_000,
  retries: CI ? 1 : 0,
  use: {
    baseURL: `http://localhost:${PORT}`,
    headless: true,
    viewport: { width: 1280, height: 720 },
    launchOptions: {
      // WebGPU needs the unsafe flag and Vulkan feature; the swiftshader flags keep WebGL2 identical to before.
      args: [
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
        '--ignore-gpu-blocklist',
        // No GPU on CI: a WebGPU device there is lost at once, so let the app take its WebGL2 path.
        ...(CI ? [] : ['--enable-unsafe-webgpu', '--enable-features=Vulkan,WebGPU']),
      ],
    },
  },
  projects: [
    { name: 'chromium', grepInvert: /WebGPU backend/, use: { browserName: 'chromium' } },
    // Real-GPU WebGPU run: local only (CI has no GPU; its WebGPU device is lost at once).
    ...(CI
      ? []
      : [
        {
          name: 'webgpu-gpu',
          grep: /WebGPU backend/,
          use: {
            browserName: 'chromium',
            channel: 'chromium',
            launchOptions: { args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan,WebGPU'] },
          },
        },
        ]),
  ],
  webServer: {
    command: `npm run build && npm run preview -- --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
  },
});
