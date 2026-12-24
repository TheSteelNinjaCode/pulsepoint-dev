import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { clientScript, compileTemplate, newClient } from "./client-compiler";

/**
 * The dev server's side of a PulsePoint page, used by the live test server
 * (`npm run live`) and the test harness. It does what a production server
 * does, and no more: it finds the files a URL reaches and sends each of them
 * once, as written. The runtime instantiates the components
 * (ts/ComponentTemplates.ts); nothing here stamps an instance id, an owner or
 * a fragment marker.
 *
 * Routing (Next.js App Router model):
 *
 *   src/app/index.html                 -> /
 *   src/app/about/index.html           -> /about
 *   src/app/users/[id]/index.html      -> /users/42         params.id = "42"
 *   src/app/docs/[...slug]/index.html  -> /docs/a/b         params.slug = ["a", "b"]
 *   src/app/[[...slug]]/index.html     -> also answers its base URL
 *   src/app/(group)/...                -> folder without a URL segment
 *   src/app/_private/...               -> never routed
 *   src/app/**\/layout.html            -> wraps every page below it; place `<slot />`
 *   src/app/not-found.html             -> 404 page (wrapped by the root layout)
 *
 * The document shell is `public/index.html`: the route's description (an
 * inert `<script type="application/json" pp-app>`) replaces the shell's `<slot />`.
 *
 * A tag is its file (`componentTable`): `src/components/**\/Card.html` is
 * `<x-card>`, in every file, with no import. Two files of one name take their
 * folders, nearest first (`ui/Card.html` -> `<x-ui-card>`); a tag two files
 * still share names neither, and is reported. A file reaches the components
 * whose tags its markup writes.
 *
 * An import comment renames, and is needed for nothing else:
 *
 *   <!-- import { Card as Tile } from "@/components/ui" -->   -> <x-tile>
 *   <!-- import Tile from "@/components/ui/Card.html" -->      -> <x-tile>
 *
 * `@/` is `src/`; other specifiers are relative to the importing file; the
 * `.html` extension is optional. One tag is one component: a rename to a tag
 * the table gives another file, or one tag renamed to two files in one
 * route, is a render error. The route description's `imports` (tag -> file,
 * per file) is the wire format; the table only fills it.
 *
 * Server interpolation is limited to route params in pages and layouts:
 * `{{ params.id }}` (HTML-escaped) and `{{ params.id | json }}` (for scripts).
 * `{ expression }` is PulsePoint's and is left untouched.
 */

export interface AppRouterOptions {
  /** Project root; `src/` and `public/index.html` are resolved from it. */
  root: string;
}

export interface RouteMatch {
  page: string;
  layouts: string[];
  params: Record<string, string | string[] | undefined>;
}

export interface RenderResult {
  status: number;
  html: string;
}

type Params = RouteMatch["params"];

const PAGE_FILE = "index.html";
const LAYOUT_FILE = "layout.html";
const NOT_FOUND_FILE = "not-found.html";
const LOADING_FILE = "loading.html";
// ---------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------

type SegmentKind = "static" | "group" | "dynamic" | "catchAll" | "optionalCatchAll" | "private";

function segmentKind(name: string): SegmentKind {
  if (name.startsWith("_")) return "private";
  if (/^\(.+\)$/.test(name)) return "group";
  if (/^\[\[\.\.\..+\]\]$/.test(name)) return "optionalCatchAll";
  if (/^\[\.\.\..+\]$/.test(name)) return "catchAll";
  if (/^\[.+\]$/.test(name)) return "dynamic";
  return "static";
}

function paramName(name: string): string {
  return name.replace(/^\[+(?:\.\.\.)?/, "").replace(/\]+$/, "");
}

