/** The elements of the components a body holds. */
export type TraversalCache = {
    childBoundaries: HTMLElement[];
};
/** Stateless root/element probe; does not require a traversal cache manager. */
export declare function hasNativeEventAttributes(el: Element): boolean;
export declare class TraversalManager {
    private readonly getRoot;
    private cache;
    constructor(getRoot: () => HTMLElement | SVGElement);
    invalidate(): void;
    getCache(): TraversalCache;
    collectEventElements(root: Element, target: Set<HTMLElement>): void;
    isManagedEventElement(element: HTMLElement): boolean;
    private isElementOwnedByTree;
}
