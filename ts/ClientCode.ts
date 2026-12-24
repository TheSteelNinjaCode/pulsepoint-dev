/**
 * Where the runtime gets the code it runs.
 *
 * Code an author wrote — a component script, a `{binding}`, an inline
 * handler — is looked up in the client registry, which the server compiles
 * ahead of time and the page loads as a same-origin module
 * (`pp.registerClient`). The runtime never turns page text into code itself,
 * so markup injected into a page stays text: `{alert(1)}` is not in the
 * registry.
 *
 * The template compiler's own glue is not authored code and never goes
 * through the registry: it is a closed call language — `__pp_name(arg, …)`
 * calls whose arguments are literals, identifiers, nested calls, or
 * parenthesized authored code — evaluated here directly. A callee must be a
 * `__pp_` name found in the scope, so this language can call the runtime's
 * render helpers and nothing else.
 *
 * A binding that is JSON is that value (`jsonValue`), like a number or a
 * string: how a server writes a typed prop on a tag it repeats.
 *
 * A `SourceCompiler` may be installed for code the registry does not have.
 * The test suite and the live development server install one; a production
 * page has none, and unregistered code is inert.
 */

import { joinText, tagProps } from "./TagProps.js";
import {
  threw,
  whereIs,
  failureDetail,
  noteFailedSource,
  noteFailedWriter,
  type FailureDetail,
} from "./FailureDetail.js";

export type Scope = Record<string, any>;
export type ExpressionFunction = (scope: Scope) => any;
export type HandlerFunction = (this: unknown, scope: Scope, event: unknown) => any;
export type ScriptFunction = (pp: any, server: readonly any[]) => Scope;

type ComponentDefinition = import("./ComponentTemplates.js").ComponentDefinition;

export type ClientRegistry = {
  /** Versioned immutable definitions. A page imports only its reachable subset. */
  registry?: string;
  components?: Record<string, ComponentDefinition>;
  expressions?: Record<string, ExpressionFunction>;
  handlers?: Record<string, HandlerFunction>;
  scripts?: Record<string, ScriptFunction>;
  /**
   * Keys of the scripts that read nothing of `pp` but `pp.props`: such a
   * component needs no hooks. A server proves it from the source with
   * `observesOnlyProps`; a key left out is merely given the full runtime.
   */
  propsOnly?: readonly string[];
};

/** Compiles source the registry lacks. Never part of a production page. */
export interface SourceCompiler {
  /** `null` when `source` is not one expression. */
  expression(source: string): ExpressionFunction | null;
  /** `null` when `source` is neither an expression nor statements. */
  handler(source: string): HandlerFunction | null;
  /** Returns the script's top-level `bindings` beside `pp`; throws on a syntax error. */
  script(source: string, bindings: readonly string[], sourceName: string): ScriptFunction;
}

const expressions = new Map<string, ExpressionFunction>();
const handlers = new Map<string, HandlerFunction>();
const scripts = new Map<string, ScriptFunction>();
const propsOnlyScripts = new Set<string>();
let sourceCompiler: SourceCompiler | null = null;

/**
 * Where a failing top-level binding is reported: the component rendering it
 * offers the error to its `pp.errorBoundary` chain, and answers whether one
 * caught it. Swapped in and out around each component's render, so a nested
 * render reports to its own component.
 */
type BindingErrorSink = ((error: unknown) => boolean) & {
  /** The boundary id of the component whose render this sink reports. */
  component?: string;
};
let bindingErrorSink: BindingErrorSink | null = null;

export function swapBindingErrorSink(
  sink: BindingErrorSink | null,
): BindingErrorSink | null {
  const previous = bindingErrorSink;
  bindingErrorSink = sink;
  return previous;
}

/** How many state changes have been rendered, for `stateChangeCount`. */
let stateChanges = 0;

/** A state change is about to render. */
export function noteStateChange(): void {
  stateChanges++;
}

/**
 * The state changes rendered so far. A render that only compares children
 * reports a failing binding once per change: when a render for real in
 * the same change already reported it, it says nothing more.
 */
export function stateChangeCount(): number {
  return stateChanges;
}

/** The bindings already reported failing in the loop render in progress. */
let reportedBindings: Set<string> | null = null;

/**
 * Renders a loop's rows, reporting a binding that fails once however many
 * rows it fails in. Each row still renders, the failing value as nothing.
 */
