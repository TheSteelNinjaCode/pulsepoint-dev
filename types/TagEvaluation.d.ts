import { type Writer } from "./ComponentBoundary.js";
import { type TreeNode } from "./ComponentTree.js";
import { type ScopeBundle } from "./utils.js";
export type CachedFunctionResolver = (cache: Map<string, Function>, expr: string, keys: string[], keySig: string, maxSize: number) => Function;
/** Where a render keeps what its loop rows captured; `Component` owns the store. */
export declare const captures: {
    read: (_id: string) => unknown;
};
/** Hands `element` its record directly, as a row rendered as nodes does for the tags in it. */
export declare function handTagRecord(element: Element, record: Record<string, any>): void;
/**
 * The record `element` was handed, when it is all its props are read from:
 * a tag in a loop row or among passed children, which carries no binding
 * of its own and was given no `props` by a script. A record is never
 * written after it is handed, so the same record is the same props.
 */
export declare function recordAlone(element: Element): Record<string, any> | undefined;
/**
 * What a component's tag says, evaluated in the scope of the file that wrote
 * it: the record of props the component renders with
 * (`computePropsFromAttributes`), and the bindings written on a child's
 * element (`applyBoundaryBindings`).
 */
export declare class TagEvaluation {
    private readonly componentId;
    private readonly getCachedFunction;
    /** The component it evaluates tags for, where owners are looked up from. */
    private readonly self?;
    private interpolationCache;
    private scopeEvalCache;
    private propEvalCache;
    constructor(componentId: string, getCachedFunction: CachedFunctionResolver, 
    /** The component it evaluates tags for, where owners are looked up from. */
    self?: TreeNode | undefined);
    /**
     * The component whose scope evaluates what the tag of boundary `el`
     * carries: the one that wrote the tag. Children another component wrote
     * name it on the boundary; otherwise it is the component around it.
     */
    private writerOf;
    interpolateAttrString(raw: string, scope: Record<string, any>, bundle?: ScopeBundle, 
    /** The boundary whose tag carries `raw`, for a report's `writerOf`. */
    el?: Element, around?: string | null): string;
    /**
     * Commit a nested boundary's bound root attributes for one render.
     *
     * Reads each expression from the boundary's captured raw bindings rather than
     * from the live attribute, which is what lets the live attribute hold the
     * EVALUATED value continuously. The previous arrangement had to put the raw
     * `{expr}` text back on the element before every evaluation so this pass could
     * find it again, so each binding was written twice per render (once raw, once
     * evaluated) whether or not its value had changed.
     *
     * Every write is now conditional on the committed value actually differing, so
     * a boundary whose props did not change performs no DOM writes at all.
     */
    applyBoundaryBindings(el: HTMLElement, rawBindings: Record<string, string>, bundle: ScopeBundle, shouldSkipAttr?: (name: string) => boolean): void;
    /**
     * The value one bound boundary attribute should carry after this render, or
     * null when it should be absent.
     *
     * Objects, functions and unparseable expressions keep the raw binding text:
     * they cannot be serialized into an attribute, and `computePropsFromAttributes`
     * re-evaluates them from the same raw text when it builds the child's props.
     */
    private resolveBoundaryAttributeValue;
    computePropsFromAttributes(el: Element, parentId: Writer | null, parentBundle?: ScopeBundle): Record<string, any>;
    private evalPropExpression;
}
