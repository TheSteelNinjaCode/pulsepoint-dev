import { type ScopeBundle } from "./utils.js";
import type { TreeNode } from "./ComponentTree.js";
import type { ContextNode } from "./ContextManager.js";
/**
 * What a component's element says between a render and the tree it becomes:
 * the tag site it was written at, then the record of what the tag wrote
 * (`<site> <record>`, the record absent for a tag that wrote nothing). It is
 * the value of TAG_RECORD, the one mark such an element carries. Another
 * library's custom element carries only a record, which never starts so.
 */
export declare function siteOfMark(value: string | null): string | null;
/** The record a component's mark carries, or `""`. */
export declare const recordOfMark: (value: string) => string;
/** The tag site `element` was written at, while it still says so itself. */
export declare const siteOf: (element: Element) => string | null;
/** Says that the children of the tag written at `site` read its loop row. */
export declare const siteReadsRow: (site: string) => void;
/** Whether the children of the tag `element` stands for read its loop row. */
export declare const readsRow: (element: Element) => boolean;
/**
 * Who wrote a node, where that is not the component rendering it: the
 * component whose script its handlers run in, whose refs it names, and (for
 * a component's tag) whose scope evaluates the props the tag carries. Held
 * here, on the node, and never written in markup.
 *
 * Children are markup of the file they are written in. A component that is
 * passed children renders them where its `<slot />` is, and records their
 * writer on their nodes as it makes them (`claimChildren`).
 */
/**
 * Who wrote a node: the component itself, or, where it has not mounted yet
 * (the handlers a definition writes on a component's own root), the site its
 * tag was written at, which names it among the components above.
 */
export type Writer = TreeNode | string;
/** How a message names a writer: its component's id, or the site. */
export declare const writerId: (writer: Writer | null) => string | null;
/** The component whose scope runs the handlers written on `element`, if not the one rendering it. */
export declare const handlerOwnerOf: (element: Element) => Writer | null;
/** The component whose refs `element` names, if not the one rendering it. */
export declare const refOwnerOf: (element: Element) => Writer | null;
/**
 * The component that wrote the tag `element` became, when another component
 * renders it: its props are evaluated in that writer's scope, and children
 * the writer hands it are the writer's fresh copy.
 */
export declare const propsOwnerOf: (element: Element) => Writer | null;
/**
 * Records `writer` on the nodes under `root`: children it wrote, which
 * another component is about to place. Called while a component's tag among
 * them still names its site, so before `prepareNativeTree`.
 */
export declare function claimChildren(root: ParentNode, writer: Writer): void;
/** Whether a `pp-ref` on a component's element is its caller's: `{ref}`, not the root's own bare name. */
export declare const isCallerRef: (ref: string | null) => boolean;
export declare const rowVariablesOf: (element: Element) => Record<string, any> | undefined;
export declare function setRowVariables(element: Element, variables: Record<string, any> | null): void;
export declare const handedProps: (element: Element) => Record<string, unknown> | undefined;
export declare function handProps(element: Element, record: unknown): void;
/** Components' elements in a tree built from what a render wrote; a live element is not found this way. */
export declare const componentsMarkedIn: (root: ParentNode) => Element[];
/**
 * What the renderer keeps about an element for itself, beside the maps
 * above: private state, never a property of the element (K4).
 */
export type ElementState = {
    /** The id the server or the identity mint first gave this boundary. */
    baseId?: string;
    /** The id the mint settled on, when it differs from the base. */
    runtimeId?: string;
    /**
     * The place in the context tree a component is created under: handed with
     * its scope, read when it mounts.
     */
    contextParent?: ContextNode;
    /**
     * The scope its parent's render hands a nested element: its tag's props
     * are evaluated in it. The element mounts once it holds this and is
     * connected, whichever comes second (`mountElement` in `ts/Component.ts`).
     */
    handed?: {
        bundle?: ScopeBundle;
        parent?: object;
        /** The render putting its body in the page mounts it: `connectedCallback` leaves it. */
        awaited?: boolean;
    };
    /** The tag's bindings, by name, as its writer wrote them. */
    rawBindings?: Record<string, string>;
    /** Values a server wrote whose braces are data, never expressions. */
    literalAttrs?: Set<string>;
    /** Each native event's handler, the code it runs and the file that wrote it. */
    events?: Map<string, {
        code: string;
        owner: string;
        handler: (event: Event) => void;
    }>;
    /** The render an edit of this control causes leaves its text and caret alone. */
    preserveSelection?: boolean;
    /** Flushes deferred input renders when the control is left. */
    deferredInputBlurFlush?: () => void;
    /** A focused date input's value, written when it is left. */
    deferredValue?: unknown;
    deferredBlurHandler?: () => void;
    capturedRefBindingId?: string;
    plainRefBindingId?: string;
};
/** The renderer's private state of `element`, made on first use. */
export declare function stateOf(element: Element): ElementState;
export declare function takeNativePlan(element: Element): Element | undefined;
export declare function bindingNames(element: Element): string[];
/**
 * Whether `element` carries nothing a prop is read from: no attribute, no
 * binding held for it and no record's mark. Its props are then the record
 * it was handed and nothing else.
 */
