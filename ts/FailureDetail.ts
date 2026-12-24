import { stateOf } from "./ComponentBoundary.js";
import { namedNode } from "./ComponentTree.js";
import { fileOfSite } from "./ComponentTemplates.js";

/**
 * What a runtime report says about where it happened, as the last argument
 * of its `console.error` or `console.warn`: the boundary id of the component
 * the report concerns — the one that wrote the code, when code is named —
 * and the source of the binding or handler, exactly as it was compiled.
 *
 * `component` is the id the runtime minted for the component, which a
 * message says only when nothing else names it.
 */
export type FailureDetail = {
  component: string;
  expression?: string;
};

const failedSources = new WeakMap<object, string>();
const failedWriters = new WeakMap<object, string>();

const isObject = (value: unknown): value is object =>
  (typeof value === "object" || typeof value === "function") && value !== null;

/** Remembers the code an error was thrown from; the innermost code wins. */
export function noteFailedSource(error: unknown, source: string): void {
  if (isObject(error) && !failedSources.has(error)) {
    failedSources.set(error, source);
  }
}

/**
 * Remembers the component that wrote the code an error was thrown from, when
 * it is not the one rendering it: children are rendered by the component
 * that holds them. The innermost writer wins.
 */
export function noteFailedWriter(error: unknown, component: string): void {
  if (isObject(error) && !failedWriters.has(error)) {
    failedWriters.set(error, component);
  }
}

export function failureDetail(
  component: string | null | undefined,
  error?: unknown,
  expression?: string,
): FailureDetail {
  const noted = isObject(error);
  const source = (noted ? failedSources.get(error) : undefined) ?? expression;
  const id = (noted ? failedWriters.get(error) : undefined) ?? component ?? "";
  const detail: FailureDetail = { component: id };
  if (source !== undefined) detail.expression = source;
  return detail;
}

/**
 * Where a message happened, as its author knows it: the component's tag and
 * its file, `<x-card> (src/components/Card.html)`. The id is the runtime's;
 * it is said only when nothing else names the component.
 */
export function whereIs(component: string | null | undefined): string {
  if (!component) return "the page";
  const el = namedNode(component)?.el;
  if (!el) return `"${component}"`;
  const file = fileOfSite(stateOf(el).baseId ?? component);
  return file ? `<${el.localName}> (${file})` : `<${el.localName}>`;
}

/**
 * What to write instead, read from what code threw: a name no scope has is
 * declared or passed, a value read before it is there is guarded.
 */
export function fixFor(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const missing = /^(\S+) is not defined/.exec(message);
  if (missing) return `Declare ${missing[1]} in the file's <script>, or read it from pp.props.`;
  if (/Cannot read propert|of undefined|of null|is not a function/.test(message)) {
    return "Guard what it reads (a?.b, a ?? fallback), or give the state it reads a starting value.";
  }
  return `It threw: ${message}. Fix the code it names.`;
}

/** One line: why code failed and what to write, for a message that quotes it. */
export function threw(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return /is not defined/.test(message) ? `${message}. ${fixFor(error)}` : fixFor(error);
}
