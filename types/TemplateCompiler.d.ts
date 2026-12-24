import type { FormControlProperty } from "./FormControlPolicy.js";
/**
 * One dynamic surface of a compiled loop-row plan (see `compileLoopRowPlan`).
 *
 * `p` is the element path from the row root as child-element indices. A
 * full `{expr}` binding on a boolean attribute, on any other attribute, and
 * a text or mixed attribute value written segment by segment are each a
 * kind of slot; so are a form control's property, a spread, a component's
 * tag and the children a `<slot>` places.
 */
export type RowPlanSlot = {
    kind: "attr";
    p: number[];
    name: string;
    bool: boolean;
    v: number;
} | {
    kind: "attrParts";
    p: number[];
    name: string;
    parts: (string | number)[];
} | {
    kind: "text";
    p: number[];
    parts: (string | number)[];
}
/**
 * A bound attribute on a nested component boundary, serialized with the
 * boundary-binding semantics (booleans toggle presence, nullish removes,
 * primitives keep their string value). A change here also refreshes the
 * boundary's component.
 */
/**
 * A form control's property in a planned body (`value`, `checked`),
 * written whenever it differs from the value; see `writeFormControl`.
 */
 | {
    kind: "control";
    p: number[];
    name: FormControlProperty;
    v: number;
}
/**
 * One bound run of text among an element's other children in a planned
 * body: `n` is its index in the element's child nodes as written, `w` the
 * text as written there (what it is checked against before it is held).
 * Written as its own Text node's `data`; see `writeTextRun`.
 */
 | {
    kind: "run";
    p: number[];
    n: number;
    w: string;
    parts: (string | number)[];
}
/**
 * A spread on an element in a planned body, `<span {...rest}>`: one
 * attribute per entry of the object, the ones a render no longer has
 * removed. `own` names the attributes written beside it, which win; see
 * `writeSpread`.
 */
 | {
    kind: "spread";
    p: number[];
    v: number;
    own: string[];
}
/** The values written on another library's custom element, handed to it as a renderer does. */
 | {
    kind: "web";
    p: number[];
    v: number;
};
/**
 * Compile-time description of a component body whose dynamic surfaces are all
 * plain attribute/text bindings. See `TemplateCompiler.compileComponentBodyPlan`.
 *
 * A body that is one element has `rootTag`, that element's `tagName`
 * (uppercase for HTML), and slot paths that start at it. Any other body has
 * `bodyRoots`, the `tagName` of each of its top-level elements in order, and
 * slot paths that start at the component's own element. Either is compared
 * against the live body before any write.
 */
export type ComponentBodyPlan = {
    rootTag: string;
    bodyRoots?: string[];
    /** Set when an element in the body carries a native event handler. */
    events?: 1;
    /** Set when the body holds components' elements, which the plan leaves to them. */
    boundaries?: 1;
    /** Set when a slot is a run of text among other children, written into its own Text node. */
    runs?: 1;
    /** The loops written in the body, each rendered as nodes; see BodyLoopPlan. */
    loops?: BodyLoopPlan[];
    /** The refs written in the body; see PlannedRef. */
    refs?: PlannedRef[];
    /** The context providers written in the body, in document order; see PlannedProvider. */
    providers?: PlannedProvider[];
    slots: RowPlanSlot[];
    size: number;
};
/**
 * A `<Ctx.Provider value="{v}">` in a planned body. It is no node of the
 * body: its children stand where it is written and hold what it says
 * (`ProviderRecord`). `t` and `v` are the values capturing its context and
 * its value at each render; `parent` is the provider it is written in, by
 * index, or -1.
 */
export type PlannedProvider = {
    t: number;
    v: number;
    site: string;
    parent: number;
};
/**
 * A `pp-ref` in a planned body: the element it is written on, and each ref
 * it names as written (`box`, `refs.field`, or the code inside `{…}`). The
 * element is handed to them by reference; the live element does not carry
 * the attribute. `tag`: written on a component's tag, so it reaches the
 * root that component renders.
 */
export type PlannedRef = {
    p: number[];
    names: string[];
    tag?: 1;
};
/** A component's tag in a planned row: where it stands, and the code of its record. */
/** `row`: the tag's children read the row it is written in. */
export type PlannedTag = {
    p: number[];
    code: string | null;
    row?: 1;
};
/**
 * One `<template pp-for>` of a planned body. `p` is the path of the template
 * itself, where its rows stand. A row is one element; its expressions read
 * the component's scope with the row's variables over it, and its slots are
 * paths from the row's element.
 */
