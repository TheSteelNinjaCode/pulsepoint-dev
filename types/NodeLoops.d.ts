/**
 * A `<template pp-for>` rendered as nodes. Each row is a copy of the row's
 * element, kept by its key: a render writes the values that changed into the
 * rows it has, makes the ones it lacks, removes the ones that are gone and
 * puts them in order. Nothing is built as a string or parsed, and what a row
 * holds for the runtime (its variables, the record of a component's tag) is
 * handed to its elements by reference, never written on them.
 */
import type { TreeNode } from "./ComponentTree.js";
import { type ExpressionFunction } from "./ClientCode.js";
import { type ProviderRecord } from "./ComponentBoundary.js";
import { type PreparedRowPlan } from "./ValueWriters.js";
import type { BodyLoopPlan, PlannedProvider, PlannedRef, RowPlanSlot } from "./TemplateCompiler.js";
export type PreparedLoop = {
    path: number[];
    iterator: string;
    index: string | null;
    collection: ExpressionFunction;
    key: ExpressionFunction | null;
    /** A key written as text around bindings: its text, and its values by index into `values`. */
    keyParts: (string | number)[] | null;
    values: ExpressionFunction[];
    /** The source of each value, which a report about it names. */
    sources: string[];
    rowPlan: PreparedRowPlan;
    fullMask: number;
    /** `row`: the tag's children read the row, so its element is handed the row's variables. */
    tags: Array<{
        p: number[];
        record: ExpressionFunction | null;
        row: boolean;
    }>;
    hasEvents: boolean;
    /** The loops inside each row, which every row renders for itself. */
    loops: PreparedLoop[];
    /** A `<slot>` in the row places the component's children: each row holds its own copy. */
    places: boolean;
    /** The context providers inside the row; see PlannedProvider. */
    providers: PlannedProvider[] | null;
    /** The refs written in the row; see PlannedRef. */
    refs: PlannedRef[];
    /** A row that is a loop: each outer item gives the rows of this one; see BodyLoopPlan. */
    pick: {
        iterator: string;
        index: string | null;
        collection: ExpressionFunction;
        key: ExpressionFunction | null;
    } | null;
};
/**
 * A ref written in a row or in children a tag passes, held by the element it
 * is written on: what each name it says is in the scope it was read in, and
 * the instance whose code that is. `tag`: written on a component's tag, so
 * it reaches the root that component renders. The component whose element
 * holds them binds them.
 */
export type NodeRef = {
    el: Element;
    tag: boolean;
    names: string[];
    values: unknown[];
    owner: string;
    scope: Record<string, any>;
};
/** What a ref names in `scope`: a variable or a path of one is read, other code evaluated. */
export declare function refValue(name: string, scope: Record<string, any>): unknown;
/**
 * The elements `planned` names under `root`, each taken off the `pp-ref`
 * that named it: `null` when one is missing. Read while the paths count
 * what the plan counted.
 */
export declare function takeRefs(root: RowRoot, planned: readonly PlannedRef[], owner: string): NodeRef[] | null;
/** Reads each ref in `scope`, the render's. */
export declare function readRefs(refs: readonly NodeRef[], scope: Record<string, any>): void;
/** Whether a row of one of `loops`, or of a loop inside one, holds a ref. */
export declare function loopsHoldRefs(loops: readonly PreparedLoop[]): boolean;
/**
 * Takes apart each provider written inside `roots` (as its author wrote it:
 * an element named `….provider`) into its children, which hold one record
 * of what it says, and returns the records. `null`, with nothing changed,
 * when what is written is not what the plan says.
 */
export declare function takeWrittenProviders(roots: Iterable<Element>, planned: readonly PlannedProvider[], values: readonly unknown[], 
/** The provider they are written in, outside what the plan says. */
outer?: ProviderRecord | null): ProviderRecord[] | null;
/** Gives `provider` to each of `nodes` that is not at the top of one of its own. */
export declare function holdProviderAtTop(nodes: Iterable<Node>, provider: ProviderRecord): void;
/** What each provider captures in this render. */
export declare function writeProviders(records: readonly ProviderRecord[], planned: readonly PlannedProvider[], values: readonly unknown[]): void;
/** A plan over `slots`, each value mapped to the slots that read it. */
export declare function planOf(slots: RowPlanSlot[], size: number): {
    plan: PreparedRowPlan;
    fullMask: number;
};
/** The loop with its code resolved, or `null` when some of it is not code this page can run. */
export declare function prepareLoop(loop: BodyLoopPlan): PreparedLoop | null;
/**
 * A row as every row starts: its elements as their author wrote them, less
 * what only a render reads, and the white space written around and between
 * them, which is part of every row as it is in the markup. `nodes` is the
 * row in order: an element by its index in `els`, white space as its text.
 */
export type RowPrototype = {
    els: Element[];
    nodes: Array<number | string>;
    prepare: boolean;
    /** A provider is one of the row's elements: each row is what it holds, taken apart. */
    unwraps?: true;
    /** The rows of each loop inside the row, once a loop has read them; see `innerPrototypes`. */
    inner?: RowPrototype[];
};
/**
 * The rows a loop's `<template>` holds as written: an HTML template's
 * content, or, inside `<svg>`, where the template is SVG's element and has
 * none, its own children.
 */
export declare function loopRows(template: Element): ParentNode;
/** Whether `node` is a loop's `<template>`, an HTML one or SVG's. */
/**
 * The rows a loop's `<template>` holds, through a row that is nothing but
 * another loop (`BodyLoopPlan.pick`): what each of its rows is made from.
 */
