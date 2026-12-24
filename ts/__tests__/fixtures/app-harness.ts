import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { vi } from "vitest";

import { AppRouter } from "../../../settings/app-router.js";
import { installSourceCompiler, registerClient, resetClientCode, type ClientRegistry } from "../../ClientCode.js";
import { evalSourceCompiler } from "../../dev/eval-source-compiler.js";
import { observeStringRenders } from "../../Component.js";
import { ComponentInit, PPUtilities } from "../../pp-utilities.js";
import { resetPulsePointInstance } from "../../test-reset.js";
import { compareTrees, firstDifference } from "./tree-compare.js";
import { destroyMounted, forgetNames } from "../../ComponentTree.js";

/**
 * Mounts `.html` pages and components the way the live server serves them:
 * the files are written to a throwaway `src/`, described by the dev router
 * (settings/app-router.ts) as component definitions, and instantiated and
 * booted by the runtime. Tests then read like the React component they mirror.
 */

const PROJECT_ROOT = path.resolve(import.meta.dirname, "../../..");

const SHELL = `<!DOCTYPE html><html><head><title>t</title></head><body>
<slot />
</body></html>`;

export type AppFiles = Record<string, string>;

export interface AppHarness {
  /** Warnings and errors the runtime logged since the test started. */
  readonly console: string[];
  /**
   * The components that rendered through the string pipeline since the page
   * mounted, by tag, once each and in the order they first did: what is
   * left to move to node rendering.
   */
  readonly stringRendered: string[];
  mount(files: AppFiles, pathname?: string): void;
  /** Mounts a route of this project's own `src/app`, as the live page serves it. */
  mountRoute(pathname: string): void;
  /**
   * Follows a link to `url` as the runtime does, the dev router serving
   * every page it fetches; `files` are written over the app's first, as a
   * server whose files changed serves them. With `until`, the response
   * waits for it: what is on screen meanwhile can be read.
   */
  navigate(url: string, files?: AppFiles, until?: Promise<unknown>): Promise<void>;
  /** Back, as the browser's button: the navigation it starts, finished. */
  back(): Promise<void>;
  teardown(): void;
}

/**
 * `compiled: true` serves the page as `npm run live:strict` does: the files'
 * code compiled ahead of time into the registry (settings/client-compiler.ts)
 * and no compiler in the page, so code the registry lacks is inert.
 */
