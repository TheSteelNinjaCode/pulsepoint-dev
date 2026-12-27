export declare function isDateLikeInput(input: HTMLInputElement): boolean;
export declare function supportsTextSelection(element: HTMLElement): element is HTMLInputElement | HTMLTextAreaElement;
/**
 * Whether writing `nextValue` would change what a controlled input shows. A
 * number input compares by numeric value, like React's loose
 * `node.value != value`: "1.0", "01" and "1e3" are the user's own spelling of
 * a state of 1, 1 and 1000, and rewriting them mid-typing eats the keystroke.
 */
export declare function controlledInputValueDiffers(input: HTMLInputElement, nextValue: string): boolean;
export declare function isValueEditingControl(element: HTMLElement): boolean;
/** A checkbox, a radio or a `<select>`: one gesture on it is several events. */
export type ChoiceControl = HTMLInputElement | HTMLSelectElement;
export declare function isChoiceControl(target: EventTarget | null): target is ChoiceControl;
/**
 * Leave a choice control as the user put it until every handler of the
 * gesture has read it. The browser changes the control first and then fires
 * `click`, `input` and `change` in one task, and runs microtasks between
 * any two handlers when the gesture is a real one: a render there, or a
 * restore, would put the old state back before the `change` handler reads
 * the new one. The gesture ends once `change` has reached the window, or
 * with the task when there is none (a refused click) or it was stopped.
 */
export declare function holdControl(control: ChoiceControl): void;
/**
 * Select what `value` names in a controlled `<select>`: one option by its
 * value, or, in a `multiple` select, every option whose value is in the array.
 *
 * A select's `value` attribute does nothing — the browser reads only the
 * options' selectedness — so every lane that controls a select ends here.
 */
export declare function applyControlledSelectValue(select: HTMLSelectElement, value: any): void;
/**
 * A `value` binding a parent wrote on a nested boundary whose root is a
 * `<select>` — `<x-select value="{filter}">`, where the component's root
 * is the select and its options are children it renders later. Applying it
 * now covers a select whose options are already there; the planned body
 * writes it again once its options exist (`rewritePlannedSelects`).
 *
 * Without this the binding was only a `value` attribute, which selects
 * nothing: an option inserted already selected (as a looped option is) took
 * the selection instead, so the select showed its last looped option while
 * the state named another.
 */
export declare function commitBoundSelectValue(select: HTMLSelectElement, value: any): void;
/**
 * Drive a checkbox or radio from state, property included. The `checked`
 * attribute only seeds `defaultChecked`; after parse the property moves on
 * its own (a click changes it and leaves the attribute), and the property is
 * what the browser paints. Written in both directions.
 */
export declare function applyControlledChecked(input: HTMLInputElement, nextChecked: boolean): void;
/**
 * Write a controlled input's value as its state says, keeping what the user
 * is doing: a focused date-like input takes the value when it is left (a
 * partial date is no value yet), and a text input the user is editing keeps
 * its caret for the render the edit itself caused.
 */
export declare function applyControlledInputValue(input: HTMLInputElement, value: any): void;
/** What a planned body writes on a form control: one of its properties, never an attribute. */
export type FormControlProperty = "value" | "checked";
/**
 * After an edit has settled (the renders it caused are done), the field
 * shows its binding's value again if it shows something else: a handler
 * that rejected the character (`setX(digitsOnly)`) left the state as it was,
 * so nothing rendered, and the render that did run skipped the field while
 * the edit was the user's. A control no binding writes is left alone.
 */
export declare function restoreBoundValue(element: Element): void;
/**
 * After a change has settled, the control it was made in shows its
 * binding's value again if it shows something else: its text, its checked
 * state or its selected options. Called for the control an `input` or
 * `change` came from, whichever element's handler heard it, and for a
 * choice control when its gesture ends (`holdControl`).
 */
export declare function restoreBoundControl(control: Element): void;
/**
 * After a click on a checkbox or radio has settled, it shows its binding's
 * value again if it shows something else: a handler that did not take the
 * click left the state as it was, so nothing rendered. A click on a radio
 * also unchecked another of its group, so every radio of the group a binding
 * writes shows its own again. A control no binding writes is left alone.
 */
export declare function restoreBoundChecked(element: Element): void;
/**
 * A planned body's write of a form control's `value` or `checked`: the
 * property is what the browser shows, so that is what is written, whenever
 * it differs from the value. The attribute the author wrote is the binding,
 * not a value: it is taken off the element the first time. A plain
 * `value="text"` is never written here; it is HTML's own default.
 */
export declare function writeFormControl(element: Element, property: FormControlProperty, value: any): void;
