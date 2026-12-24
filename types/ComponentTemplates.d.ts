import { type TreeNode } from "./ComponentTree.js";
/** The children a tag passes, as the component that places them holds them. */
export type OwnedChild = {
    ownerId: string;
    /** The children as nodes; each element that holds them renders a copy. */
    nodes: DocumentFragment;
    contextTag: string | null;
    /**
     * Names the children read from the component that places them, beside
     * their writer's scope: a render prop's parameters. Each is a prop of the
     * boundary hosting the template (`<slot row="{row}">` + `<template let="row">`).
     */
    lets?: string[];
    /** The variables they read from the row of the loop their tag is written in; see RowRead. */
    row?: RowRead;
    /**
     * Children of another writer standing among these, by the comment that
     * marks each: what a component above was given and passes on
     * (`<x-inner><h3>{title}</h3><slot /></x-inner>`). Each is rendered in its
     * own writer's scope.
     */
    passThrough?: Map<string, OwnedChild>;
};
/**
 * Names children of a tag written in a loop read from the row, which the
 * tag's element holds: `site` is the tag's. What the tag passes is then the
 * same for every row, and only the row differs.
 */
export type RowRead = {
    site: string;
    names: string[];
};
export interface ComponentDefinition {
    plan?: [string, ...number[]];
    values?: string[];
    /** The component's markup, as its author wrote it. */
    template: string;
    /** Tag name → definition key, for the tags this template may use. */
    imports?: Record<string, string>;
}
export interface AppDescription {
    registry?: string;
    params?: Record<string, string | string[]>;
    components: Record<string, ComponentDefinition>;
    /** The route on screen, outermost layout first and the page last. */
    route: Array<{
        component: string;
    }>;
    /** The app's `loading.html` files, each with the path of its folder (`/users/[id]`). */
    loading?: Array<{
        path: string;
        markup: string;
    }>;
}
/** Marks the inert `<script type="application/json">` holding an app. */
export declare const APP_SCRIPT_ATTR = "pp-app";
/** The tag that renders the component its `is` prop names. */
export declare const DYNAMIC_TAG = "x-dynamic";
/**
 * The children every tag written by the component at `base` passes. Their
 * elements compile them in that component's scope, so what the scope must
 * hold for them is asked of these trees as it is of the component's own body.
 */
export declare const childrenWrittenBy: (base: string) => readonly DocumentFragment[];
/** Children an element holds for one slot. */
export interface Given {
    ownerId: string;
    nodes: DocumentFragment;
    /** Names the children take from the `<slot>` that places them. */
    lets: string[];
    /** The variables they read from their tag's loop row. */
    row?: RowRead;
    /** What stands at each place in `nodes`: children of the writer's, passed on. */
    passed?: Map<string, {
        given: Given;
        context: string | undefined;
    }>;
    /** The record a component renders them from, by the element they stand in. */
    owned?: Map<string | null, OwnedChild>;
    /** The same children built as SVG's elements, for a holder that places them among its shapes; see `amongShapes`. */
    shapes?: Given;
}
/** A run of children placed in an element, and the comment standing where they go. */
export interface Placed {
    at: Comment;
    child: OwnedChild;
}
/**
 * The props that say a slot is filled (`pp.props.title`, `pp.props.children`)
 * and are not true for `host`: its tag passes on what its writer was given
 * for them (`<x-base><slot name="title" slot="title" /></x-base>`), and this
 * writer was given nothing. `undefined` for none.
 */
export declare function unfilledSlotProps(host: Element): readonly string[] | undefined;
/**
 * A boundary this module filled is gone. What was prepared for an element the
 * page created itself goes with it; a site written in a template serves every
 * instance mounted there, and stays until the page does.
 */
export declare function releaseBoundary(element: Element): void;
/** Sites waiting to be mounted from; for tests. */
export declare const siteCount: () => number;
/** Notes the tags each definition is imported under: what its scoped styles reach. */
export declare function setComponentTags(tags: ReadonlyMap<string, readonly string[]>): void;
/**
 * The page's definitions. Each in `kept`, those of the layouts a navigation
 * keeps mounted, stays the one they were mounted from.
 */
export declare function registerComponents(components: Record<string, ComponentDefinition>, kept?: ReadonlySet<string>): void;
/** Whether two definitions are the same markup with the same imports. */
export declare function sameDefinition(a: ComponentDefinition, b: ComponentDefinition): boolean;
export declare function noteRouteFile(key: string, file: string): void;
/** The file of the component a tag site mounts, for a message: `src/components/Card.html`. */
export declare function fileOfSite(id: string): string | null;
/** An element the page created is a component: it mounts from `key`. */
export declare function registerStandaloneSite(id: string, key: string): void;
/**
 * The definition tree an element was last filled from by `fillBoundary`,
 * which every element filled from it holds a copy of, as an identity that
 * tag sites building the same tree share: what is derived from that copy is
 * derived once for it. `undefined` for one filled otherwise.
 */
export declare const definitionOf: (root: Element) => object | undefined;
/**
 * Fill a boundary from what its site names, as it mounts: `root` leaves with
 * the definition's markup. The children the tag passes are not in it. They
 * are returned, each with the comment standing where a `<slot>` places it,
 * for the component to render there. A boundary no site was written for is
 * left as it is.
 *
 * `id` is the id the boundary's tag was written with, which every instance
 * mounted from that tag shares; `parentId` is the component around this one.
 */
export declare function fillBoundary(root: Element, host: Element, id: string, parentId: TreeNode | null): Placed[];
/** Forgets the route on screen and the parse kept for it (tests). */
export declare function resetAppDescription(): void;
/** The description of the page on screen, the definitions of its route's own elements among its components. */
export declare function installedApp(): AppDescription | null;
/**
 * The markup of the `loading.html` that covers `pathname`: the one of the
 * deepest folder whose path it falls under, a static segment before a
 * dynamic one; `null` where none does.
 */
export declare function loadingFor(pathname: string): string | null;
/**
 * The files of the route on screen, outermost layout first and the page
 * last, as the description the server sent names them.
 */
export declare function activeRouteFiles(): readonly string[];
/**
 * The app description `root` holds, or `null`. A navigation reads the next
 * page's before showing it; the parse is kept for the mount that follows.
 */
export declare function describeApp(root: ParentNode): AppDescription | null;
/** Whether `root` holds a server-rendered HTML range (`<!--pp-ssr-->…<!--/pp-ssr-->`). */
export declare function hasSsrMarkup(root: ParentNode): boolean;
/** Install one app description. The outer element connects its entire tree. */
export declare function instantiateApps(root: ParentNode, prepare: (app: AppDescription) => HTMLElement): void;
/**
 * Puts the page `app` describes in place of the one on screen, whose route
 * shares its first entries with it: `mount` mounts the rest where the
 * deepest shared layout places it, and is false, having changed nothing,
 * when it cannot.
 */
export declare function continueApp(app: AppDescription, mount: (app: AppDescription) => boolean): boolean;
