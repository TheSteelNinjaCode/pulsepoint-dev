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

export const INERT_URL_ATTR_PREFIX = "pp-inert-";

/** Attributes the browser parses or fetches as soon as they are set. */
const URL_ATTRS = ["src", "srcset", "sizes", "imagesrcset", "imagesizes", "poster"];

const PARK_SELECTOR = URL_ATTRS.map((name) => `[${name}*="{"]`).join(",");

export function parkInertUrlAttributes(root: DocumentFragment | Element): void {
  root.querySelectorAll(PARK_SELECTOR).forEach(parkElementUrlAttributes);
}

/**
 * Whether this page ever parked a URL: only the runtime writes the inert
 * names, so a page that parked none has none to look for.
 */
let parkedAny = false;

/** Parks one element's raw `{...}` URL attributes (not its descendants'). */
export function parkElementUrlAttributes(el: Element): void {
  for (const name of URL_ATTRS) {
    const value = el.getAttribute(name);
    if (value === null || !value.includes("{")) continue;

    el.setAttribute(INERT_URL_ATTR_PREFIX + name, value);
    el.removeAttribute(name);
    parkedAny = true;
  }
}

/** Renames parked attributes back on a copy of parked markup, template contents included. */
export function restoreParkedAttributes(root: ParentNode): void {
  for (let element = root.firstElementChild; element !== null; element = element.nextElementSibling) {
    for (const name of URL_ATTRS) {
      const value = element.getAttribute(INERT_URL_ATTR_PREFIX + name);
      if (value === null) continue;
      element.removeAttribute(INERT_URL_ATTR_PREFIX + name);
      element.setAttribute(name, value);
    }
    restoreParkedAttributes(element instanceof HTMLTemplateElement ? element.content : element);
  }
}

const PARKED_SELECTOR = URL_ATTRS.map((name) => `[${INERT_URL_ATTR_PREFIX}${name}]`).join(",");

/** Whether an attribute of an element under `root` is parked under its inert name, template contents included. */
export function holdsParkedUrl(root: ParentNode): boolean {
  if (!parkedAny) return false;
  if (root.querySelector(PARKED_SELECTOR) !== null) return true;
  for (const template of root.querySelectorAll("template")) {
    if (template instanceof HTMLTemplateElement && holdsParkedUrl(template.content)) return true;
  }
  return false;
}

/**
 * Removes parked attributes from the elements a boundary renders itself. The
 * captured template already holds their values, and the render writes the
 * evaluated real attribute. Elements INSIDE a nested boundary keep theirs:
 * that boundary captures its own template from the live DOM when it mounts.
 * (A nested boundary's root attributes belong to this scope and are cleared.)
 */
export function clearParkedUrlAttributes(
  host: Element,
  isNestedBoundary: (el: Element) => boolean,
): void {
  host.querySelectorAll(PARKED_SELECTOR).forEach((el) => {
    for (
      let ancestor = el.parentElement;
      ancestor !== null && ancestor !== host;
      ancestor = ancestor.parentElement
    ) {
      if (isNestedBoundary(ancestor)) return;
    }
    for (const name of URL_ATTRS) el.removeAttribute(INERT_URL_ATTR_PREFIX + name);
  });
}
