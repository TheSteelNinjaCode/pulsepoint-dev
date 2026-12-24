import { defineConfig, type Plugin } from "vite";
import { readFileSync } from "node:fs";
import path from "path";
import { AppRouter } from "./app-router";

/**
 * Live testing server: `npm run live`, then open http://127.0.0.1:4180/
 *
 * Serves the file-routed app under `src/app` the way a server serves a page:
 * `settings/app-router.ts` renders the matched route (page, layouts, imported
 * components from `src/components`) into the `<slot />` of `public/index.html`,
 * and every extensionless URL goes through it, including the fetches the
 * runtime's SPA navigation makes. `public/live-tests.js` is served
 * BYTE-FOR-BYTE. Vite's own HTML pipeline must not touch them: it
 * rewrites `<img srcset>` as a list of asset URLs, which reduces
 * `srcset="{a ? '' : b}"` to `srcset="b}"` before PulsePoint ever sees it.
 * Vite still serves the runtime from `ts/` (the page imports `/ts/main.ts`),
 * so source edits are live without a build.
 *
 * `npm run live:strict` (`--mode strict`) serves the same app the way a
 * production server must: each route as component definitions the runtime
 * instantiates, its code compiled ahead of time into `/_pp/client.js`
 * (settings/client-compiler.ts), and a Content-Security-Policy with no
 * `'unsafe-eval'` and no inline script. Nothing is compiled in the browser.
 */
const root = path.resolve(import.meta.dirname, "..");
const PIXEL = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");

/** A production page's policy, with the dev server's reload socket allowed. */
const STRICT_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self' ws://127.0.0.1:* ws://localhost:*",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
  "require-trusted-types-for 'script'",
  "trusted-types pulsepoint",
].join("; ");
const CLIENT_PATH = "/_pp/client.js";
const INSTALL_SCRIPT = /<script\b[^>]*\bsrc="\/ts\/dev\/install\.ts"[^>]*><\/script>/;

function rawLivePage(strict: boolean): Plugin {
  const indexFile = path.join(root, "public", "index.html");
  const testsFile = path.join(root, "public", "live-tests.js");
  const srcDir = path.join(root, "src");
  const router = new AppRouter({ root });
  const isRouteRequest = (pathname: string) =>
    !/^\/(?:@|node_modules\/|ts\/|__|_pp\/)/.test(pathname) && !/\.[A-Za-z0-9]+$/.test(pathname);

  return {
    name: "pp-raw-live-page",
    configureServer(server) {
      server.watcher.add([indexFile, testsFile, srcDir]);
      const reload = (file: string) => {
        const resolved = path.resolve(file);
        if (resolved === indexFile || resolved === testsFile || resolved.startsWith(srcDir + path.sep)) {
          server.ws.send({ type: "full-reload" });
        }
      };
      server.watcher.on("change", reload);
      server.watcher.on("add", reload);
      server.watcher.on("unlink", reload);

      server.middlewares.use((req, res, next) => {
        const url = new URL(req.url ?? "/", "http://localhost");
        const send = (type: string, body: string | Buffer, status = 200) => {
          const headers: Record<string, string> = { "content-type": type, "cache-control": "no-store" };
          if (strict && type.startsWith("text/html")) headers["content-security-policy"] = STRICT_CSP;
          res.writeHead(status, headers);
          res.end(body);
        };

        if (url.pathname === "/live-tests.js") {
          return send("text/javascript", readFileSync(testsFile));
        }
        if (strict && url.pathname === CLIENT_PATH) {
          try {
            return send("text/javascript", router.clientScript());
          } catch (error) {
            server.config.logger.error(`[CLIENT-COMPILE-ERROR] ${error instanceof Error ? error.message : error}`);
            return send("text/javascript", "globalThis.__pp_client = {};", 500);
          }
        }
        // A request that still carries a raw `{...}` placeholder is the bug the
        // live tests look for: fail it loudly instead of serving a pixel.
        if (/[{}]|%7B|%7D/i.test(req.url ?? "")) {
          server.config.logger.warn(`[BRACE-REQUEST] ${req.url}`);
          return send("text/plain", "raw placeholder URL", 404);
        }
        const isGet = req.method === "GET" || req.method === "HEAD";
        if (isGet && (url.pathname === "/index.html" || isRouteRequest(url.pathname))) {
          const pathname = url.pathname === "/index.html" ? "/" : url.pathname;
          const { status, html } = router.render(pathname, { compiled: strict });
          if (status === 500) server.config.logger.error(`[RENDER-ERROR] ${pathname}`);
          // Only addition to the rendered page: the Vite client (a separate
          // script) for reload on save.
          let page = html.replace("</head>", `<script type="module" src="/@vite/client"></script>\n</head>`);
          if (strict) {
            // The registry in place of the in-browser compiler.
            page = page.replace(
              INSTALL_SCRIPT,
              `<script src="${CLIENT_PATH}"></script>\n    <script type="module" src="/ts/dev/install-compiled.ts"></script>`,
            );
          }
          return send("text/html; charset=utf-8", page, status);
        }
        // Test images need not exist; answer with a 1x1 GIF to keep 404s out
        // of the console.
        if (/\.(gif|png|jpe?g|webp|avif)$/i.test(url.pathname)) {
          return send("image/gif", PIXEL);
        }
        next();
      });
    },
  };
}

export default defineConfig(({ mode }) => ({
  root,
  publicDir: false,
  plugins: [rawLivePage(mode === "strict")],
  // PORT lets a second live server run beside the usual one (the Claude
  // preview assigns it); 4180 otherwise.
  server: { host: "127.0.0.1", port: Number(process.env.PORT) || 4180, strictPort: true },
  define: { "process.env.NODE_ENV": '"development"' },
}));
