import { defineConfig, type ViteUserConfig } from "vitest/config";
import path from "path";

/**
 * The runtime ships as one ESM bundle built from `ts/pp-utilities.ts`, which
 * registers the global `pp` singleton and pulls in the rest of the runtime.
 *
 * - `vite build`             -> dist/pp-reactive-v2.js      (readable, for debugging)
 * - `vite build --mode min`  -> dist/pp-reactive-v2.min.js  (minified, for shipping:
 *   internal names renamed, every message still in full; `settings/minify.ts`)
 *
 * `vitest run --mode mangled` (`npm run test:mangled`) runs the suite on a runtime
 * whose internal names are renamed as the minified bundle renames them.
 */
export default defineConfig(async ({ mode }) => {
  const minified = mode === "min";
  const root = import.meta.dirname;
  const renamed = mode === "mangled";
  const minify = minified || renamed ? await import("./settings/minify.js") : null;

  const config: ViteUserConfig = {
    publicDir: false,
    plugins: minify && renamed ? [minify.renamedForTests(root)] : [],
    test: {
      environment: "jsdom",
      // One jsdom per worker, but every test file still runs in its own VM context,
      // so the global `pp` singleton never leaks between files (`isolate: false`
      // would share it). VM contexts omit Node's web streams; the setup file below
      // restores them for the RpcClient streaming tests.
      pool: "vmThreads",
      isolate: true,
      include: ["ts/**/*.test.ts", "settings/**/*.test.ts"],
      setupFiles: [
        "ts/__tests__/setup/web-streams.ts",
        "ts/__tests__/setup/source-compiler.ts",
      ],
      clearMocks: true,
      restoreMocks: true,
    },
    build: {
      outDir: "dist",
      // Both variants share dist/, so neither build may wipe the other.
      emptyOutDir: false,
      // Vite 8 minifies with oxc, which drops legal comments by default.
      minify: minified,
      sourcemap: false,
      chunkSizeWarningLimit: 1000,
      rollupOptions: {
        input: path.resolve(root, "ts/pp-utilities.ts"),
        preserveEntrySignatures: "exports-only",
        output: {
          entryFileNames: minified ? "pp-reactive-v2.min.js" : "pp-reactive-v2.js",
          codeSplitting: false,
          ...(minify && minified ? { minify: minify.minifyOptions(root) } : {}),
        },
      },
    },
    define: { "process.env.NODE_ENV": '"production"' },
  };
  return config;
});
