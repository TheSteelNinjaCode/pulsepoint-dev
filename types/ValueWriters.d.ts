/**
 * How a render writes a value into a node it holds: a text node's runs,
 * an attribute, a spread, a child that is a list. Body plans, loop rows and
 * children use these once they hold their nodes (`applyRowValuePatch`), and
 * each value is checked before it is written (`planWrites`): one that is no
 * renderable child is reported (`reportUnrendered`) and written as nothing.
 */
import type { RowPlanSlot } from "./TemplateCompiler.js";
/** A row plan with its per-value slot mapping resolved once. */
export type PreparedRowPlan = {
    key: number;
    slots: RowPlanSlot[];
    size: number;
    /** value index -> bitmask of slots that read it (plans cap at 30 slots) */
    slotBitsByValue: number[];
    /** Bitmask of slots that target a nested boundary's attribute. */
    boundarySlotMask: number;
    /**
     * Value indices feeding boundary attributes, which must stay primitive on
     * EVERY render — an object value keeps the raw capture-based binding on the
     * live attribute, and the value lane never re-mints loop captures.
     */
    boundaryValueIndices: number[];
    /**
     * Bitmask of the form-control slots, written on every render whatever
     * changed: a controlled control shows its state, also after the user
     * moved it and the state did not follow.
     */
    controlMask?: number;
    /** What each value may be for the plan to write it; see `valueModesOf`. */
    modes?: Uint8Array;
};
/**
 * Reports each entry of a value written as text that is omitted (an object,
 * a function or a symbol), with the binding it came from.
 */
export declare function reportUnrendered(value: any, component: string, expression: string): void;
/** A value the plan writes only when it is a primitive: a key, an attribute of a component's tag. */
export declare const VALUE_PRIMITIVE = 0;
/**
 * A value the plan writes whatever it is: a part of a mixed attribute (as
 * text), a boolean attribute (an object is true), a form control's property,
 * a spread.
 */
export declare const VALUE_ANY = 1;
/**
 * A value the plan writes whatever it is, as a child: text or a whole
 * attribute, where an entry that is no primitive is omitted and reported.
 */
export declare const VALUE_CHILD = 2;
/**
 * What each value may be for the plan to write it: the strictest mode of
 * the slots that read it. A value no slot reads (a key) is a primitive.
 */
export declare function valueModesOf(slots: readonly RowPlanSlot[], size: number): Uint8Array;
/** Whether the plan writes `value` where its mode says what it may be. */
export declare function planWrites(value: any, mode: number | undefined): boolean;
/**
 * The bit of the changed-slot mask that slot `index` answers to. A plan of
 * more than 30 slots shares bits among them: a slot is then also written
 * when another one of its bit changed, which writes the value it shows.
 */
export declare const slotBit: (index: number) => number;
/**
 * Writes a spread, `<span {...rest}>`: one attribute per entry. Nullish entries,
 * handlers and names no attribute can have write nothing, nor does a name
 * written beside the spread (`own`), which keeps its own value. An entry
 * the last spread wrote and this one has not is removed.
 */
export declare function writeSpread(el: Element, object: any, own: readonly string[]): void;
/** Writes one run of text among other children: its own Text node's `data`. */
export declare function writeTextRun(node: Text, parts: (string | number)[], values: any[], base?: number): void;
/**
 * Takes the text of each `value` and `checked` binding off its control,
 * before anything is written on it. A control is written last, and a
 * `type="{kind}"` written before it makes the browser read what `value`
 * holds: the binding's own text, which it logs as no number or date.
 */
export declare function takeControlBindings(slots: readonly RowPlanSlot[], elementOf: (index: number) => Node | null): void;
/**
 * Apply one row's changed values to its live root. Returns false when the
 * row's structure no longer matches the plan, which the caller treats exactly
 * like a failed liveness check.
 */
export declare function applyRowValuePatch(root: Element | readonly Element[], plan: PreparedRowPlan, values: any[], changedSlots: number, base?: number, 
/** Each slot's element, when the caller has just found them where the paths lead. */
found?: readonly (Element | null)[]): boolean;
/** The name of one row's captures and the ids built from it, by ordinal. */
export type LoopRowCaptureName = {
    name: string;
    ids: string[];
};
