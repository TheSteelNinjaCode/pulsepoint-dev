export declare function kebabToCamelCase(str: string): string;
/**
 * HTML-first event naming contract:
 * - native event attributes are lowercase and non-hyphenated (`onclick`)
 * - kebab-case `on-*` attributes are custom component props (`on-click`)
 *
 * A handler a server compiled is served under its inert name
 * (`pp-onclick`), and that name alone says it is a handler: the server
 * compiled it as one, whatever the element it is on supports. A name as
 * written (`onclick`) is a handler when the element has that property or the
 * event is one that has none.
 */
export declare function isNativeEventAttributeName(name: string, element: Element): boolean;
export type ScopeDescriptor = {
    keys: string[];
    keySig: string;
};
export declare function isCompilableScopeKey(key: string): boolean;
export declare function getScopeDescriptor(scope: Record<string, any>): ScopeDescriptor;
/**
 * A scope together with everything the expression compiler needs to evaluate
 * against it: the compilable key list, its signature (the function-cache key),
 * and the matching argument values.
 *
 * Deriving these is not free -- it filters and joins every key and allocates
 * two arrays -- and the boundary bootstrap pass needs them once per child. One
 * bundle per distinct parent scope is built and shared across that pass instead.
 */
export type ScopeBundle = {
    scope: Record<string, any>;
    keys: string[];
    keySig: string;
    values: any[];
};
export declare function createScopeBundle(scope: Record<string, any>): ScopeBundle;
export declare function getScopeValues(scope: Record<string, any>, keys: readonly string[]): any[];
export declare function decodeHtmlEntities(html: string): string;
/**
 * Does this text or attribute value still carry an unresolved brace reference?
 *
 * Anything that answers true has to reach `TemplateCompiler`, which is the only
 * thing that resolves it. Skipping compilation leaves the reference on screen
 * verbatim (`&#123;` instead of `{`).
 */
export declare function containsEscapedBraceEntity(value: string): boolean;
/**
 * `value` with the one layer its brace references were raised by resolved and
 * nothing else decoded: `&#123;` is `{`, `&amp;#123;` the text `&#123;`. For a
 * value that is data and that no compiler will read.
 */
export declare function decodeBraceEntities(value: string): string;
export declare function findBalancedClosingBrace(value: string, start: number): number;
export declare function isServerTemplateBlockStart(value: string, start: number): boolean;
export declare function findServerTemplateBlockEnd(value: string, start: number): number;
export type BracedExpressionBinding = {
    expression: string;
    start: number;
    end: number;
};
export declare function parseBracedExpressionBinding(value: string): BracedExpressionBinding | null;
/**
 * The refs one `pp-ref` names. An element has one ref, `{view}`, or a bare
 * name. A component's root can have two, written one after the other: its
 * own and the one its caller forwarded onto it, `{own}{callerRef}`.
 */
export declare function splitRefBindings(value: string): string[];
export declare function replaceBracedExpressions(value: string, replacer: (expression: string, rawExpression: string) => string): string;
/**
 * Shallow comparison of two objects
 */
export declare function shallowEqual(obj1: any, obj2: any): boolean;
