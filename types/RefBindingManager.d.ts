export type RefBinding = {
    element: Element;
    value: any;
    cleanup?: (() => void) | undefined;
};
export type RefBindingKind = "captured" | "plain";
export declare class RefBindingManager {
    private readonly componentId;
    private bindingSeq;
    private activeBindings;
    constructor(componentId: string);
    hasActiveBindings(): boolean;
    ensureBindingId(element: Element, kind: RefBindingKind): string;
    commit(nextBindings: Map<string, RefBinding>): void;
    clearAll(): void;
    private attachValue;
    private detachValue;
    private updateValue;
}
