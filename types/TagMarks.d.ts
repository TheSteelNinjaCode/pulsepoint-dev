/**
 * What the runtime marks a node with between its own stages, held on the
 * node and never written in it: a component's tag says the site it was
 * written at and the record of its props (`<site> <record>`), another
 * library's custom element the values it is handed, and a comment the place
 * where children go (`placeOf`). Each is set on the node by the stage that
 * makes it, and no markup carries one: the builder (`ts/MarkupTree.ts`)
 * takes none from the text it builds. A copy of a tree made with `copyTree`
 * keeps the marks of its nodes, which `cloneNode` and `importNode` would not.
 */
/** The tag name `element` was written with, case kept (`ThemeContext.Provider`). */
export declare const writtenNameOf: (element: Element) => string | undefined;
/** An attribute as its author wrote it: the name's case kept, `null` for one written bare. */
export type WrittenAttribute = {
    name: string;
    value: string | null;
};
/** The attributes a component's tag or a `<slot>` was written with, as written; see `WrittenAttribute`. */
export declare const writtenAttrsOf: (element: Element) => WrittenAttribute[] | undefined;
/** Notes the attributes `element` was written with; set by the builder, or cleared. */
export declare const setWrittenAttrs: (element: Element, attrs: WrittenAttribute[] | null) => void;
/** Notes the name `element` was written with; set by the builder as it makes it. */
export declare const setWrittenName: (element: Element, name: string) => void;
/**
 * Where a definition's `<slot>` places the children an element was given.
 * The other places are named for what stands there: the run a component
 * holds (`__PP_OWNED_<instance>_<n>__`), a writer's own `<slot>` among
 * children it passes on (`__PP_PASS_TPL_<n>__`, `__PP_OWNED_PASS_<n>__`), and
 * a definition's `<slot>` until an element's shape fills it (`__PP_SLOT_<n>__`).
 */
export declare const PLACE = "given";
/** The place `comment` stands for, or `null` for an author's comment. */
export declare const placeOf: (comment: Node) => string | null;
/** Makes `comment` stand for the place `name`; it says nothing itself. */
export declare const setPlace: (comment: Comment, name: string) => void;
/** A comment standing for the place `name`. */
export declare function placeComment(name: string, doc?: Document): Comment;
/**
 * Whether `element` is a `<slot>` that is a loop's row itself
 * (`<template pp-for="…"><slot /></template>`): the element of that row,
 * holding the children placed there.
 */
export declare const standsAsRow: (element: Element) => boolean;
/** Notes that `element` is such a `<slot>`. */
export declare const setStandsAsRow: (element: Element) => void;
/** The mark `element` carries, or `null`. */
export declare const markOf: (element: Element) => string | null;
/** Marks `element` with `value`. */
export declare const setMark: (element: Element, value: string) => void;
/** Takes the mark off `element`. */
export declare const clearMark: (element: Element) => void;
/** The elements of `root` that carry a mark, template contents not read. */
export declare function marksIn(root: ParentNode): Element[];
/**
 * A deep copy of `node`, its elements' marks with it. Into `doc` when given
 * (as `importNode`), else into the document `node` belongs to.
 */
export declare function copyTree<T extends Node>(node: T, doc?: Document): T;
/**
 * A deep copy of `node` as `copyTree` makes it, for a tree that is copied
 * many times and never written again (a definition's nodes, a loop's row):
 * the nodes that carry a mark are found once, and each copy visits only them.
 */
export declare function stampTree<T extends Node>(node: T): T;
/** A server element being adopted gets metadata only from its trusted definition. */
export declare function copyNodeMarks(from: Node, to: Node): void;
