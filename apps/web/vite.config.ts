import { defineConfig, type HtmlTagDescriptor } from 'vite';
import solid from 'vite-plugin-solid';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

// CSS screen widths, heights and pixel ratios for the PNGs in public/brand/launch.
const appleScreens = [
  [375, 667, 2], [414, 736, 3], [375, 812, 3],
  [414, 896, 2], [414, 896, 3], [390, 844, 3],
  [393, 852, 3], [402, 874, 3], [420, 912, 3], [428, 926, 3],
  [430, 932, 3], [440, 956, 3],
  [744, 1133, 2], [768, 1024, 2], [810, 1080, 2], [820, 1180, 2],
  [834, 1112, 2], [834, 1194, 2], [834, 1210, 2],
  [1024, 1366, 2], [1032, 1376, 2],
] as const;

function appleLaunchImageTags(): HtmlTagDescriptor[] {
  return appleScreens.flatMap(([deviceWidth, deviceHeight, density]) =>
    (['portrait', 'landscape'] as const).map((orientation) => {
      const [width, height] = orientation === 'portrait'
        ? [deviceWidth, deviceHeight]
        : [deviceHeight, deviceWidth];
      return {
        tag: 'link',
        attrs: {
          rel: 'apple-touch-startup-image',
          href: `/brand/launch/${width * density}x${height * density}-${density}x.png?palette=mint`,
          media: `(device-width: ${deviceWidth}px) and (device-height: ${deviceHeight}px) and `
            + `(-webkit-device-pixel-ratio: ${density}) and (orientation: ${orientation})`,
        },
        injectTo: 'head',
      };
    }),
  );
}

export default defineConfig({
  plugins: [
    tailwindcss(),
    solid(),
    { name: 'apple-launch-images', transformIndexHtml: appleLaunchImageTags },
    VitePWA({
      registerType: 'prompt',
      injectRegister: false,
      manifest: {
        name: 'Vibe Music',
        short_name: 'Vibe Music',
        id: '/',
        description: 'Self-hosted personal music streaming web application',
        theme_color: '#E7F7F5',
        background_color: '#E7F7F5',
        display: 'standalone',
        start_url: '/',
        icons: (['any', 'maskable'] as const).flatMap((purpose) =>
          [192, 512].map((size) => ({
            src: `/brand/vibe-app${purpose === 'maskable' ? '-maskable' : ''}-${size}.png`,
            sizes: `${size}x${size}`,
            type: 'image/png',
            purpose,
          })),
        ),
      },
      workbox: {
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//, /^\/healthz$/, /^\/readyz$/, /^\/metrics$/],
        // Native Apple launch images are selected by device, so keep them out of the app-shell precache.
        globPatterns: ['**/*.{js,css,html,svg,webmanifest}', 'brand/*.png', 'favicon.ico'],
        cleanupOutdatedCaches: true,
        runtimeCaching: [
          {
            urlPattern: /^\/api\//,
            handler: 'NetworkOnly',
          },
          {
            urlPattern: /^\/(healthz|readyz|metrics)$/,
            handler: 'NetworkOnly',
          },
          {
            urlPattern: ({ request }) =>
              request.destination === 'audio' || request.headers.has('range'),
            handler: 'NetworkOnly',
          },
        ],
      },
    }),
  ],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:8080',
      '/healthz': 'http://127.0.0.1:8080',
      '/readyz': 'http://127.0.0.1:8080',
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
  },
});
