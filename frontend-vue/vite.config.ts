/// <reference types="vitest/config" />
import { fileURLToPath, URL } from "node:url";

import vue from "@vitejs/plugin-vue";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vitest/config";
import { VitePWA } from "vite-plugin-pwa";

const coreSrc = fileURLToPath(new URL("../frontend/src", import.meta.url));

export default defineConfig({
  base: process.env.VITE_BASE_PATH ?? "/",
  plugins: [
    vue(),
    tailwindcss(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["favicon.svg"],
      manifest: {
        name: "FinanceFury",
        short_name: "FinanceFury",
        description: "Личный учёт финансов / Personal finance tracker",
        lang: "ru",
        display: "standalone",
        start_url: ".",
        scope: ".",
        background_color: "#ffffff",
        theme_color: "#ffffff",
        icons: [
          { src: "pwa-192.png", sizes: "192x192", type: "image/png" },
          { src: "pwa-512.png", sizes: "512x512", type: "image/png" },
          { src: "pwa-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,svg,png,woff2}"],
        navigateFallbackDenylist: [/^\/api\//],
      },
      devOptions: { enabled: false },
    }),
  ],
  resolve: {
    alias: {
      "@core": coreSrc,
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
    // @core sources live outside frontend-vue/, so their bare imports cannot
    // walk up to this app's node_modules (on the host they accidentally hit
    // frontend/node_modules; in Docker that tree does not exist). Dedupe
    // forces resolution from the project root and keeps a single dexie/
    // decimal.js instance in the bundle.
    dedupe: ["dexie", "decimal.js"],
  },
  server: {
    port: 5174,
    proxy: {
      // Migration tool only (one-time, from local dev while the backend exists).
      "/api": "http://localhost:8000",
      // Quote proxy routes — mirror /quote-proxy/server.mjs so `vite dev`
      // serves quotes without a separate :8787 process. Enabled via
      // VITE_PROXY_URL=/quotes in .env.local (see src/quotes/proxy.ts).
      // moex skips TLS validation like the standalone proxy: iss.moex.com
      // serves a cert chain rooted at the Russian Trusted Root CA that
      // Node's CA bundle doesn't ship.
      "/quotes/moex": {
        target: "https://iss.moex.com",
        changeOrigin: true,
        secure: false,
        rewrite: (p: string) => p.replace(/^\/quotes\/moex(?=\/|$)/, "/iss"),
      },
      "/quotes/okx": {
        target: "https://www.okx.com",
        changeOrigin: true,
        rewrite: (p: string) => p.replace(/^\/quotes\/okx(?=\/|$)/, ""),
      },
      "/quotes/cbr": {
        target: "https://www.cbr.ru",
        changeOrigin: true,
        rewrite: (p: string) => p.replace(/^\/quotes\/cbr(?=\/|$)/, ""),
      },
    },
  },
  build: {
    cssMinify: true,
  },
  test: {
    environment: "node",
    setupFiles: ["./src/test-setup.ts"],
    include: ["src/**/*.test.ts"],
  },
});