export declare function flatRows(template: Element): ParentNode;
export declare function isLoopTemplate(node: Node | null): node is Element;
/**
 * The prototype of the rows `loop` makes from `content`. It holds nothing of
 * the attributes the plan writes: a row is a copy made in the page's
 * document, where the browser parses `cx="{p.x}"` or a number field's
 * `value="{n}"` as soon as an element has it, and logs an error. So the copy
 * is made in an inert document, the bindings are taken off there, and what
 * is left moves to the page's.
 */
export declare function rowPrototype(content: ParentNode, loop: PreparedLoop): RowPrototype | null;
/**
 * What a row's paths start from: its element, or for a row of several
 * elements the list of them, which the first step of each path indexes.
 */
export type RowRoot = Element | readonly Element[];
/**
 * The Text node a run of text is written in, found in the body as written:
 * `null` when what stands there is not that text.
 */
export declare function heldRun(element: Element, slot: {
    n: number;
    w: string;
}): Text | null;
/** The element `path` leads to from `root`, by child-element indices. */
export declare function elementAt(root: RowRoot, path: readonly number[]): Element | null;
/** What the component that wrote the loop does for its rows. */
export interface LoopHost {
    readonly id: string;
    /** The component whose render writes the rows. */
    readonly node: TreeNode;
    /** The id of the component that wrote the loop, when it stands among children another component holds. */
    readonly writer?: string;
    /** That component. */
    readonly writerNode?: TreeNode;
    /** The scope of the render under way. */
    readonly scope: Record<string, any>;
    /** Variables the loop itself stands in, which its rows' handlers read beside their own. */
    readonly rowBase?: Record<string, any> | null;
    /** Says that two rows of one loop were given the same key. */
    duplicateKey(key: string): void;
    /** The elements of `row` that carry a native handler, queued to be bound. */
    handlerElements(row: Element): Iterable<Element>;
    /** Tells the component mounted at `tag` that its record changed; `false` when none is mounted there yet. */
    refreshTag(tag: Element): boolean;
    /**
     * Hears of the nodes of each row this render made, and of a kept row's
     * tag no component is mounted at yet: what the pass after the render has
     * to mount. Not told of rows inside a row it was told of.
     */
    madeRow?(nodes: readonly Node[]): void;
    /**
     * The children the `<slot>` whose place is `mark` puts in one row, made
     * for it under `parent`; `null` when they cannot be written as nodes.
     */
    placedChildren?(mark: string, parent: Node): RowChildren | null;
}
/** One row's copy of the children a `<slot>` in the row places; see `LoopHost.placedChildren`. */
export interface RowChildren {
    /** The nodes, until they stand in the row. */
    readonly nodes: DocumentFragment;
    readonly hasEvents: boolean;
    /** Renders them: `first` once they stand in the row, after that again. `false` when that cannot be written as nodes. */
    render(host: LoopHost, first: boolean): boolean;
    readonly structural: boolean;
    readonly rowsChanged: boolean;
    release(): void;
    /** Adds their refs, in the order they stand, to `out`. */
    collectRefs(out: NodeRef[]): void;
}
type Callback = {
    value: Function;
    forward: (...args: unknown[]) => unknown;
};
export type Tag = {
    el: Element;
    record: Record<string, any> | null;
    callbacks: Map<string, Callback> | null;
};
export declare const NO_RECORD: Record<string, any>;
/**
 * Hands `tag` its record. A callback in it is one function per name that
 * calls the newest, and a record that says what the last one said is the
 * last one, so a row is told only when one of its props changed.
 */
export declare function handRecord(tag: Tag, record: Record<string, any>): boolean;
export declare class NodeLoop {
    private readonly plan;
    /**
     * Where the rows stand, and the node they stand before, if any. A loop
     * at the top of a body is given where that body is, which is apart from
     * the page while it mounts and the component's element after.
     */
    private readonly where;
    private readonly anchor;
    private readonly prototype;
    /** The provider the loop is written at the top of: its rows stand in it. */
    private readonly provider;
    private rows;
    /** The rows in the order the last render put them. */
    private order;
    /** How a row starts each of the loops inside it. */
    private readonly inner;
    /** For a row with loops inside, each slot alone, written at its held target. */
    private readonly slotPlans;
    /** Set by a render that made or removed a row. */
    structural: boolean;
    /** Set by a render in which a row holding a component's tag got new variables. */
    rowsChanged: boolean;
    constructor(plan: PreparedLoop, 
    /**
     * Where the rows stand, and the node they stand before, if any. A loop
     * at the top of a body is given where that body is, which is apart from
     * the page while it mounts and the component's element after.
     */
    where: Node | (() => Node), anchor: Node | null, prototype: RowPrototype, 
    /** The provider the loop is written at the top of: its rows stand in it. */
    provider?: ProviderRecord | null);
    /**
     * Renders the rows. `false` when this render cannot be written as nodes (a
     * value that is no primitive, the loop's place gone from the document):
     * the caller then renders the body another way.
     */
    render(host: LoopHost): boolean;
    private get parent();
    /** Whether the loop still stands where it was made, in what `inBody` says is the body. */
    standsIn(inBody: (node: Node) => boolean): boolean;
    private renderRows;
    /** Writes the slots `changed` names into a row it has. */
    private write;
    /** Adds the refs of its rows, and of what stands in them, in order, to `out`. */
    collectRefs(out: NodeRef[]): void;
    /** Lets go of the rows: what stands in the page is another renderer's from here on. */
    release(): void;
    private createRow;
}
export {};