export function reportOncePerBinding<T>(render: () => T): T {
  if (reportedBindings !== null) return render();
  reportedBindings = new Set();
  try {
    return render();
  } finally {
    reportedBindings = null;
  }
}

/** The reports of failing bindings held back by `holdBindingReports`. */
let heldReports: (() => void)[] | null = null;

/**
 * Runs a render whose result may be thrown away, and holds back what its
 * failing bindings would report. A render that only asks "would this come
 * out the same?" is followed by the real one when the answer is no, and
 * that one reports; when the answer is yes nothing else renders, and
 * `report()` says what was held, so a failure is reported once per change
 * either way.
 */
export function holdBindingReports<T>(render: () => T): {
  value: T;
  report: () => void;
  /** How many failures it holds. */
  held: () => number;
} {
  const previous = heldReports;
  const held: (() => void)[] = [];
  heldReports = held;
  try {
    const value = render();
    return {
      value,
      report: () => {
        for (const report of held.splice(0)) report();
      },
      held: () => held.length,
    };
  } finally {
    heldReports = previous;
  }
}

/**
 * The component that wrote the markup being rendered, when it is not the
 * one rendering it: children passed to a component are rendered by that
 * component, in their writer's scope. A report names the writer.
 */
let bindingWriter: string | null = null;

export function swapBindingWriter(writer: string | null): string | null {
  const previous = bindingWriter;
  bindingWriter = writer;
  return previous;
}

/** The top-level binding whose value is being rendered. */
let renderedBindingSource: string | undefined;

/**
 * Where the render in progress is: the component that wrote the markup
 * being rendered and, for a report about a value, the binding it came from.
 */
export function renderLocation(
  error?: unknown,
  expression: string | undefined = renderedBindingSource,
): FailureDetail {
  if (bindingWriter !== null) noteFailedWriter(error, bindingWriter);
  return failureDetail(
    bindingWriter ?? bindingErrorSink?.component,
    error,
    expression,
  );
}

// Store only the fixed runs of server-described templates. Lengths
// count UTF-16 code units, matching string.slice even for astral text.
const plans = new Map<string, string[]>();
export function planHeaders(): Record<string, string> {
  return plans.size ? { "X-PP-Plans": Array.from(plans.keys()).slice(-4).join(",") } : {};
}

function resolvePlan(def: ComponentDefinition): boolean {
  if (def.plan === undefined) return true;
  if (!Array.isArray(def.plan)) return false;
  const [id, ...sizes] = def.plan;
  if (typeof id !== "string" || !/^[0-9a-f]{32}$/.test(id)) return false;
  let runs: string[];
  if (def.values !== undefined) {
    const cached = plans.get(id);
    if (!cached || sizes.length || !Array.isArray(def.values) ||
        cached.length !== def.values.length + 1 || !def.values.every(value => typeof value === "string")) return false;
    runs = cached;
    def.template = runs[0];
    for (const [i, value] of def.values.entries()) def.template += value + runs[i + 1];
  } else {
    if (typeof def.template !== "string" || sizes.length < 1 || sizes.length > 9 || sizes.length % 2 !== 1) return false;
    runs = [];
    let offset = 0;
    for (const [i, size] of sizes.entries()) {
      if (!Number.isSafeInteger(size) || size < 0) return false;
      if (i % 2 === 0) runs.push(def.template.slice(offset, offset + size));
      offset += size;
    }
    if (offset !== def.template.length) return false;
  }
  plans.delete(id);
  plans.set(id, runs);
  if (plans.size > 8) plans.delete(plans.keys().next().value!);
  delete def.values;
  delete def.plan;
  return true;
}

let componentRegistry: Pick<ClientRegistry, "registry" | "components"> = {};

export function resolveRegistry(app: import("./ComponentTemplates.js").AppDescription): boolean {
  for (const def of Object.values(app.components)) if (!resolvePlan(def)) return false;
  if (app.registry === undefined) return true;
  const cached = componentRegistry.components;
  if (!cached || app.registry !== componentRegistry.registry) return false;
  const pending = Object.values(app.components);
  for (const definition of pending) {
    for (const key of Object.values(definition.imports ?? {})) {
      if (Object.hasOwn(app.components, key)) continue;
      if (!Object.hasOwn(cached, key)) return false;
      const child = cached[key];
      Object.defineProperty(app.components, key, { value: child, enumerable: true, configurable: true, writable: true });
      pending.push(child);
    }
  }
  return true;
}