export type BodyLoopPlan = {
    p: number[];
    iterator: string;
    index: string | null;
    collection: string;
    /** The code of the row's key, or `null` for rows told apart by position. */
    key: string | null;
    /**
     * A key written as text around bindings (`key="row-{id}"`): its text and,
     * by index into `exprs`, the values it reads. `key` is then `null`.
     */
    keyParts?: (string | number)[];
    exprs: string[];
    slots: RowPlanSlot[];
    tags: PlannedTag[];
    events?: 1;
    /**
     * A row of several elements (`<dt>…</dt><dd>…</dd>`): the first step of
     * each path is the element of the row, and its key is written on the first.
     */
    several?: 1;
    /** The loops written inside the row, by paths from the row: each row renders its own. */
    loops?: BodyLoopPlan[];
    /** A `<slot>` in the row places the component's children: each row holds its own copy. */
    places?: 1;
    /** The context providers inside the row, which each row holds its own of; see PlannedProvider. */
    providers?: PlannedProvider[];
    /** The refs written in the row, by paths from the row: each row hands them its own elements. */
    refs?: PlannedRef[];
    /**
     * A row that is nothing but another loop (`<x-dynamic>`, a loop of zero or
     * one, written as the whole row): the plan is that inner loop's, and each
     * item of the outer collection gives the rows of `pick`, its collection
     * read in the outer row's scope. Its rows are keyed by the outer row's
     * key, which is the one written on the tag (`<x-dynamic key="{row.id}">`),
     * or else its position, and by their own key.
     */
    pick?: {
        iterator: string;
        index: string | null;
        collection: string;
        key?: string;
    };
};
/** Forgets which attribute names were said; for test isolation. */
export declare function resetDefaultAdvice(): void;
export declare class TemplateCompiler {
    private static cache;
    private static readonly INTERNAL_LOOP_NAMES;
    static clearCache(): void;
    private static isWithinLiteralTextContainer;
    private static splitLiteralHtmlTextSegments;
    /** A node of an author's sample, as its text reads: it holds no mark of the runtime's. */
    private static serializeNodeHtml;
    /**
     * What is wrong with a `pp-for` an author wrote, as the message that says
     * so, or `null` when it is a loop the renderer reads. Its loop is then
     * left out of the component's definition (`ComponentTemplates`).
     */
    static loopDirectiveProblem(expression: string): string | null;
    private static isIdentifier;
    private static stripBalancedParens;
    private static parseLoopDirective;
    private static findTopLevelInSeparator;
    private static findTopLevelToken;
    private static findMatchingToken;
    private static advanceScannerState;
    private static isEscaped;
    /**
     * A loop of a planned body: one element or several per row, whose own
     * surfaces are plain bindings, native handlers and components' tags.
     * A loop inside the row is the row's own. Anything else (a key that is
     * not one binding, text between a row's elements) leaves no plan.
     */
    private static planBodyLoop;
    /**
     * A key written as text around `{bindings}`, as its text and its code, or
     * `null` when a binding in it is not code. A server block in it is text.
     */
    private static splitKeyParts;
    /**
     * Shared walker behind a loop's row and a component's body: turn one
     * element subtree into the expressions it reads and the slots each value
     * is written to. `null` when it holds something the renderer does not
     * write.
     */
    private static buildElementPlan;
    /**
     * The plan a component's body renders by: the expressions it reads and the
     * nodes each value is written to. A render evaluates them and writes only
     * the slots whose values changed; at mount, every slot is written into the
     * nodes copied from the definition. See `Component.tryBodyPlanCommit`.
     *
     * The body may be one element or several. A component file's root element
     * is the component's own element, so its body is that root's children:
     * usually several elements, and usually one of them a button.
     *
     * Compiled from `content`, which it takes: the tree the body is, a copy
     * of what its element holds or of a definition. Before the walk plans it
     * element by element, `refusedContent` refuses what no plan writes. `null`
     * is a body the renderer cannot write, which is reported and left empty.
     */
    /** Why the last body plan was not made, said as what to write instead. */
    static refusal: string | null;
    static refusedExpression: string | undefined;
    static compileComponentBodyPlan(content: DocumentFragment, children?: boolean, tags?: PlannedTag[] | null, 
    /** Children that pass other children on: those stand at places of children in them. */
    passes?: boolean): {
        exprs: string[];
        descriptor: ComponentBodyPlan;
    } | null;
    /**
     * Takes each provider written in `content` apart into its children, as `prepareNativeTree` does with a render, and
     * says what each one captures. `null` when one stands where the plan
     * cannot follow it: among a tag's children. One in a loop's row is the
     * row's (`planBodyLoop`); a loop at the top of one holds it in its rows.
     */
    private static planProviders;
}