export declare function carriesNoBinding(element: Element): boolean;
export declare function bindingValue(element: Element, name: string): string | null;
/**
 * What a `<Ctx.Provider>` said, held by the nodes it wraps: the captures of
 * its context and value in the render that wrote it, its place in the file,
 * and the provider it is written inside. A provider is no node of the page:
 * the nodes it wrapped stand where it stood, and each one at the top of it
 * holds this. `node` is its place in the context tree, kept across renders
 * by the live nodes that hold it.
 */
export type ProviderRecord = {
    token: string;
    value: string;
    site: string;
    parent: ProviderRecord | null;
    node?: ContextNode;
};
/** The provider `node` stands at the top of, or `null`. */
export declare const providerOf: (node: Node) => ProviderRecord | null;
/** Gives `node` the provider it stands at the top of: a planned body's, which no render wrote. */
export declare const holdProvider: (node: Node, record: ProviderRecord) => void;
/** The key `element` was rendered with, or `null`. */
export declare function keyOf(element: Element): string | null;
export declare function setKeyOf(element: Element, key: string): void;
export declare function setRowKey(element: Element, key: string): void;
export declare function setBinding(element: Element, name: string, value: string): void;
export declare function removeBinding(element: Element, name: string): void;
/**
 * Takes what a render wrote for the runtime off its elements: each component
 * element keeps its id and its body as private state, and carried bindings
 * leave the attributes.
 * `renderer` is the component whose render this is: it wrote every node
 * that is not among children it was passed.
 */
export declare function prepareNativeTree(root: ParentNode, renderer: Writer): void;
/**
 * An empty holder for the body of the component `id`, as the one its
 * element mounted from: what `fillBoundary` fills when the body is mounted
 * again (`Component.remountBody`).
 */
export declare function freshNativePlan(id: string): Element;
export declare function attachNativeBoundary(host: HTMLElement): string;
/**
 * `host` is no component any more: nothing of the identity it had stays,
 * so one that mounts there again is a new one, at a site of its own.
 */
export declare function detachNativeBoundary(host: HTMLElement): void;
export declare function isNativeBoundary(element: Element): boolean;
export type BoundaryElement = HTMLElement | SVGElement;
/** Is this node an element boundary root? */
export declare function isBoundaryElement(node: Node | null): node is BoundaryElement;
/** The boundary id an element carries, or `null` when it is not a boundary. */
export declare function boundaryIdOf(element: Element): string | null;
export declare function setBoundaryIdOf(element: Element, id: string): void;
/**
 * The nearest boundary at or above `element` — the boundary that owns it,
 * counting the element itself when it is one.
 */
export declare function closestBoundary(element: Element): BoundaryElement | null;
/**
 * The id of the component a handler on `element` is written in. The walk
 * goes up from `element` (from its parent when `element` is itself a
 * boundary root, whose attributes its parent writes) and stops at the first
 * boundary.
 */
export declare function logicalOwnerId(element: Element): string | null;
/** Says that the tag written at `site` is such a tag. */
export declare const markHost: (site: string) => void;
/** Settle each host tag under `root` where it stands; see `markHost`. */
export declare function settleHosts(root: ParentNode): void;
/**
 * An element a script made and put in the page stands where the script put
 * it. Under a table it lays out as its rows and cells, as a tag written
 * there does; under an element that takes none but its own it cannot mount,
 * which is said. False for one that cannot.
 */
export declare function standsWhereMade(element: Element, file: string): boolean;
/**
 * Gives `doc` the rules of every tag laid out as its children so far, once:
 * for the page's own document, and for one a component was moved to.
 */
export declare function adoptHostRules(doc: Document): void;
/**
 * Build `html` into `template`: the one way the runtime turns markup into a
 * tree. Every element stands where it is written (`buildTree`). Markup that
 * only the parser's repairs make into a tree is reported once and builds
 * nothing.
 */
export declare function setBoundaryMarkup(template: HTMLTemplateElement, html: string): void;
/**
 * The handle a `Component` holds on its own boundary.
 *
 * Identity and the enclosing boundary go through here, so
 * what a boundary is stays defined in this module.
 */
export interface ComponentBoundary {
    /** The boundary's root element: the component's tag, or its own root where no tag can stand. */
    readonly host: BoundaryElement;
    getId(): string | null;
    setId(id: string): void;
    /** The boundary that encloses this one, by DOM position. */
    parentBoundaryElement(): BoundaryElement | null;
}
/** The element-anchored boundary: the component's own element. */
export declare class ElementBoundary implements ComponentBoundary {
    readonly host: BoundaryElement;
    constructor(host: BoundaryElement);
    getId(): string | null;
    setId(id: string): void;
    parentBoundaryElement(): BoundaryElement | null;
}