/** Adds ahead-of-time compiled code. Later entries replace earlier ones. */
export function registerClient(registry: ClientRegistry): void {
  if (registry.registry !== undefined) {
    componentRegistry = { registry: registry.registry, components: registry.components };
  }
  for (const [source, fn] of Object.entries(registry.expressions ?? {})) {
    expressions.set(source.trim(), fn);
  }
  for (const [source, fn] of Object.entries(registry.handlers ?? {})) {
    handlers.set(source.trim(), fn);
  }
  for (const [key, fn] of Object.entries(registry.scripts ?? {})) {
    scripts.set(key, fn);
    propsOnlyScripts.delete(key);
  }
  for (const key of registry.propsOnly ?? []) propsOnlyScripts.add(key);
  resolvedCache.clear();
}

/** Whether the registered script `key` was proven to read only `pp.props`. */
export function observesOnlyPropsByKey(key: string): boolean {
  return propsOnlyScripts.has(key);
}

export function installSourceCompiler(compiler: SourceCompiler | null): void {
  sourceCompiler = compiler;
  resolvedCache.clear();
}

/** Drops registered code and the source compiler; for test isolation. */
export function resetClientCode(): void {
  plans.clear();
  componentRegistry = {};
  expressions.clear();
  handlers.clear();
  scripts.clear();
  propsOnlyScripts.clear();
  resolvedCache.clear();
}

// ---------------------------------------------------------------------------
// Expressions

type Node =
  | { kind: "literal"; value: unknown }
  | { kind: "identifier"; name: string }
  | { kind: "call"; callee: string; args: Node[]; source: string }
  | { kind: "code"; fn: ExpressionFunction; source: string };

const MAX_RESOLVED = 4000;
const resolvedCache = new Map<string, ExpressionFunction | null>();
const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;
const NUMBER = /^-?\d+(?:\.\d+)?$/;
const INTERNAL_CALLEE = /^__pp_[\w$]*$/;
const LITERAL_WORDS: Record<string, unknown> = {
  true: true,
  false: false,
  null: null,
};

class UnresolvedCode extends SyntaxError {}

/**
 * The evaluator for `source`, or `null` when it is not code this page can run:
 * neither the compiler's call language nor registered (or, with a source
 * compiler installed, compilable) authored code.
 */
/**
 * A binding the body plan writes, evaluated alone: one that throws is
 * reported, to the nearest error boundary or the console, and renders
 * nothing; the others render.
 */
export function guardedValue(expression: string): string {
  return `__pp_guard_value((${expression}))`;
}

export function resolveExpression(source: string): ExpressionFunction | null {
  const key = source.trim();
  if (resolvedCache.has(key)) return resolvedCache.get(key)!;

  let resolved: ExpressionFunction | null;
  try {
    resolved = evaluator(parseTop(key));
  } catch {
    resolved = null;
  }

  if (resolvedCache.size >= MAX_RESOLVED) resolvedCache.clear();
  resolvedCache.set(key, resolved);
  return resolved;
}

/** Whether `source` is code this page can run; see `resolveExpression`. */
export function isExpressionSource(source: string): boolean {
  return source.trim() !== "" && resolveExpression(source) !== null;
}

function requireExpression(source: string): ExpressionFunction {
  const fn = resolveExpression(source);
  if (!fn) {
    throw new UnresolvedCode(`[PP-ERROR] Unregistered client code: ${source}. Load the client registry the server compiled from this page before pp.mount().`);
  }
  return fn;
}

function scopeOf(keys: readonly string[], values: readonly any[]): Scope {
  const scope: Scope = Object.create(null);
  for (let index = 0; index < keys.length; index++) {
    scope[keys[index]] = values[index];
  }
  return scope;
}

/** `source` evaluated over the values of `keys`, positionally. */
export function compileExpression(
  source: string,
  keys: readonly string[],
): Function {
  const fn = requireExpression(source);
  return (...values: any[]) => fn(scopeOf(keys, values));
}

/** Evaluates `sources` in order over `keys` and returns them as an array. */
export function compileExpressionList(
  sources: readonly string[],
  keys: readonly string[],
): Function {
  const fns = sources.map(requireExpression);
  return (...values: any[]) => {
    const scope = scopeOf(keys, values);
    const results = new Array(fns.length);
    for (let index = 0; index < fns.length; index++) {
      results[index] = fns[index](scope);
    }
    return results;
  };
}

