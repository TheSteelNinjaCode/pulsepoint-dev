type Properties = Record<string, unknown>;
/** The values written on one element, by the attribute names its author wrote. */
export declare function webProps(...pairs: unknown[]): Properties;
/** Hands `element` its values, once its class is defined; see `write`. */
export declare function bindWebElement(element: HTMLElement, props: Properties): void;
/**
 * Writes what waits for an element that is now in the page, and so
 * upgraded: a render that made its nodes apart from the page calls this
 * once it has put them there, so the element has its values in that render.
 */
export declare function flushUpgradedWebElements(): void;
/**
 * Only an opaque id crosses HTML, and only as far as the live element: once
 * the id has named the element it is taken off it, and the element is
 * remembered by it. A render that writes the same markup finds no attribute
 * and reaches the element through that memory. Commit after the body's
 * writes and event binding, including renders where the id stayed
 * identical but its value changed.
 */
export declare class WebComponentBindings {
    private readonly owner;
    private readonly values;
    private readonly elements;
    constructor(owner: string);
    private capture;
    begin(): (value: unknown) => string;
    commit(root: Element): void;
}
export {};
