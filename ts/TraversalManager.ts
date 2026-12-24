import { isBoundaryElement } from "./ComponentBoundary.js";
import { isNativeEventAttributeName } from "./utils.js";

/** The elements of the components a body holds. */
export type TraversalCache = {
  childBoundaries: HTMLElement[];
};

/** Stateless root/element probe; does not require a traversal cache manager. */
export function hasNativeEventAttributes(el: Element): boolean {
  // `el.attributes[i]` walks a live NamedNodeMap, which materializes an Attr
  // wrapper per index. `getAttributeNames()` returns a plain string array and
  // is materially cheaper.
  const names = el.getAttributeNames();
  for (let i = 0; i < names.length; i++) {
    if (isNativeEventAttributeName(names[i], el)) {
      return true;
    }
  }
  return false;
}

export class TraversalManager {
  private cache: TraversalCache | null = null;

  constructor(private readonly getRoot: () => HTMLElement | SVGElement) {}

  invalidate(): void {
    this.cache = null;
  }

  getCache(): TraversalCache {
    if (this.cache) {
      return this.cache;
    }

    const root = this.getRoot();
    const childBoundaries: HTMLElement[] = [];
    const stack: Element[] = [];

    const pushSubtree = (subtreeRoot: Element, includeRoot: boolean): void => {
      if (includeRoot) {
        stack.push(subtreeRoot);
        return;
      }

      for (
        let child = subtreeRoot.lastElementChild;
        child;
        child = child.previousElementSibling
      ) {
        stack.push(child);
      }
    };

    pushSubtree(root, true);

    while (stack.length > 0) {
      const current = stack.pop()!;

      if (current !== root && isBoundaryElement(current)) {
        childBoundaries.push(current as HTMLElement);
        continue;
      }

      for (
        let child = current.lastElementChild;
        child;
        child = child.previousElementSibling
      ) {
        stack.push(child);
      }
    }

    this.cache = { childBoundaries };

    return this.cache;
  }

  collectEventElements(root: Element, target: Set<HTMLElement>): void {
    const ownedRoot = this.getRoot();
    if (hasNativeEventAttributes(root)) {
      target.add(root as HTMLElement);
    }
    if (root !== ownedRoot && isBoundaryElement(root)) {
      return;
    }

    for (
      let child = root.firstElementChild;
      child;
      child = child.nextElementSibling
    ) {
      this.collectEventElements(child, target);
    }
  }

  isManagedEventElement(element: HTMLElement): boolean {
    return this.isElementOwnedByTree(element, this.getRoot());
  }

  private isElementOwnedByTree(
    element: HTMLElement,
    treeRoot: Element,
  ): boolean {
    if (element === treeRoot) {
      return true;
    }

    if (!treeRoot.contains(element)) {
      return false;
    }

    let current: Element | null = element;
    let isStartingElement = true;
    while (current && current !== treeRoot) {
      if (!isStartingElement && isBoundaryElement(current)) {
        return false;
      }

      current = current.parentElement;
      isStartingElement = false;
    }

    return current === treeRoot;
  }
}
