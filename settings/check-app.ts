import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { HOOK_ADVICE } from "../ts/constants";
import { componentTable, loadingProblem, loadSource, RenderError, scanTags, stripAuthoredComments, type SourceFile } from "./app-router";

/**
 * `npm run check:app`: reads an app's `src/` without running it and reports
 * what the runtime or the server would refuse, one line per finding as
 * `file:line message`, each saying what to write instead. Exit code 1 on any.
 *
 * - a tag no file is, and that the file imports under no name
 * - a tag two files share (`componentTable`), and one tag renamed to two files
 * - a rename to another file's tag
 * - handler text on a component's tag (`onpick="…"`): the one way up is a
 *   callback prop, `on-pick="{(value) => …}"`, called as `pp.props.onPick(value)`
 * - a bound `selected="{x}"` on an `<option>`: HTML's default selection, which
 *   stops following state once the user picks; the `<select>`'s `value="{x}"`
 *   controls it
 * - a `<script>` among a tag's children, or in a loop row
 * - a layout with no `<slot />`, a `loading.html` with something to run
 * - `pp` called by a React hook's name, and a React form default
 *   (`defaultvalue`, `defaultchecked`), each with what HTML or `pp` offers
 * - markup the tree builder refuses (`ts/MarkupTree.ts`)
 */

export interface Finding {
  /** Relative to the app's root, with forward slashes. */
  file: string;
  line: number;
  message: string;
}

/** A React form default, and HTML's own. */
const ATTRIBUTE_ADVICE: Readonly<Record<string, string>> = {
  defaultvalue: 'value="…" (HTML\'s own default) or value="{x}"',
  defaultchecked: 'checked (HTML\'s own default) or checked="{x}"',
};

const VOID = new Set("area base br col embed hr img input link meta param source track wbr".split(" "));

/** What the tree builder says of a file's markup: the reason it refuses it, or null. */
export type MarkupCheck = (markup: string) => string | null;

function htmlFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const found: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const file = path.join(dir, name);
    if (statSync(file).isDirectory()) found.push(...htmlFiles(file));
    else if (name.endsWith(".html")) found.push(file);
  }
  return found;
}

const lineOf = (source: string, index: number): number => source.slice(0, Math.max(0, index)).split("\n").length;

/** The line of the first `<name` in `source`, or 1. */
function lineOfTag(source: string, name: string): number {
  const at = source.toLowerCase().indexOf(`<${name.toLowerCase()}`);
  return at === -1 ? 1 : lineOf(source, at);
}

