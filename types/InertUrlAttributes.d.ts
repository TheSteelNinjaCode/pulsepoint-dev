/**
 * Keeps unevaluated `{...}` URL attributes from reaching the browser's
 * resource machinery.
 *
 * An element mounts from a copy of its definition's nodes, adopted into the
 * page's document before its first render writes the evaluated values. An
 * `<img>` of that document parses `srcset` and fetches `src` at the next
 * microtask, connected or not: `<img srcset="{a ? '' : b}">` logs "Failed
 * parsing 'srcset' attribute value" and a raw `src`/`poster` requests the
 * binding's text. A first render in the same task wins that race; parking
 * keeps a render that does not (deferred, or one that fails) from losing it.
 *
 * So a definition's nodes hold such attributes parked under a prefixed name
 * the browser ignores (the same idea as `neutralizeComponentScripts`). A
 * component's plan is compiled from a copy with the real names
 * (`restoreParkedAttributes`), the parked copies are dropped from its own
 * elements (`clearParkedUrlAttributes`), and its first render then writes
 * the evaluated real attributes.
 */
export declare const INERT_URL_ATTR_PREFIX = "pp-inert-";
export declare function parkInertUrlAttributes(root: DocumentFragment | Element): void;
/** Parks one element's raw `{...}` URL attributes (not its descendants'). */
export declare function parkElementUrlAttributes(el: Element): void;
/** Renames parked attributes back on a copy of parked markup, template contents included. */
export declare function restoreParkedAttributes(root: ParentNode): void;
/** Whether an attribute of an element under `root` is parked under its inert name, template contents included. */
export declare function holdsParkedUrl(root: ParentNode): boolean;
/**
 * Removes parked attributes from the elements a boundary renders itself. The
 * captured template already holds their values, and the render writes the
 * evaluated real attribute. Elements INSIDE a nested boundary keep theirs:
 * that boundary captures its own template from the live DOM when it mounts.
 * (A nested boundary's root attributes belong to this scope and are cleared.)
 */
export declare function clearParkedUrlAttributes(host: Element, isNestedBoundary: (el: Element) => boolean): void;
