import { defineConfig } from '@playwright/test';

const PORT = 4173;

export default defineConfig({
  testDir: 'e2e',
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
        '--enable-unsafe-webgpu',
        '--enable-features=Vulkan,WebGPU',
      ],
    },
  },
  projects: [
    { name: 'chromium', grepInvert: /WebGPU backend/, use: { browserName: 'chromium' } },
    // New headless on the real GPU: without swiftshader, WebGPU gets the Metal adapter instead of a CPU fallback.
    {
      name: 'webgpu-gpu',
      grep: /WebGPU backend/,
      use: {
        browserName: 'chromium',
        channel: 'chromium',
        launchOptions: { args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan,WebGPU'] },
      },
    },
  ],
  webServer: {
    command: `npm run build && npm run preview -- --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
  },
});