function subdirs(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

/** Resolve a URL pathname against `appDir`, most specific route first. */
export function matchRoute(appDir: string, pathname: string): RouteMatch | null {
  let segments: string[];
  try {
    segments = pathname.split("/").filter(Boolean).map(decodeURIComponent);
  } catch {
    return null;
  }
  if (!existsSync(appDir)) return null;
  return walk(appDir, segments, {}, []);
}

function walk(dir: string, segments: string[], params: Params, layouts: string[]): RouteMatch | null {
  const layout = path.join(dir, LAYOUT_FILE);
  const scoped = existsSync(layout) ? [...layouts, layout] : layouts;
  const page = path.join(dir, PAGE_FILE);

  if (segments.length === 0 && existsSync(page)) {
    return { page, layouts: scoped, params };
  }

  const children = subdirs(dir);
  const byKind = (kind: SegmentKind) => children.filter((name) => segmentKind(name) === kind);
  const [head, ...rest] = segments;

  // Static beats dynamic beats catch-all, as in Next.js.
  if (head !== undefined) {
    for (const name of byKind("static")) {
      if (name !== head) continue;
      const found = walk(path.join(dir, name), rest, params, scoped);
      if (found) return found;
    }
  }
  for (const name of byKind("group")) {
    const found = walk(path.join(dir, name), segments, params, scoped);
    if (found) return found;
  }
  if (head !== undefined) {
    for (const name of byKind("dynamic")) {
      const found = walk(path.join(dir, name), rest, { ...params, [paramName(name)]: head }, scoped);
      if (found) return found;
    }
    for (const name of byKind("catchAll")) {
      const found = walk(path.join(dir, name), [], { ...params, [paramName(name)]: segments }, scoped);
      if (found) return found;
    }
  }
  for (const name of byKind("optionalCatchAll")) {
    const value = segments.length ? segments : undefined;
    const found = walk(path.join(dir, name), [], { ...params, [paramName(name)]: value }, scoped);
    if (found) return found;
  }
  return null;
}

// ---------------------------------------------------------------------------
// HTML scanning
// ---------------------------------------------------------------------------
// A small tag scanner instead of a DOM parser, on purpose: an HTML parser
// foster-parents `<x-row>` out of `<tbody>`, treats `<slot />` and `<x-card />`
// as unclosed open tags, and decodes entities; string scanning keeps the
// author's bytes.

export interface Attr {
  name: string;
  value: string | null;
}

export interface TagToken {
  kind: "open" | "close";
  name: string;
  start: number;
  end: number;
  attrs: Attr[];
  selfClosing: boolean;
}

interface CommentToken {
  kind: "comment";
  start: number;
  end: number;
  body: string;
}

type Token = TagToken | CommentToken;

const RAW_TEXT = new Set(["script", "style", "textarea", "title"]);
/** Next tag or comment at or after `from`; raw-text element bodies are skipped. */
function nextToken(html: string, from: number): Token | null {
  let pos = from;
  while (pos < html.length) {
    const lt = html.indexOf("<", pos);
    if (lt === -1) return null;

    if (html.startsWith("<!--", lt)) {
      const close = html.indexOf("-->", lt + 4);
      const end = close === -1 ? html.length : close + 3;
      return { kind: "comment", start: lt, end, body: html.slice(lt + 4, close === -1 ? html.length : close) };
    }

    const match = /^<(\/?)([A-Za-z][A-Za-z0-9:_-]*)/.exec(html.slice(lt, lt + 256));
    if (!match) {
      pos = lt + 1;
      continue;
    }

    const isClose = match[1] === "/";
    const name = match[2].toLowerCase();
    const end = findTagEnd(html, lt + match[0].length);
    const inner = html.slice(lt + match[0].length, end - 1);
    const selfClosing = /\/\s*$/.test(inner);
    const token: TagToken = {
      kind: isClose ? "close" : "open",
      name,
      start: lt,
      end,
      attrs: isClose ? [] : parseAttrs(inner.replace(/\/\s*$/, "")),
      selfClosing,
    };
    return token;
  }
  return null;
}

/** Index just past the `>` closing a tag, honoring quoted attribute values. */
function findTagEnd(html: string, from: number): number {
  let quote: string | null = null;
  for (let i = from; i < html.length; i++) {
    const ch = html[i];
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ">") {
      return i + 1;
    }
  }
  return html.length;
}

