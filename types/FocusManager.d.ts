export type FocusSnapshot = {
    element: HTMLElement | null;
    index: number;
    selectionStart: number | null;
    selectionEnd: number | null;
    /** The selection in a focused `contenteditable`, as text offsets. */
    editable?: {
        start: number;
        end: number;
    };
} | null;
export declare class FocusManager {
    private readonly getRoot;
    constructor(getRoot: () => HTMLElement | SVGElement);
    save(managedInputs: HTMLElement[]): FocusSnapshot;
    restore(snapshot: FocusSnapshot, managedInputs: HTMLElement[]): void;
    private restoreEditable;
    private getTextSelectionState;
}
