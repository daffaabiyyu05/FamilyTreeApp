import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

/**
 * Injects a strict, zero-network Content-Security-Policy meta tag into the
 * production HTML build (leaving Vite dev server HMR unaffected in dev mode).
 *
 * Security notes:
 * - Blocks all external scripts, fonts, images, and network connections (zero-server privacy).
 * - Blocks object/embed plugins (`object-src 'none'`) and base-tag hijacking (`base-uri 'none'`).
 * - Allows `blob:` and `data:` only for locally generated image previews and PDF raster embedding.
 * - Note: `frame-ancestors` cannot be enforced via `<meta>` tags and is configured at the HTTP layer
 *   where supported (GitHub Pages does not expose custom HTTP response headers).
 */
function productionCspPlugin(): Plugin {
  const cspContent = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "font-src 'self'",
    "connect-src 'self' blob:",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
  ].join('; ');

  return {
    name: 'inject-production-csp',
    apply: 'build',
    transformIndexHtml(html) {
      return html.replace(
        '<meta charset="UTF-8" />',
        `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${cspContent}" />`
      );
    },
  };
}

export default defineConfig(({ mode }) => {
  const isProd = mode === 'production';

  return {
    base: './', // Relative asset paths for GitHub Pages subpaths & custom domains
    plugins: [
      react(),
      tailwindcss(),
      productionCspPlugin(),
      VitePWA({
        registerType: 'autoUpdate',
        injectRegister: false, // Registered inside bundled module via virtual:pwa-register (no inline script)
        includeAssets: ['favicon.svg', 'pwa-192x192.png', 'pwa-512x512.png'],
        workbox: {
          globPatterns: ['**/*.{js,css,html,svg,png,ico,woff2}'],
          cleanupOutdatedCaches: true,
          maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        },
        manifest: {
          name: 'Family Tree Builder',
          short_name: 'FamilyTree',
          description: 'Privacy-first, local-only family tree builder.',
          theme_color: '#1e293b',
          background_color: '#f8fafc',
          display: 'standalone',
          start_url: './',
          scope: './',
          icons: [
            {
              src: './pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
            },
            {
              src: './pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any maskable',
            },
          ],
        },
      }),
    ],
    build: {
      sourcemap: false, // Security: never publish source maps in production bundles
      target: 'es2022',
      rollupOptions: {
        output: {
          manualChunks: {
            'vendor-react': ['react', 'react-dom', 'zustand', 'zundo'],
            'vendor-flow': ['@xyflow/react'],
            'vendor-elk': ['elkjs/lib/elk.bundled.js'],
          },
        },
      },
    },
    esbuild: isProd
      ? {
          drop: ['debugger'],
          pure: ['console.log', 'console.debug'],
        }
      : undefined,
  };
});