/** A compiler call form, a lone identifier or literal, or authored code. */
function parseTop(source: string): Node {
  if (source in LITERAL_WORDS) return { kind: "literal", value: LITERAL_WORDS[source] };
  if (NUMBER.test(source)) return { kind: "literal", value: Number(source) };
  if ((source[0] === "'" || source[0] === '"') && closingQuote(source, 0) === source.length - 1) {
    return { kind: "literal", value: unquote(source) };
  }
  if (IDENTIFIER.test(source)) return { kind: "identifier", name: source };
  const json = jsonValue(source);
  if (json) return json;
  const call = parseCall(source);
  if (call) return call;
  return { kind: "code", fn: authored(source), source };
}

function parseArgument(source: string): Node {
  const text = source.trim();
  const quote = text[0];
  if ((quote === "'" || quote === '"') && closingQuote(text, 0) === text.length - 1) {
    return { kind: "literal", value: unquote(text) };
  }
  if (text[0] === "(" && matchingClose(text, 0) === text.length - 1) {
    const inner = text.slice(1, -1).trim();
    // `("dark")`: parentheses around a string still hold the string.
    if ((inner[0] === "'" || inner[0] === '"') && closingQuote(inner, 0) === inner.length - 1) {
      return { kind: "literal", value: unquote(inner) };
    }
    return parseTop(inner);
  }
  return parseTop(text);
}

function parseCall(source: string): Node | null {
  const open = source.indexOf("(");
  if (open <= 0 || !source.endsWith(")")) return null;
  const callee = source.slice(0, open);
  if (!INTERNAL_CALLEE.test(callee)) return null;
  if (matchingClose(source, open) !== source.length - 1) return null;

  const inner = source.slice(open + 1, -1);
  const args = inner.trim() === "" ? [] : splitArguments(inner).map(parseArgument);
  return { kind: "call", callee, args, source };
}

function authored(source: string): ExpressionFunction {
  const registered = expressions.get(source);
  if (registered) return registered;
  const compiled = sourceCompiler?.expression(source) ?? null;
  if (compiled) return compiled;
  throw new UnresolvedCode(source);
}

/**
 * A binding that is JSON is that value, as a number or a string is: a server
 * writes a typed prop as `count="{3}"`, `rows="{[{&quot;id&quot;:1}]}"` or
 * `card="{({&quot;id&quot;:1})}"`,
 * once per tag it repeats, which no registry compiled ahead of time can
 * hold. JSON means the same in JavaScript, so this runs nothing, and it is
 * read the same whether or not a registry compiled the text. The value is
 * one per binding text, the same at every render and shared by every tag
 * that writes it, so it is frozen.
 */
function jsonValue(source: string): Node | null {
  // An object is written in parentheses, `{({"id":1})}`: bare, its brace
  // would open the binding as `{{`, a server template block.
  const json = source.startsWith("(") && source.endsWith(")") ? source.slice(1, -1) : source;
  if (!JSON_START.test(json)) return null;
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return null;
  }
  deepFreeze(value);
  return { kind: "literal", value };
}

