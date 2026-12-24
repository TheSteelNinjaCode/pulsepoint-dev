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
import { type FailureDetail } from "./FailureDetail.js";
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
export declare function swapBindingErrorSink(sink: BindingErrorSink | null): BindingErrorSink | null;
/** A state change is about to render. */
export declare function noteStateChange(): void;
/**
 * The state changes rendered so far. A render that only compares children
 * reports a failing binding once per change: when a render for real in
 * the same change already reported it, it says nothing more.
 */
export declare function stateChangeCount(): number;
/**
 * Renders a loop's rows, reporting a binding that fails once however many
 * rows it fails in. Each row still renders, the failing value as nothing.
 */
export declare function reportOncePerBinding<T>(render: () => T): T;
/**
 * Runs a render whose result may be thrown away, and holds back what its
 * failing bindings would report. A render that only asks "would this come
 * out the same?" is followed by the real one when the answer is no, and
 * that one reports; when the answer is yes nothing else renders, and
 * `report()` says what was held, so a failure is reported once per change
 * either way.
 */
export declare function holdBindingReports<T>(render: () => T): {
    value: T;
    report: () => void;
    /** How many failures it holds. */
    held: () => number;
};
export declare function swapBindingWriter(writer: string | null): string | null;
/**
 * Where the render in progress is: the component that wrote the markup
 * being rendered and, for a report about a value, the binding it came from.
 */
export declare function renderLocation(error?: unknown, expression?: string | undefined): FailureDetail;
export declare function planHeaders(): Record<string, string>;
export declare function resolveRegistry(app: import("./ComponentTemplates.js").AppDescription): boolean;
/** Adds ahead-of-time compiled code. Later entries replace earlier ones. */
export declare function registerClient(registry: ClientRegistry): void;
/** Whether the registered script `key` was proven to read only `pp.props`. */
export declare function observesOnlyPropsByKey(key: string): boolean;
export declare function installSourceCompiler(compiler: SourceCompiler | null): void;
/** Drops registered code and the source compiler; for test isolation. */
export declare function resetClientCode(): void;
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
export declare function guardedValue(expression: string): string;
export declare function resolveExpression(source: string): ExpressionFunction | null;
/** Whether `source` is code this page can run; see `resolveExpression`. */
export declare function isExpressionSource(source: string): boolean;
/** `source` evaluated over the values of `keys`, positionally. */
export declare function compileExpression(source: string, keys: readonly string[]): Function;
/** Evaluates `sources` in order over `keys` and returns them as an array. */
export declare function compileExpressionList(sources: readonly string[], keys: readonly string[]): Function;
/**
 * An inline handler: called with the element as `this`, the scope (with the
 * row's loop variables when it sits in a loop row), and the event. Its source
 * is an expression — whose value, when a function, the caller then calls with
 * the event — or a statement body. `e`, `$event`, `target`, `currentTarget`
 * and `el` name the event and its targets unless the scope defines them.
 */
export declare function resolveHandler(source: string): HandlerFunction | null;
/**
 * A component script: the registered function for `key`, or with a source
 * compiler installed, `source` compiled to return its top-level `bindings`.
 */
export declare function compileComponentScript(key: string, source: string, bindings: readonly string[], sourceName: string): ScriptFunction;
/** Throws when `source` cannot become a component script on this page. */
export declare function assertScriptSource(source: string): void;
export {};
