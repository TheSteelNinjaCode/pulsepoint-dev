/**
 * The children a tag passes, rendered as nodes where the component's
 * `<slot>` places them. They are markup of the file they are written in:
 * their bindings read that writer's scope, their handlers run in its script,
 * and a component's tag among them takes its props from it. The component
 * holding them makes them once, from a copy of what the tag's site keeps,
 * and afterwards writes only the values that changed. Nothing is built as a
 * string, and nothing stands in the page to say where they are.
 */
import { type ExpressionFunction } from "./ClientCode.js";
import { type ProviderRecord } from "./ComponentBoundary.js";
import { type TreeNode } from "./ComponentTree.js";
import { type PreparedRowPlan } from "./ValueWriters.js";
import { type LoopHost, type NodeRef, type PreparedLoop } from "./NodeLoops.js";
import type { OwnedChild } from "./ComponentTemplates.js";
import { type PlannedProvider, type PlannedRef, type RowPlanSlot } from "./TemplateCompiler.js";
export type ChildrenPlan = {
    /** The children as the parser holds them, copied for each element that holds them. */
    holder: HTMLTemplateElement;
    values: ExpressionFunction[];
    /** The source of each value, which a report about it names. */
    sources: string[];
    slots: RowPlanSlot[];
    /** One plan per slot, to write it at its own element. */
    slotPlans: PreparedRowPlan[];
    /** What each value may be for the plan to write it. */
    modes: Uint8Array | undefined;
    /** The children are text alone, and it has bindings: the index of the slot that writes it. */
    text: number;
    loops: PreparedLoop[];
    /**
     * The names they read from the element that holds them, beside their
     * writer's scope: a variable of the row their tag is written in (`site` is
     * the tag's), or a value the `<slot>` placing them hands them (`site` is
     * `null`).
     */
    reads: Array<{
        name: string;
        site: string | null;
    }>;
    /** The tags among them whose record reads those names, so that they evaluate it themselves. */
    tags: Array<{
        p: number[];
        record: ExpressionFunction | null;
        row: boolean;
    }>;
    hasEvents: boolean;
    /** A component's tag or a `key` stands among them, which a tree keeps as private state. */
    hasMarks: boolean;
    /** A component stands among them, or among the children they pass on. */
    holdsComponents: boolean;
    /** A context provider stands among them, or among the children they pass on. */
    holdsProviders: boolean;
    /** Rendering them again can do more than write values: rows come and go, a component is handed props. */
    structural: boolean;
    /**
     * Children of another writer they pass on, each at a place among them: the
     * mark of the place, and what goes there (`passThrough` on OwnedChild).
     */
    passes: Array<{
        mark: string;
        child: OwnedChild;
    }>;
    /** The context providers among them; see PlannedProvider. */
    providers: PlannedProvider[] | null;
    /** The refs written among them, which name variables of their writer; see PlannedRef. */
    refs: PlannedRef[];
};
export type ChildFailure = {
    owner: string;
    reason: string;
    expression?: string;
};
export declare function childFailure(child: OwnedChild): ChildFailure;
/** How `child` renders as nodes, or `null` when the renderer cannot write it. */
export declare function childrenPlan(child: OwnedChild): ChildrenPlan | null;
/** Whether a ref is written among them, in their rows, or among what they pass on. */
export declare function childrenHoldRefs(plan: ChildrenPlan): boolean;
/** One run of children in one element that holds them. */
export declare class NodeRun {
    readonly child: OwnedChild;
    readonly plan: ChildrenPlan;
    /** The instance that wrote them. */
    /** The component that wrote them. */
    readonly writerNode: TreeNode;
    failure?: ChildFailure;
    /** The writer's scope these children were last rendered from. */
    scope: Record<string, any> | null;
    private last;
    /** Each slot's element, or for a run of text its Text node. */
    private targets;
    /** The node of text-only children, and the element their text is worked out in. */
    private textNode;
    private scratch;
    private loops;
    private host;
    /** The component holding them. */
    private holder;
    /** What they read from their holder, and the scope they are evaluated in: their writer's, with those names. */
    private vars;
    /** The state change in which a binding among them last reported failing. */
    private reportedAt;
    private full;
    /** The elements that read those names: the ones carrying a handler, and the tags. */
    private scoped;
    private followed;
    private tags;
    /** The children of other writers they pass on, each a run of its own. */
    private passed;
    /** Those passed on inside a row of a loop among them: one run per row. */
    private rowPassed;
    /** Set by a render that made or removed a row. */
    structural: boolean;
    rowsChanged: boolean;
    /** The provider they are placed at the top of: a loop at their top puts its rows in it. */
    provider: ProviderRecord | null;
    /** Their own providers, kept as long as they are. */
    private providers;
    /** The refs written among them, on their own elements. */
    private refs;
    constructor(child: OwnedChild, plan: ChildrenPlan, 
    /** The instance that wrote them. */
    /** The component that wrote them. */
    writerNode: TreeNode);
    /** Their writer's id, for messages and the records on their nodes. */
    get writer(): string;
    /**
     * Makes the nodes from `scope`, apart from the page: what `place` then
     * puts where the `<slot>` stood. `null` when these children cannot be
     * written as nodes from this scope; nothing was changed then.
     */
    build(scope: Record<string, any>, holder: TreeNode, parent: Node | (() => Node)): DocumentFragment | null;
    /** Whether a handler stands among them, or among what they pass on. */
    hasEvents(): boolean;
    /** Every writer of what they hold: theirs, and those of what they pass on. */
    writers(): TreeNode[];
    /**
     * The children passed on at `mark` for one row of a loop among these: a
     * copy of them that row holds, rendered in their own writer's scope.
     */
    private placedInRow;
    /** Renders the rows of the loops among them, once the nodes stand in the page. */
    renderLoops(base: LoopHost): boolean;
    /** Adds the refs written among them, and among what they pass on and their rows, to `out`. */
    collectRefs(out: NodeRef[]): void;
    /** Renders them again from `scope`. `false` when that cannot be written as nodes. */
    update(scope: Record<string, any>, base: LoopHost): boolean;
    /** Renders again what they pass on, each from its own writer's scope now. */
    private updatePassed;
    /** Hands each tag among them its record; one that says something new is told, once its component is mounted. */
    private handRecords;
    /**
     * Whether rendering them from `scope` would leave them as they are: then
     * the component holding them has nothing to do, and `scope` is what they
     * were rendered from.
     */
    rendersTheSame(scope: Record<string, any>): boolean;
    /** Lets go of the rows: what stands in the page is another renderer's from here on. */
    release(): void;
    /** The names they read from their holder, as it holds them now; the same object while they say the same. */
    private read;
    private evaluate;
    private write;
}