const JSON_START = /^[[{"\d-]/;

function deepFreeze(value: unknown): void {
  if (value === null || typeof value !== "object" || Object.isFrozen(value)) return;
  Object.freeze(value);
  for (const item of Object.values(value)) deepFreeze(item);
}

function lookup(scope: Scope, name: string): any {
  if (name in scope) return scope[name];
  if (name in globalThis) return (globalThis as Scope)[name];
  throw new ReferenceError(`${name} is not defined`);
}

function evaluator(node: Node): ExpressionFunction {
  switch (node.kind) {
    case "literal": {
      const value = node.value;
      return () => value;
    }
    case "identifier": {
      const name = node.name;
      return (scope) => lookup(scope, name);
    }
    case "code": {
      const { fn, source } = node;
      return (scope) => {
        try {
          return fn(scope);
        } catch (error) {
          noteFailedSource(error, source);
          throw error;
        }
      };
    }
    case "call":
      return callEvaluator(node);
  }
}

/**
 * A binding exactly as it was compiled, the key a server registered it
 * under; nothing for the compiler's own glue, which no author wrote.
 */
function writtenSource(node: Node | undefined): string | undefined {
  if (node?.kind === "code") return node.source;
  if (node?.kind === "identifier") return node.name;
  return undefined;
}

function callEvaluator(node: Extract<Node, { kind: "call" }>): ExpressionFunction {
  const args = node.args.map(evaluator);
  const callee = node.callee;

  // `__pp_guard(expr)`: a top-level binding, rendered. A failure renders
  // nothing, so one broken binding does not blank the template, and goes to
  // the nearest `pp.errorBoundary`, which renders its fallback; with none, it
  // is logged.
  // `__pp_guard_value(expr)`: the same, for a binding the body plan writes
  // itself: its value as it is (an object for a spread, a function for a
  // handler prop), and `undefined` when it fails, reported as `__pp_guard` does.
  if (callee === "__pp_guard" || callee === "__pp_guard_value") {
    const raw = callee === "__pp_guard_value";
    const [inner] = args;
    const description = node.source
      .slice(callee.length + 1, -1)
      .trim()
      .replace(/^\(([\s\S]*)\)$/, "$1")
      .replace(/\n/g, " ");
    // The binding exactly as it was compiled: the key a server registered.
    const source = writtenSource(node.args[0]);
    return (scope) => {
      try {
        const value = inner(scope);
        if (raw) return value;
        renderedBindingSource = source;
        return scope.__pp_render_value(value);
      } catch (error) {
        if (reportedBindings !== null) {
          const reported = source ?? description;
          if (reportedBindings.has(reported)) return raw ? undefined : "";
          reportedBindings.add(reported);
        }
        const sink = bindingErrorSink;
        // Where the render is now; a held report is made after it has moved.
        const here =
          heldReports === null ? undefined : renderLocation(error, source);
        const report = () => {
          if (sink?.(error)) return;
          // The code that threw, which a loop's or a helper's binding holds
          // inside it, is what the report quotes and names.
          const detail = here ?? renderLocation(error, source);
          console.error(
            `[PP-ERROR] Template Expression Failed: "${
              detail.expression === source
                ? description
                : (detail.expression ?? description)
            }" in ${whereIs(detail.component)}: ${threw(error)}`,
            error,
            detail,
          );
        };
        if (heldReports === null) report();
        else heldReports.push(report);
        // Nothing: no text, and no attribute.
        return raw ? undefined : "";
      } finally {
        renderedBindingSource = undefined;
      }
    };
  }

  // `__pp_render_value((expr))`: a binding in a loop row, rendered. Its
  // source is what a report about the value names.
  if (callee === "__pp_render_value" && args.length === 1) {
    const [value] = args;
    const source = writtenSource(node.args[0]);
    return (scope) => {
      const render = scope.__pp_render_value;
      if (typeof render !== "function") {
        throw new ReferenceError(`${callee} is not defined`);
      }
      const result = value(scope);
      renderedBindingSource = source;
      const rendered = render(result);
      renderedBindingSource = undefined;
      return rendered;
    };
  }

  // `__pp_handler('code')`: an inline handler as a value, for `onclick="…"`
  // written on a component's tag, which is a prop. The code is authored, so
  // it is the registry's handler under its own text; here it becomes the
  // function the component calls, run in the scope it was written in.
  if (callee === "__pp_handler") {
    const literal = node.args[0];
    const code = literal?.kind === "literal" ? String(literal.value) : "";
    const handler = resolveHandler(code);
    if (!handler) throw new UnresolvedCode(code);
    return (scope) =>
      function (this: unknown, event: unknown) {
        const target = (event as { currentTarget?: unknown } | null)?.currentTarget;
        const result = handler.call(target ?? this, scope, event);
        return typeof result === "function" ? result(event) : result;
      };
  }

  // `__pp_if_named((expr))`: the value, or `undefined` when `expr` reads a
  // name this scope does not have. A `pp-ref` on a component's root is
  // offered to the scope around the component first; a name that scope
  // lacks is the component's own.
  if (callee === "__pp_if_named") {
    const [value] = args;
    return (scope) => {
      try {
        return value(scope);
      } catch (error) {
        if (error instanceof ReferenceError) return undefined;
        throw error;
      }
    };
  }

  // `__pp_pick((value))`: a one-row list of the value when it names
  // something (a non-empty string), or else no rows. What a component chosen
  // by a value loops over, keyed by the name, so another name mounts afresh.
  if (callee === "__pp_pick") {
    const [value] = args;
    return (scope) => {
      const chosen = value(scope);
      return typeof chosen === "string" && chosen !== "" ? [chosen] : [];
    };
  }

  // `__pp_one()`: a list of one row. What an element keyed outside a loop
  // (`<div key="{id}">`) loops over: its key keys the row, so another key
  // mounts the element afresh, as React mounts it.
  if (callee === "__pp_one") return () => ONE_ROW;

  // `__pp_tag('name', (value), …)`: the record of props one tag hands its
  // component. `__pp_text("Hi ", (name))`: a prop written as text around
  // bindings.
  if (callee === "__pp_tag" || callee === "__pp_text") {
    const build = callee === "__pp_tag" ? tagProps : joinText;
    return (scope) => {
      const values = new Array(args.length);
      for (let index = 0; index < args.length; index++) {
        values[index] = args[index](scope);
      }
      return build(values);
    };
  }

  return (scope) => {
    const fn = scope[callee];
    if (typeof fn !== "function") {
      throw new ReferenceError(`${callee} is not defined`);
    }
    const values = new Array(args.length);
    for (let index = 0; index < args.length; index++) {
      values[index] = args[index](scope);
    }
    return fn(...values);
  };
}

const ONE_ROW: readonly number[] = Object.freeze([0]);

// ---------------------------------------------------------------------------
// Scanning: just enough JavaScript lexing to split the compiler's argument
// lists, whose authored parts are always parenthesized.

function closingQuote(text: string, start: number): number {
  const quote = text[start];
  for (let index = start + 1; index < text.length; index++) {
    const char = text[index];
    if (char === "\\") {
      index++;
      continue;
    }
    if (char === quote) return index;
  }
  return -1;
}

function matchingClose(text: string, start: number): number {
  let depth = 0;
  for (let index = start; index < text.length; index++) {
    const char = text[index];
    if (char === "'" || char === '"' || char === "`") {
      const close = closingQuote(text, index);
      if (close === -1) return -1;
      index = close;
      continue;
    }
    if (char === "(" || char === "[" || char === "{") depth++;
    else if (char === ")" || char === "]" || char === "}") {
      depth--;
      if (depth === 0) return index;
    }
  }
  return -1;
}

function splitArguments(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (char === "'" || char === '"' || char === "`") {
      const close = closingQuote(text, index);
      if (close === -1) throw new UnresolvedCode(text);
      index = close;
      continue;
    }
    if (char === "(" || char === "[" || char === "{") depth++;
    else if (char === ")" || char === "]" || char === "}") depth--;
    else if (char === "," && depth === 0) {
      parts.push(text.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

function unquote(text: string): string {
  if (text[0] === '"') return JSON.parse(text);
  return text.slice(1, -1).replace(/\\([\s\S])/g, "$1");
}

// ---------------------------------------------------------------------------
// Handlers and component scripts

/**
 * An inline handler: called with the element as `this`, the scope (with the
 * row's loop variables when it sits in a loop row), and the event. Its source
 * is an expression — whose value, when a function, the caller then calls with
 * the event — or a statement body. `e`, `$event`, `target`, `currentTarget`
 * and `el` name the event and its targets unless the scope defines them.
 */
export function resolveHandler(source: string): HandlerFunction | null {
  const key = source.trim();
  return handlers.get(key) ?? sourceCompiler?.handler(key) ?? null;
}

/**
 * A component script: the registered function for `key`, or with a source
 * compiler installed, `source` compiled to return its top-level `bindings`.
 */
export function compileComponentScript(
  key: string,
  source: string,
  bindings: readonly string[],
  sourceName: string,
): ScriptFunction {
  const registered = scripts.get(key);
  if (registered) return registered;
  // A script with no code declares nothing: the server adds an empty one to a
  // component whose markup binds its own scope, and there is nothing to run.
  if (source.trim() === "") return (pp) => ({ pp });
  if (!sourceCompiler) {
    throw new UnresolvedCode(`[PP-ERROR] Unregistered component script: ${sourceName}. Load the client registry the server compiled from this page before pp.mount().`);
  }
  return sourceCompiler.script(source, bindings, sourceName);
}

/** Throws when `source` cannot become a component script on this page. */
export function assertScriptSource(source: string): void {
  if (!sourceCompiler) return;
  sourceCompiler.script(source, [], "pp://component/check.js");
}
