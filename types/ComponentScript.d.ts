/**
 * Keep plain component scripts from being executed by the browser when an
 * inert server template is materialized or a rendered boundary is inserted.
 *
 * PulsePoint reads and evaluates the captured source in component scope, then
 * removes the script during the component's first render. Storing the source
 * on the element keeps cloneNode()-based DOM reconciliation safe without
 * requiring a custom script MIME type.
 */
export declare function neutralizeComponentScripts(root: DocumentFragment | Element): void;
export type RegisteredScript = {
    key: string;
    data: readonly unknown[];
};
export declare function parseRegisteredScript(source: string): RegisteredScript | null;
export declare function readComponentScriptSource(script: Element): string;
/**
 * Prove that a component script can observe only `pp.props`.
 *
 * This deliberately accepts false negatives: comments, strings, unusual
 * whitespace and optional chaining may keep a script on the full runtime. A
 * bare/dynamic `pp`, `arguments`, eval, `this`, or an escaped identifier always
 * falls back because it could inspect or synthesize access to any runtime
 * member.
 */
export declare function observesOnlyProps(scriptCode: string): boolean;