export function createAppHarness(options: { compiled?: boolean } = {}): AppHarness {
  // `PP_COMPILED=1` runs every suite that way (npm run test:compiled).
  options = { ...options, compiled: options.compiled ?? process.env.PP_COMPILED === "1" };
  let root: string | null = null;
  /** Whether `root` is a throwaway folder this harness made, deleted at teardown. */
  let ownRoot = false;
  const logged: string[] = [];
  const stringRendered: string[] = [];
  const counted = new WeakSet<Element>();
  /**
   * Files whose tree `ts/MarkupTree.ts` builds otherwise than the parser
   * parses them. One it refuses is no difference: the runtime reports it.
   */
  const treeDifferences: string[] = [];
  /** What the comments in this app's files say, trimmed: the only words a comment on the page may say. */
  const authoredComments = new Set<string>();
  /** The path the app was mounted at, and whether navigations are served. */
  let mountedAt = "/";
  let serving = false;
  let answerAfter: Promise<unknown> = Promise.resolve();

  const write = (rel: string, content: string) => {
    const file = path.join(root!, rel);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, content);
    noteComments(content, authoredComments);
    if (rel.startsWith("src/") && rel.endsWith(".html")) {
      const result = compareTrees(content);
      if (result.kind === "different") treeDifferences.push(`${rel}: ${firstDifference(result.built, result.parsed)}`);
    }
  };

  /** Navigations fetch their pages from the dev router, from now on until teardown. */
  const serve = () => {
    if (serving) return;
    serving = true;
    history.replaceState(null, "", mountedAt);
    vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const url = new URL(String(input), window.location.origin);
      await answerAfter;
      const { status, html } = new AppRouter({ root: root! }).render(url.pathname, { compiled: options.compiled });
      return new Response(html, { status, headers: { "Content-Type": "text/html; charset=utf-8" } });
    });
    (PPUtilities.getInstance() as any).enableSPANavigation();
  };

  return {
    console: logged,
    stringRendered,
    mount(files, pathname = "/") {
      root = mkdtempSync(path.join(tmpdir(), "pp-app-"));
      ownRoot = true;
      mkdirSync(path.join(root, "public"), { recursive: true });
      writeFileSync(path.join(root, "public/index.html"), SHELL);
      for (const [rel, content] of Object.entries(files)) write(rel, content);
      mountedAt = pathname;
      boot(pathname);
    },
    mountRoute(pathname) {
      root = PROJECT_ROOT;
      ownRoot = false;
      for (const file of htmlFiles(path.join(PROJECT_ROOT, "src"))) noteComments(readFileSync(file, "utf8"), authoredComments);
      noteComments(readFileSync(path.join(PROJECT_ROOT, "public/index.html"), "utf8"), authoredComments);
      boot(pathname);
    },
    async navigate(url, files = {}, until = Promise.resolve()) {
      for (const [rel, content] of Object.entries(files)) write(rel, content);
      if (options.compiled && Object.keys(files).length > 0) registerCompiled(new AppRouter({ root: root! }));
      serve();
      answerAfter = until;
      try {
        await (PPUtilities.getInstance() as any).navigateTo(url);
      } finally {
        answerAfter = Promise.resolve();
      }
      await settle();
    },
    async back() {
      const done = new Promise<void>((resolve) => {
        const finish = () => {
          document.removeEventListener("pp:navigation:complete", finish);
          document.removeEventListener("pp:navigation:error", finish);
          resolve();
        };
        document.addEventListener("pp:navigation:complete", finish);
        document.addEventListener("pp:navigation:error", finish);
      });
      // Its page is answered at once, also while a `navigate` still waits for its own.
      answerAfter = Promise.resolve();
      history.back();
      await done;
      await settle();
    },
    teardown() {
      // Checked for every test that mounted an app, before anything is torn down.
      const written = root ? [...runtimeAttributes(document.body), ...runtimeComments(document.body, authoredComments)] : [];
      authoredComments.clear();
      observeStringRenders(null);
      stringRendered.length = 0;
      destroyMounted();
      forgetNames();
      resetPulsePointInstance();
      (globalThis as any).pp = null;
      document.body.innerHTML = "";
      logged.length = 0;
      if (root && ownRoot) rmSync(root, { recursive: true, force: true });
      root = null;
      ownRoot = false;
      mountedAt = "/";
      if (serving) {
        serving = false;
        vi.unstubAllGlobals();
      }
      if (options.compiled) {
        resetClientCode();
        installSourceCompiler(evalSourceCompiler);
      }
      if (written.length > 0) {
        throw new Error(`The page was left with attributes or comments its author did not write:\n${written.join("\n")}`);
      }
      if (treeDifferences.length > 0) {
        const found = treeDifferences.splice(0);
        throw new Error(`The tree builder and the parser part on a file of this app:\n${found.join("\n")}`);
      }
    },
  };

  function boot(pathname: string): void {
    for (const level of ["warn", "error"] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        logged.push(`${level}: ${args.map((a) => (a instanceof Error ? a.message : String(a))).join(" ")}`);
      });
    }

    const router = new AppRouter({ root: root! });
    const { status, html } = router.render(pathname, { compiled: options.compiled });
    if (options.compiled) {
      resetClientCode();
      registerCompiled(router);
      installSourceCompiler(null);
    }
    const body = /<body[^>]*>([\s\S]*)<\/body>/i.exec(html)?.[1] ?? html;
    if (status !== 200) throw new Error(`render ${status}: ${body.replace(/<[^>]+>/g, " ").trim()}`);

    forgetNames();
    document.body.innerHTML = body;
    observeStringRenders((element) => {
      if (counted.has(element)) return;
      counted.add(element);
      stringRendered.push(element.localName);
    });
    ComponentInit.bootstrap();
  }
}

