export declare function withServerNodes(nodes: ChildNode[], connect: () => void): void;
export declare function adoptMarkup(key: string, host: Element, template: DocumentFragment): DocumentFragment | undefined;
export declare function cancelDeferred(host: HTMLElement): void;
export declare function deferProjection(host: HTMLElement, mount: () => void): boolean;