/** Checks the app under `root` (its `src/`); `checkMarkup` is the tree builder's verdict. */
export function checkApp(root: string, checkMarkup?: MarkupCheck): Finding[] {
  const srcDir = path.join(root, "src");
  const findings: Finding[] = [];
  const rel = (file: string) => path.relative(root, file).split(path.sep).join("/");
  const say = (file: string, line: number, message: string) => findings.push({ file: rel(file), line, message });

  const table = componentTable(srcDir);
  for (const { tag, files } of table.clashes) {
    for (const file of files) {
      const others = files.filter((other) => other !== file).map(rel).join(", ");
      say(file, 1, `<${tag}> is the tag of this file and of ${others}, so it names neither: rename one of the files.`);
    }
  }

  /** Each renamed tag, and the files it names, with where each rename is written. */
  const renames = new Map<string, Map<string, Array<{ file: string; line: number }>>>();

  for (const file of htmlFiles(srcDir)) {
    const raw = readFileSync(file, "utf8").replace(/^﻿/, "");
    let source: SourceFile | null = null;
    try {
      source = loadSource(srcDir, file, table);
    } catch (error) {
      if (!(error instanceof RenderError)) throw error;
      const message = error.message.replace(/^[^:]*\.html: /, "");
      const specifier = /from "([^"]+)"/.exec(message)?.[1];
      say(file, specifier ? lineOf(raw, raw.indexOf(specifier)) : 1, message);
    }

    // Renames, across files: one tag is one component.
    const importRe = /<!--\s*import\s+([\s\S]*?)\s+from\s+["']([^"']+)["']\s*-->/g;
    for (let m = importRe.exec(raw); m; m = importRe.exec(raw)) {
      if (!source) break;
      for (const [tag, target] of source.imports) {
        if (table.tags.get(tag) === target) continue;
        const bindings = m[1].replace(/[{}]/g, " ");
        const names = bindings.split(",").map((part) => part.trim().split(/\s+as\s+/).pop()!.trim());
        if (!names.some((name) => `x-${name.replace(/([a-z0-9])([A-Z])/g, "$1-$2").replace(/([A-Z])([A-Z][a-z])/g, "$1-$2").toLowerCase()}` === tag)) continue;
        const byTarget = renames.get(tag) ?? new Map();
        const sites = byTarget.get(target) ?? [];
        sites.push({ file, line: lineOf(raw, m.index) });
        byTarget.set(target, sites);
        renames.set(tag, byTarget);
      }
    }

    // Tags, scripts and attributes, in the order written.
    const stack: string[] = [];
    let rootSeen = false;
    for (const token of scanTags(raw)) {
      if (token.kind === "close") {
        const at = stack.lastIndexOf(token.name);
        if (at !== -1) stack.length = at;
        continue;
      }
      const line = lineOf(raw, token.start);
      if (token.name.startsWith("x-") && token.name !== "x-dynamic" && source && !source.imports.has(token.name)) {
        say(file, line, `<${token.name}> names no component: no file under src/components/ is <${token.name}>, and this file imports none under that name.`);
      }
      if (token.name === "script") {
        // The file's root holds its script, also when the root is a tag.
        const holders = stack.slice(rootSeen ? 1 : 0);
        if (holders.includes("template")) {
          say(file, line, "A <script> stands in a loop row: put it in the file's root, outside the <template pp-for>.");
        } else if (holders.some((name) => name.startsWith("x-") || name === "slot")) {
          say(file, line, "A <script> stands among a tag's children: children read the script of the file they are written in, so put it in the file's root.");
        }
      }
      if (token.name.startsWith("x-") && token.name !== "x-dynamic") {
        for (const attr of token.attrs) {
          const event = /^on([a-z]+)$/.exec(attr.name.toLowerCase())?.[1];
          if (!event) continue;
          const camel = `on${event[0].toUpperCase()}${event.slice(1)}`;
          say(
            file,
            line,
            `${attr.name}="…" on <${token.name}> is handler text, which the component reads as pp.props.${attr.name.toLowerCase()}: tell a parent through a callback prop, on-${event}="{(value) => …}", which the component calls as pp.props.${camel}(value).`,
          );
        }
      }
      if (token.name === "option") {
        const selected = token.attrs.find((attr) => attr.name.toLowerCase() === "selected");
        if (selected && /\{/.test(selected.value ?? "")) {
          say(
            file,
            line,
            `selected="{…}" on an <option> is HTML's default selection, which stops following state once the user picks: control the <select> with value="{x}" (an array of values for <select multiple>).`,
          );
        }
      }
      for (const attr of token.attrs) {
        const instead = ATTRIBUTE_ADVICE[attr.name.toLowerCase()];
        if (instead) say(file, line, `${attr.name.toLowerCase()}: write ${instead}.`);
      }
      if (stack.length === 0) rootSeen = true;
      if (!token.selfClosing && !VOID.has(token.name)) stack.push(token.name);
    }

    // `pp` called by a React hook's name, wherever code is written.
    const adviceRe = new RegExp(`\\bpp\\.(${Object.keys(HOOK_ADVICE).join("|")})\\b`, "g");
    for (let m = adviceRe.exec(raw); m; m = adviceRe.exec(raw)) {
      say(file, lineOf(raw, m.index), `pp.${m[1]}: use ${HOOK_ADVICE[m[1]]}.`);
    }

    if (/(^|[\\/])layout\.html$/.test(file) && file.startsWith(path.join(srcDir, "app")) && ![...scanTags(raw)].some((token) => token.kind === "open" && token.name === "slot")) {
      say(file, 1, "A layout places its page at <slot />, and this one has none: write <slot /> where the page goes.");
    }
    if (/(^|[\\/])loading\.html$/.test(file) && file.startsWith(path.join(srcDir, "app"))) {
      const problem = loadingProblem(stripAuthoredComments(raw));
      if (problem) say(file, 1, `This loading file ${problem}: a loading file is shown as written while the page loads, so write HTML and nothing to run.`);
    }

    if (source && checkMarkup) {
      const refused = checkMarkup(source.markup);
      if (refused !== null) {
        const tag = /<([A-Za-z][\w:-]*)>/.exec(refused)?.[1];
        say(file, tag ? lineOfTag(raw, tag) : 1, `The tree builder refuses this markup: ${refused}. Write it as the HTML parser reads it.`);
      }
    }
  }

  for (const [tag, byTarget] of renames) {
    if (byTarget.size < 2) continue;
    const targets = [...byTarget.keys()].map(rel);
    for (const [target, sites] of byTarget) {
      for (const site of sites) {
        say(site.file, site.line, `<${tag}> is renamed to ${targets.length} components in this app (${targets.join(", ")}); this file makes it ${rel(target)}. One tag is one component: import them under different names.`);
      }
    }
  }

  return findings.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
}

/** The tree builder's verdict, in a document the checker makes for it. */
async function builderCheck(): Promise<MarkupCheck> {
  if (typeof document === "undefined") {
    // jsdom is a dev dependency with no types of its own; the checker needs only its window.
    const jsdom = "jsdom";
    const { JSDOM } = (await import(jsdom)) as {
      JSDOM: new (html: string, options: { url: string }) => { window: Window & typeof globalThis };
    };
    const { window } = new JSDOM("<!DOCTYPE html><html><body></body></html>", { url: "http://localhost/" });
    for (const name of Object.getOwnPropertyNames(window)) {
      if (name in globalThis) continue;
      try {
        (globalThis as Record<string, unknown>)[name] = (window as unknown as Record<string, unknown>)[name];
      } catch {
        // A getter the checker does not need (storage, say).
      }
    }
    (globalThis as Record<string, unknown>).document = window.document;
  }
  const { buildTree, MarkupError } = await import("../ts/MarkupTree");
  return (markup) => {
    try {
      buildTree(markup);
      return null;
    } catch (error) {
      if (error instanceof MarkupError) return error.message;
      throw error;
    }
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = process.cwd();
  const findings = checkApp(root, await builderCheck());
  for (const { file, line, message } of findings) console.log(`${file}:${line} ${message}`);
  if (findings.length > 0) {
    console.log(`check:app: ${findings.length} finding${findings.length === 1 ? "" : "s"}`);
    process.exit(1);
  }
  console.log(`check:app: no findings in ${htmlFiles(path.join(root, "src")).length} files`);
}
