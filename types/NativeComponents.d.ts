import { type AppDescription } from "./ComponentTemplates.js";
/** The element the page of the route on screen is, or `null`. */
export declare function pageElement(): HTMLElement | null;
/**
 * The route entries the page `next` describes shares with the one on
 * screen, from its root layout down: the same file at the same place,
 * written the same, its route element placing the same tag, with the same
 * definitions under it. Those stay mounted through a navigation; the page
 * never does. `keys` gets the definitions they mount from.
 */
export declare function sharedRouteEntries(next: AppDescription, keys?: Set<string>): number;
/**
 * A navigation keeps the route's first `kept` entries mounted, and mounts
 * the rest of the route `app` describes in the element the deepest kept
 * layout places its page at. False, having changed nothing, when that
 * layout is not on the page.
 */
export declare function continueRoute(app: AppDescription, kept: number, keys: ReadonlySet<string>): boolean;
/**
 * The page the route element `element` shows is on its way: its component
 * goes, and the element is no component until the navigation mounts the
 * next one there (`continueRoute`) or replaces the route.
 */
export declare function awaitPage(element: HTMLElement): void;
/**
 * Which file of a route of `length` entries wrote `element`: the index in
 * the route of the layout whose markup holds it, `Infinity` inside the
 * page, `-1` in the document around the route. Read from the route's own
 * elements, the nearest one around `element`.
 */
export declare function routeIndexOf(element: Element, length: number): number;
export declare function registerNativeComponents(app: AppDescription): HTMLElement;
