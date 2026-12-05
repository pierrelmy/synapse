import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { viteStaticCopy } from "vite-plugin-static-copy";
// @ts-expect-error type error without @types/node package
import process from "node:process";
// @ts-expect-error type error without @types/node package
import { fileURLToPath } from "node:url";
const host = process.env.TAURI_DEV_HOST;

// https://vite.dev/config/
export default defineConfig(() => ({
  plugins: [react(), viteStaticCopy({ targets: [
    { src: "node_modules/pdfjs-dist/cmaps", dest: "pdf" },
    { src: "node_modules/pdfjs-dist/standard_fonts", dest: "pdf" },
  ] })],
  resolve: {
    // The CJS palette and our dialog title must share one Headless UI context.
    alias: [{
      find: /^@headlessui\/react$/,
      replacement: fileURLToPath(import.meta.resolve("@headlessui/react")),
    }],
  },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
}));
