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
/** Remembers the code an error was thrown from; the innermost code wins. */
export declare function noteFailedSource(error: unknown, source: string): void;
/**
 * Remembers the component that wrote the code an error was thrown from, when
 * it is not the one rendering it: children are rendered by the component
 * that holds them. The innermost writer wins.
 */
export declare function noteFailedWriter(error: unknown, component: string): void;
export declare function failureDetail(component: string | null | undefined, error?: unknown, expression?: string): FailureDetail;
/**
 * Where a message happened, as its author knows it: the component's tag and
 * its file, `<x-card> (src/components/Card.html)`. The id is the runtime's;
 * it is said only when nothing else names the component.
 */
export declare function whereIs(component: string | null | undefined): string;
/**
 * What to write instead, read from what code threw: a name no scope has is
 * declared or passed, a value read before it is there is guarded.
 */
export declare function fixFor(error: unknown): string;
/** One line: why code failed and what to write, for a message that quotes it. */
export declare function threw(error: unknown): string;