function parseAttrs(source: string): Attr[] {
  const attrs: Attr[] = [];
  const re = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(source))) {
    const value = m[2] ?? m[3] ?? m[4] ?? null;
    attrs.push({ name: m[1], value });
  }
  return attrs;
}

/** Where scanning resumes after an open tag: past a raw-text element's body. */
function afterOpenTag(html: string, token: TagToken): number {
  if (token.selfClosing || !RAW_TEXT.has(token.name)) return token.end;
  const close = html.toLowerCase().indexOf(`</${token.name}`, token.end);
  return close === -1 ? html.length : close;
}

/** Start/end of the close tag matching `open` (same name, nesting counted). */
function findMatchingClose(html: string, open: TagToken): { start: number; end: number } | null {
  let depth = 1;
  let pos = afterOpenTag(html, open);
  for (let token = nextToken(html, pos); token; token = nextToken(html, pos)) {
    if (token.kind === "comment") {
      pos = token.end;
      continue;
    }
    if (token.name === open.name) {
      if (token.kind === "close") {
        if (--depth === 0) return { start: token.start, end: token.end };
      } else if (!token.selfClosing) {
        depth++;
      }
    }
    pos = token.kind === "open" ? afterOpenTag(html, token) : token.end;
  }
  return null;
}

/**
 * Drop authored comments: the
 * browser compiles component templates through its own comment stripper, and
 * a comment left in the served DOM mispairs siblings in the first morph.
 * Compiler markers and raw-text/`<pre>` bodies are kept.
 */
export function stripAuthoredComments(html: string): string {
  let out = "";
  let pos = 0;
  for (let token = nextToken(html, pos); token; token = nextToken(html, pos)) {
    if (token.kind === "comment") {
      out += html.slice(pos, token.start);
      if (/^\/?pp(?::|$)/.test(token.body)) out += html.slice(token.start, token.end);
      pos = token.end;
      continue;
    }
    let next = token.kind === "open" ? afterOpenTag(html, token) : token.end;
    if (token.kind === "open" && token.name === "pre" && !token.selfClosing) {
      next = findMatchingClose(html, token)?.end ?? html.length;
    }
    out += html.slice(pos, next);
    pos = next;
  }
  return out + html.slice(pos);
}

// ---------------------------------------------------------------------------
// Imports
// ---------------------------------------------------------------------------

const IMPORT_RE = /<!--\s*import\s+([\s\S]*?)\s+from\s+["']([^"']+)["']\s*-->/g;

export interface SourceFile {
  file: string;
  markup: string;
  imports: Map<string, string>;
}

export class RenderError extends Error {}

function camelToKebab(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1-$2")
    .toLowerCase();
}

export function componentTagName(binding: string): string {
  return `x-${camelToKebab(binding)}`;
}

function resolveSpecifier(srcDir: string, fromFile: string, specifier: string): string {
  let base: string;
  if (specifier.startsWith("@/")) base = path.join(srcDir, specifier.slice(2));
  else if (specifier.startsWith("./") || specifier.startsWith("../")) base = path.resolve(path.dirname(fromFile), specifier);
  else throw new RenderError(`${fromFile}: import "${specifier}" must start with "@/", "./" or "../"`);
  return base;
}

function componentFile(candidate: string, fromFile: string, specifier: string): string {
  for (const file of [candidate, `${candidate}.html`]) {
    if (existsSync(file) && statSync(file).isFile()) return file;
  }
  throw new RenderError(`${fromFile}: cannot resolve component import "${specifier}" (looked for ${candidate}[.html])`);
}

// ---------------------------------------------------------------------------
// The tag table
// ---------------------------------------------------------------------------