/**
 * The registry the router compiles for every file of the app, registered as
 * the browser loading the served classic script would: what it adds to the
 * registry already there.
 */
function registerCompiled(router: AppRouter): void {
  new Function(router.clientScript())();
  const holder = globalThis as { __pp_client?: ClientRegistry };
  registerClient(holder.__pp_client ?? {});
  delete holder.__pp_client;
}

/**
 * What the runtime wrote on the elements under `root` for itself, template
 * contents included. A page is the HTML its author wrote, made reactive: a
 * `key`, a `pp-…` name or an inline `display: contents` is the renderer's
 * business and is kept off the elements.
 */
export function runtimeAttributes(root: ParentNode): string[] {
  const found: string[] = [];
  for (const element of root.querySelectorAll("*")) {
    // An element the runtime made for itself, such as a context provider's.
    if (element.localName.startsWith("pp-")) found.push(`<${element.localName}> ${element.outerHTML.slice(0, 120)}`);
    for (const name of element.getAttributeNames()) {
      if (
        name === "key" ||
        name.startsWith("pp-") ||
        name.startsWith("data-pp-context-") ||
        (name === "style" && element.localName.startsWith("x-") && element.getAttribute(name)!.includes("contents"))
      ) {
        found.push(`${name} on ${element.outerHTML.slice(0, 120)}`);
      }
    }
    if (element instanceof HTMLTemplateElement) found.push(...runtimeAttributes(element.content));
  }
  return found;
}

/** Notes what each comment of an `.html` file says, trimmed, into `into`. */
function noteComments(source: string, into: Set<string>): void {
  for (const match of source.matchAll(/<!--([\s\S]*?)-->/g)) into.add(match[1].trim());
}

/** The `.html` files under `dir`, at any depth. */
function htmlFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".html"))
    .map((entry) => path.join(entry.parentPath, entry.name));
}

/**
 * The comments under `root` that say something no file of the app says,
 * template contents included. A place the runtime holds (where children go,
 * where a portalled element was written) is a comment that says nothing.
 */
export function runtimeComments(root: Node, authored: ReadonlySet<string>): string[] {
  const found: string[] = [];
  for (let node = root.firstChild; node !== null; node = node.nextSibling) {
    if (node.nodeType === 8) {
      const said = (node as Comment).data.trim();
      if (said !== "" && !authored.has(said)) found.push(`<!--${(node as Comment).data}--> in ${node.parentElement?.outerHTML.slice(0, 120) ?? "a fragment"}`);
    } else if (node.nodeType === 1) {
      found.push(...runtimeComments(node instanceof HTMLTemplateElement ? node.content : node, authored));
    }
  }
  return found;
}

/** Enough turns for a click's state update, its render, and passive effects. */
export async function settle(): Promise<void> {
  for (let i = 0; i < 6; i++) await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

export const $ = <T extends HTMLElement = HTMLElement>(selector: string) =>
  document.querySelector(selector) as T;

export const $$ = <T extends HTMLElement = HTMLElement>(selector: string) =>
  Array.from(document.querySelectorAll(selector)) as T[];

const squash = (value: string | null | undefined) => (value ?? "").replace(/\s+/g, " ").trim();

/** Collapsed text of the first match. */
export const text = (selector: string) => squash($(selector)?.textContent);

/** Collapsed text of every match. */
export const texts = (selector: string) => $$(selector).map((el) => squash(el.textContent));

export async function click(selector: string, index = 0): Promise<void> {
  const el = $$(selector)[index];
  if (!el) throw new Error(`${selector}[${index}] not found`);
  el.click();
  await settle();
}

export async function type(selector: string, value: string, index = 0): Promise<void> {
  const el = $$<HTMLInputElement>(selector)[index];
  if (!el) throw new Error(`${selector}[${index}] not found`);
  el.value = value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  await settle();
}
