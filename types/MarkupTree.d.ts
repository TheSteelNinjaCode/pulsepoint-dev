export declare class MarkupError extends Error {
}
export interface BuiltTree {
    fragment: DocumentFragment;
    /** An element or text stands where the HTML parser would have moved or dropped it. */
    displaced: boolean;
}
export { writtenNameOf } from "./TagMarks.js";
/** Calls `observer` with the markup of every build from now on; `null` stops. For tests and tooling. */
export declare function observeBuilds(observer: ((markup: string) => void) | null): void;
/** The tree `markup` makes, built where it is written. */
export declare function buildTree(markup: string, doc?: Document): BuiltTree;
/**
 * `root`'s nodes as the builder makes them inside an `<svg>`: each HTML
 * element is SVG's element of its name, in SVG's case (`foreignObject`,
 * `viewBox`), its mark with it; a loop's `<template>` holds its rows as
 * children, as SVG's does; what a `<foreignObject>`, `<desc>` or `<title>`
 * holds is HTML and stays as built. For children written where HTML is
 * (`<x-chart><circle r="3"></circle></x-chart>`) that their holder places
 * among its shapes (`<svg><slot /></svg>`).
 */
export declare function builtAsShapes(root: ParentNode): DocumentFragment;