/** Every component file under `src/components/`, by the tag it is. */
export interface ComponentTable {
  /** Tag -> file (absolute path). */
  tags: Map<string, string>;
  /** File -> tag. */
  files: Map<string, string>;
  /** Tags two files still share after taking their folders: neither file gets one. */
  clashes: Array<{ tag: string; files: string[] }>;
}

function htmlFilesUnder(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const found: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const file = path.join(dir, name);
    if (statSync(file).isDirectory()) found.push(...htmlFilesUnder(file));
    else if (name.endsWith(".html")) found.push(file);
  }
  return found;
}

/**
 * The tag of each component file: `x-` and its file name, kebab-cased.
 * Files of one name take as many of their folders, nearest first, as tell
 * them apart (`Card.html` and `ui/Card.html` are `<x-card>` and
 * `<x-ui-card>`). A tag two files still share (`ui/Card.html` beside
 * `UiCard.html`) is a clash: it names neither, and is reported.
 */
export function componentTable(srcDir: string): ComponentTable {
  const componentsDir = path.join(srcDir, "components");
  const byName = new Map<string, Array<{ file: string; folders: string[] }>>();
  for (const file of htmlFilesUnder(componentsDir)) {
    const parts = path.relative(componentsDir, file).split(path.sep);
    const name = camelToKebab(parts.pop()!.replace(/\.html$/, ""));
    const group = byName.get(name) ?? [];
    group.push({ file, folders: parts.map(camelToKebab) });
    byName.set(name, group);
  }

  const candidates = new Map<string, string[]>();
  for (const [name, group] of byName) {
    const deepest = Math.max(...group.map((entry) => entry.folders.length));
    let tags: string[] = [];
    for (let take = 0; take <= deepest; take++) {
      tags = group.map(({ folders }) => componentTagName([...folders.slice(folders.length - Math.min(take, folders.length)), name].join("-")));
      if (new Set(tags).size === tags.length) break;
    }
    group.forEach(({ file }, i) => candidates.set(tags[i], [...(candidates.get(tags[i]) ?? []), file]));
  }

  const table: ComponentTable = { tags: new Map(), files: new Map(), clashes: [] };
  for (const [tag, files] of candidates) {
    if (files.length > 1) {
      table.clashes.push({ tag, files });
      continue;
    }
    table.tags.set(tag, files[0]);
    table.files.set(files[0], tag);
  }
  return table;
}

/** Each open and close tag of `html`, in order, outside comments and raw-text bodies. */
export function* scanTags(html: string): Generator<TagToken> {
  let pos = 0;
  for (let token = nextToken(html, pos); token; token = nextToken(html, pos)) {
    if (token.kind !== "comment") yield token;
    pos = token.kind === "open" ? afterOpenTag(html, token) : token.end;
  }
}

/** The `<x-…>` tags `markup` writes, outside comments and raw text. */
export function writtenTags(markup: string): string[] {
  const tags = new Set<string>();
  let pos = 0;
  for (let token = nextToken(markup, pos); token; token = nextToken(markup, pos)) {
    if (token.kind === "open" && token.name.startsWith("x-")) tags.add(token.name);
    pos = token.kind === "open" ? afterOpenTag(markup, token) : token.end;
  }
  tags.delete("x-dynamic");
  return [...tags];
}

