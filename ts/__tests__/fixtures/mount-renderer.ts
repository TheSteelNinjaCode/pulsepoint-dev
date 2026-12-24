import { Component } from "../../Component.js";
import {
  componentsMarkedIn,
  boundaryIdOf,
  closestBoundary,
  isBoundaryElement,
  isNativeBoundary,
  prepareNativeTree,
  setBoundaryIdOf,
  siteOf,
  type BoundaryElement,
  stateOf
} from "../../ComponentBoundary.js";
import type { ScopeBundle } from "../../utils.js";

/**
 * The boundaries under `root` with no boundary above them. The runtime has
 * no such scan: a page is its route's components, each an element that
 * mounts itself. Only these fixtures start from markup written by hand.
 */
export function topLevelBoundaries(root: ParentNode): BoundaryElement[] {
  return (componentsMarkedIn(root) as BoundaryElement[]).filter(
    (el) => !(el.parentElement && closestBoundary(el.parentElement)),
  );
}

/** One instance id per top-level boundary: a repeated id keeps the first, later ones are `<id>__ppt<n>`. */
function distinctTopLevelBoundaries(boundaries: BoundaryElement[]): BoundaryElement[] {
  const seen = new Map<string, number>();
  for (const element of boundaries) {
    const id = boundaryIdOf(element);
    if (!id) continue;
    const occurrence = (seen.get(id) ?? 0) + 1;
    seen.set(id, occurrence);
    if (occurrence === 1) continue;
    stateOf(element).baseId ??= id;
    setBoundaryIdOf(element, `${id}__ppt${occurrence}`);
  }
  return boundaries;
}

/**
 * Mounts markup written by hand the way a rendered component is mounted: the
 * element keeps its identity and its body off the DOM (`prepareNativeTree`),
 * as every element a component renders does. The element is prepared in a
 * fragment of its own so nothing beside it is touched.
 */
export function mountComponent(el: HTMLElement | SVGElement, parent?: ScopeBundle): Component {
  const written = siteOf(el);
  if (!isNativeBoundary(el) && written !== null) {
    const at = el.parentNode ? document.createComment("") : null;
    if (at) el.replaceWith(at);
    const holder = document.createDocumentFragment();
    holder.appendChild(el);
    prepareNativeTree(holder, written);
    if (at) at.replaceWith(el);
    else holder.removeChild(el);
  }
  return new Component(el as HTMLElement, parent);
}

/**
 * The component elements under `root`, in document order: a live element
 * carries no marker, so they are found by what they are. `prefix` keeps
 * those whose id starts with it.
 */
export function componentEls(root: ParentNode = document, prefix = ""): HTMLElement[] {
  return (Array.from(root.querySelectorAll("*")) as HTMLElement[]).filter(
    (el) => isBoundaryElement(el) && (boundaryIdOf(el) ?? "").startsWith(prefix),
  );
}

/** The element of the component with exactly this id, or null. */
export function componentEl(id: string, root: ParentNode = document): HTMLElement | null {
  return componentEls(root, id).find((el) => boundaryIdOf(el) === id) ?? null;
}

/** The component element at or above `el`. */
export function componentElOf(el: Element | null): HTMLElement | null {
  return el && (closestBoundary(el) as HTMLElement | null);
}

export { boundaryIdOf as componentIdOf };

// Low-level renderer fixtures start at the intermediate template stage.
// Application tests go through the browser registry and pp-app instead.
export function mountRenderer(): void {
  distinctTopLevelBoundaries(topLevelBoundaries(document)).forEach(el => {
    mountComponent(el as HTMLElement);
  });
}