export function loadSource(srcDir: string, file: string, table?: ComponentTable): SourceFile {
  const raw = readFileSync(file, "utf8").replace(/^﻿/, "");
  const imports = new Map<string, string>();
  const rename = (tag: string, target: string, specifier: string) => {
    const owner = table?.tags.get(tag);
    if (owner !== undefined && owner !== target) {
      const own = table?.files.get(target);
      throw new RenderError(
        `src/${path.relative(srcDir, file).split(path.sep).join("/")}: <!-- import … from "${specifier}" --> makes <${tag}> ${path.basename(target)}, but <${tag}> is ${path.relative(srcDir, owner).split(path.sep).join("/")}. ` +
          (own
            ? `One tag is one component: write <${own}>, or import it under a name no other file has.`
            : `One tag is one component: import it under a name no other file has (it has no tag of its own: another file shares its name and folders).`),
      );
    }
    imports.set(tag, target);
  };

  const markup = raw.replace(IMPORT_RE, (_all, clause: string, specifier: string) => {
    const target = resolveSpecifier(srcDir, file, specifier);
    const named = /^\{([\s\S]*)\}$/.exec(clause.trim());

    if (named) {
      // `import { Card, Badge as Tag } from "@/components/ui"`: one file per
      // component inside the directory, like a Python package import.
      for (const part of named[1].split(",").map((p) => p.trim()).filter(Boolean)) {
        const m = /^([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/.exec(part);
        if (!m) throw new RenderError(`${file}: bad import specifier "${part}"`);
        const resolved = componentFile(path.join(target, m[1]), file, `${specifier}/${m[1]}`);
        rename(componentTagName(m[2] ?? m[1]), resolved, specifier);
      }
    } else {
      const binding = clause.trim();
      if (!/^[A-Za-z_$][\w$]*$/.test(binding)) throw new RenderError(`${file}: bad import binding "${binding}"`);
      rename(componentTagName(binding), componentFile(target, file, specifier), specifier);
    }
    return "";
  });

  const stripped = stripAuthoredComments(markup);
  // A tag is its file: what the markup writes reaches it, with no import.
  if (table) {
    for (const tag of writtenTags(stripped)) {
      const target = table.tags.get(tag);
      if (target !== undefined && !imports.has(tag)) imports.set(tag, target);
    }
  }
  return { file, markup: stripped, imports };
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

export interface RenderContext {
  srcDir: string;
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function escapeText(value: string): string {
  // A brace in a value is text, so it reaches the runtime as a reference
  // (`&#123;`), which shows the brace and is never a binding; the `&` of a
  // value's own `&#123;` is `&amp;`, so that one shows as written.
  return escapeHtml(value)
    .replace(/\{/g, "&#123;")
    .replace(/\}/g, "&#125;");
}

/** `{{ params.x }}` and `{{ params.x | json }}` — the only server interpolation. */
function interpolateParams(html: string, params: Params, file: string): string {
  return html.replace(/\{\{\s*params(?:\.([A-Za-z_$][\w$]*))?\s*(\|\s*json\s*)?\}\}/g, (_m, name?: string, json?: string) => {
    const value = name ? params[name] : params;
    if (name && !(name in params)) throw new RenderError(`${file}: {{ params.${name} }} is not a param of this route`);
    if (json) {
      return JSON.stringify(value ?? null)
        .replace(/</g, "\\u003c")
        .replace(/\{/g, "\\u007b")
        .replace(/\}/g, "\\u007d");
    }
    return escapeText(Array.isArray(value) ? value.join("/") : String(value ?? ""));
  });
}

function rel(root: string, file: string): string {
  return path.relative(root, file).split(path.sep).join("/");
}

// ---------------------------------------------------------------------------
// Describing a route
// ---------------------------------------------------------------------------

/** What `ts/ComponentTemplates.ts` instantiates: every component once, and the route. */
export interface AppDescription {
  params?: Params;
  components: Record<string, { template: string; imports: Record<string, string> }>;
  route: Array<{ component: string }>;
  /** The app's `loading.html` files, each with the URLs it covers. */
  loading?: Array<{ path: string; markup: string }>;
}

/**
 * Why a `loading.html` cannot be shown as written, or `null`. It stands in
 * for a page not yet here, so it is HTML and nothing to run: no script and
 * no binding (a literal brace is `&#123;`).
 */
export function loadingProblem(markup: string): string | null {
  const outsideStyles = markup.replace(/<style\b[\s\S]*?<\/style\s*>/gi, "");
  if (/<script\b/i.test(outsideStyles)) return "has a <script>";
  if (/[{}]/.test(outsideStyles)) return "has a binding";
  if (/<x-/i.test(outsideStyles)) return "has a component";
  return null;
}

/**
 * Every `loading.html` under `appDir`, with the path of the folder it is in
 * (`/users/[id]`; a `(group)` adds nothing, a `_private` folder is no route).
 * The runtime shows the one of the deepest folder that covers the URL it
 * navigates to, while that page is on its way.
 */
export function loadingFiles(appDir: string, root: string): Array<{ path: string; markup: string }> {
  const found: Array<{ path: string; markup: string }> = [];
  const visit = (dir: string, segments: string[]) => {
    const file = path.join(dir, LOADING_FILE);
    if (existsSync(file)) {
      const markup = stripAuthoredComments(readFileSync(file, "utf8")).trim();
      const problem = loadingProblem(markup);
      if (problem) {
        throw new RenderError(`${rel(root, file)} ${problem}: a loading file is shown as written, HTML and nothing to run.`);
      }
      found.push({ path: "/" + segments.join("/"), markup });
    }
    for (const name of subdirs(dir)) {
      const kind = segmentKind(name);
      if (kind === "private") continue;
      visit(path.join(dir, name), kind === "group" ? segments : [...segments, name]);
    }
  };
  if (existsSync(appDir)) visit(appDir, []);
  return found;
}

/**
 * Describe a matched route instead of rendering it: each file it reaches is
 * registered once, as written, and the runtime instantiates the components.
 * Nothing is stamped here — no instance id, owner or fragment marker.
 */
export function describeRoute(
  match: RouteMatch,
  ctx: RenderContext & { root: string },
  compiled = false,
): AppDescription {
  const components: AppDescription["components"] = {};
  const table = componentTable(ctx.srcDir);
  // One tag is one component in a route, renames included.
  const fileOfTag = new Map<string, string>();
  // Served compiled, a script is the empty element naming its registry entry
  // (settings/client-compiler.ts); a route file's params ride in its `pp-data`.
  const scratch = newClient();
  const served = (markup: string, file: string, isRouteFile: boolean) => {
    const param = (name: string | undefined) => {
      if (!isRouteFile) throw new RenderError(`${file}: {{ params }} is for pages and layouts`);
      if (name && !(name in match.params)) throw new RenderError(`${file}: {{ params.${name} }} is not a param of this route`);
      return (name ? match.params[name] : match.params) ?? null;
    };
    return compiled ? compileTemplate(markup, scratch, param) : markup;
  };

  const register = (file: string, isRouteFile: boolean): string => {
    const key = rel(ctx.root, file);
    if (components[key]) return key;
    const source = loadSource(ctx.srcDir, file, table);
    for (const [tag, target] of source.imports) {
      const known = fileOfTag.get(tag);
      if (known !== undefined && known !== target) {
        throw new RenderError(
          `<${tag}> names two components in this route: ${rel(ctx.root, known)} and ${rel(ctx.root, target)}. One tag is one component: import one of them under another name.`,
        );
      }
      fileOfTag.set(tag, target);
    }
    const markup = served(source.markup, file, isRouteFile);
    const entry = {
      template: isRouteFile ? interpolateParams(markup, match.params, file) : markup,
      imports: {} as Record<string, string>,
    };
    components[key] = entry;
    for (const [tag, target] of source.imports) entry.imports[tag] = register(target, false);
    return key;
  };

  const route = [
    ...match.layouts.map((file) => ({ component: register(file, true) })),
    { component: register(match.page, true) },
  ];
  const loading = loadingFiles(path.join(ctx.srcDir, "app"), ctx.root);
  const app: AppDescription = { components, route };
  if (loading.length) app.loading = loading;
  if (Object.keys(match.params).length) app.params = match.params;
  return app;
}

/** The inert element a document carries its app description in. */
function appScript(app: AppDescription): string {
  const json = JSON.stringify(app).replace(/</g, "\\u003c");
  return `<script type="application/json" pp-app>${json}</script>`;
}

// ---------------------------------------------------------------------------
// Documents
// ---------------------------------------------------------------------------

/** Where the shell places the route. */
const SLOT_RE = /<slot\b[^>]*?(?:\/>|>\s*<\/slot>)/i;

export class AppRouter {
  readonly root: string;
  readonly srcDir: string;
  readonly appDir: string;
  readonly shellFile: string;

  constructor(options: AppRouterOptions) {
    this.root = options.root;
    this.srcDir = path.join(options.root, "src");
    this.appDir = path.join(this.srcDir, "app");
    this.shellFile = path.join(options.root, "public", "index.html");
  }

  match(pathname: string): RouteMatch | null {
    return matchRoute(this.appDir, pathname);
  }

  /**
   * Full document for `pathname`: 200, 404 (not-found page) or 500 (render
   * error). `compiled` serves it as a production server must: scripts name
   * their registry entries and handlers their inert names, to go with
   * `clientScript()`.
   */
  render(pathname: string, options: { compiled?: boolean } = {}): RenderResult {
    const ctx = { root: this.root, srcDir: this.srcDir };
    try {
      const match = this.match(pathname);
      const found = match ?? this.notFoundRoute();
      if (found) {
        const app = describeRoute(found, ctx, options.compiled);
        return { status: match ? 200 : 404, html: this.document(appScript(app)) };
      }
      return {
        status: 404,
        html: this.document(`<main><h1>404</h1><p>No route for ${escapeText(pathname)}</p></main>`),
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { status: 500, html: this.errorDocument(pathname, message) };
    }
  }

  /**
   * The app's client registry: the code written in every `.html` file under
   * `src/`, compiled ahead of time. One file for the whole app, as a server's
   * is, so a navigation needs nothing more. With `render`'s `compiled`
   * option the pages name its scripts, and the page compiles nothing.
   */
  clientScript(): string {
    const client = newClient();
    const table = componentTable(this.srcDir);
    const visit = (dir: string) => {
      for (const name of readdirSync(dir).sort()) {
        const file = path.join(dir, name);
        if (statSync(file).isDirectory()) visit(file);
        else if (name.endsWith(".html")) compileTemplate(loadSource(this.srcDir, file, table).markup, client);
      }
    };
    visit(this.srcDir);
    compileTemplate(this.shell(), client);
    return clientScript(client);
  }

  private notFoundRoute(): RouteMatch | null {
    const page = path.join(this.appDir, NOT_FOUND_FILE);
    const rootLayout = path.join(this.appDir, LAYOUT_FILE);
    return existsSync(page)
      ? { page, layouts: existsSync(rootLayout) ? [rootLayout] : [], params: {} }
      : null;
  }

  private shell(): string {
    // Comments go from the shell too.
    const shell = stripAuthoredComments(readFileSync(this.shellFile, "utf8"));
    if (!SLOT_RE.test(shell)) throw new RenderError(`${this.shellFile}: the main-layout template needs a <slot />`);
    return shell;
  }

  private document(content: string): string {
    return this.shell().replace(SLOT_RE, () => content);
  }

  private errorDocument(pathname: string, message: string): string {
    const body =
      `<main style="font:14px/1.5 ui-monospace,monospace;padding:24px">` +
      `<h1 style="color:#b3261e">Render error: ${escapeHtml(pathname)}</h1>` +
      `<pre style="white-space:pre-wrap">${escapeHtml(message)}</pre></main>`;
    try {
      // Keep the shell's <head> (live-tests.js, runtime) but not the main-layout template.
      return this.shell().replace(/<body\b[^>]*>[\s\S]*<\/body>/i, `<body>${body}</body>`);
    } catch {
      return `<!DOCTYPE html><html><body>${body}</body></html>`;
    }
  }
}
