import { stateOf } from "./ComponentBoundary.js";

const DATE_LIKE_INPUT_TYPES = new Set([
  "date",
  "datetime-local",
  "month",
  "time",
  "week",
]);

const TEXT_SELECTION_INPUT_TYPES = new Set([
  "text",
  "search",
  "url",
  "tel",
  "password",
]);

const VALUE_EDIT_INPUT_TYPES = new Set([
  "email",
  "number",
  "password",
  "search",
  "tel",
  "text",
  "url",
]);

export function isDateLikeInput(input: HTMLInputElement): boolean {
  return DATE_LIKE_INPUT_TYPES.has(input.type);
}

export function supportsTextSelection(
  element: HTMLElement,
): element is HTMLInputElement | HTMLTextAreaElement {
  if (element instanceof HTMLTextAreaElement) {
    return true;
  }

  return (
    element instanceof HTMLInputElement &&
    TEXT_SELECTION_INPUT_TYPES.has(element.type)
  );
}

/**
 * Whether writing `nextValue` would change what a controlled input shows. A
 * number input compares by numeric value, like React's loose
 * `node.value != value`: "1.0", "01" and "1e3" are the user's own spelling of
 * a state of 1, 1 and 1000, and rewriting them mid-typing eats the keystroke.
 */
export function controlledInputValueDiffers(
  input: HTMLInputElement,
  nextValue: string,
): boolean {
  const currentValue = input.value;
  if (currentValue === nextValue) return false;
  if (input.type !== "number" || currentValue === "" || nextValue === "") {
    return true;
  }

  return Number(currentValue) !== Number(nextValue);
}

export function isValueEditingControl(element: HTMLElement): boolean {
  if (element instanceof HTMLTextAreaElement) {
    return true;
  }

  return (
    element instanceof HTMLInputElement && VALUE_EDIT_INPUT_TYPES.has(element.type)
  );
}

/** A checkbox, a radio or a `<select>`: one gesture on it is several events. */
export type ChoiceControl = HTMLInputElement | HTMLSelectElement;

export function isChoiceControl(target: EventTarget | null): target is ChoiceControl {
  return (
    target instanceof HTMLSelectElement ||
    (target instanceof HTMLInputElement && (target.type === "checkbox" || target.type === "radio"))
  );
}

/** The choice controls a gesture is still changing, each with that gesture. */
const held = new Map<Element, object>();
/** What was to be written on a held control, or on a radio of its group. */
const waiting = new Map<ChoiceControl, unknown>();
/** The windows whose `change` events end a gesture; see `holdControl`. */
const settledBy = new WeakSet<Window>();

/**
 * Leave a choice control as the user put it until every handler of the
 * gesture has read it. The browser changes the control first and then fires
 * `click`, `input` and `change` in one task, and runs microtasks between
 * any two handlers when the gesture is a real one: a render there, or a
 * restore, would put the old state back before the `change` handler reads
 * the new one. The gesture ends once `change` has reached the window, or
 * with the task when there is none (a refused click) or it was stopped.
 */
export function holdControl(control: ChoiceControl): void {
  if (held.has(control)) return;
  const gesture = {};
  held.set(control, gesture);
  const view = control.ownerDocument.defaultView;
  if (view !== null && !settledBy.has(view)) {
    settledBy.add(view);
    view.addEventListener("change", ({ target }) => {
      if (!isChoiceControl(target)) return;
      const ending = held.get(target);
      if (ending) queueMicrotask(() => releaseControl(target, ending));
    });
  }
  setTimeout(() => releaseControl(control, gesture));
}

/** The gesture is over: write what waited, and show what the bindings say. */
function releaseControl(control: ChoiceControl, gesture: object): void {
  if (held.get(control) !== gesture) return;
  held.delete(control);
  const writes = Array.from(waiting).filter(([element]) => !isHeld(element));
  for (const [element] of writes) waiting.delete(element);
  for (const [element, value] of writes) {
    if (element instanceof HTMLSelectElement) applyControlledSelectValue(element, value);
    else if (!value) applyControlledChecked(element, false);
  }
  // Unchecked first: checking one radio is what unchecks the rest.
  for (const [element, value] of writes) {
    if (value && element instanceof HTMLInputElement) applyControlledChecked(element, true);
  }
  restoreBoundControl(control);
}

/** Whether a gesture is changing this control, or another radio of its group. */
function isHeld(control: Element): boolean {
  if (held.size === 0) return false;
  if (held.has(control)) return true;
  if (!(control instanceof HTMLInputElement) || control.type !== "radio" || control.name === "") return false;
  for (const other of held.keys()) {
    if (
      other instanceof HTMLInputElement &&
      other.type === "radio" &&
      other.name === control.name &&
      other.form === control.form &&
      other.getRootNode() === control.getRootNode()
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Select what `value` names in a controlled `<select>`: one option by its
 * value, or, in a `multiple` select, every option whose value is in the array.
 *
 * A select's `value` attribute does nothing — the browser reads only the
 * options' selectedness — so every lane that controls a select ends here.
 */
export function applyControlledSelectValue(
  select: HTMLSelectElement,
  value: any,
): void {
  if (isHeld(select)) {
    waiting.set(select, value);
    return;
  }
  if (select.multiple) {
    const nextValues = new Set(
      value == null
        ? []
        : (Array.isArray(value) ? value : [value])
            .filter((entry) => entry != null)
            .map((entry) => String(entry)),
    );

    for (let i = 0; i < select.options.length; i++) {
      const option = select.options[i];
      const shouldSelect = nextValues.has(option.value);

      if (option.selected !== shouldSelect) {
        option.selected = shouldSelect;
      }
    }

    return;
  }

  const nextValue = value == null ? "" : String(value);
  if (select.value !== nextValue) {
    select.value = nextValue;
  }
}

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
export function commitBoundSelectValue(
  select: HTMLSelectElement,
  value: any,
): void {
  if (value === undefined) return;
  applyControlledSelectValue(select, value);
}

/**
 * Drive a checkbox or radio from state, property included. The `checked`
 * attribute only seeds `defaultChecked`; after parse the property moves on
 * its own (a click changes it and leaves the attribute), and the property is
 * what the browser paints. Written in both directions.
 */
export function applyControlledChecked(
  input: HTMLInputElement,
  nextChecked: boolean,
): void {
  if (isHeld(input)) {
    waiting.set(input, nextChecked);
    return;
  }
  if (input.checked !== nextChecked) {
    input.checked = nextChecked;
  }
}

/**
 * Write a controlled input's value as its state says, keeping what the user
 * is doing: a focused date-like input takes the value when it is left (a
 * partial date is no value yet), and a text input the user is editing keeps
 * its caret for the render the edit itself caused.
 */
export function applyControlledInputValue(input: HTMLInputElement, value: any): void {
  const nextValue = value == null ? "" : String(value);
  const state = stateOf(input);

  if (document.activeElement === input && isDateLikeInput(input) && input.value !== nextValue) {
    state.deferredValue = value;
    if (state.deferredBlurHandler) return;
    const applyDeferredValue = () => {
      const deferredValue = state.deferredValue;
      delete state.deferredValue;
      delete state.deferredBlurHandler;
      if (!input.isConnected) return;
      const deferred = deferredValue == null ? "" : String(deferredValue);
      if (input.value !== deferred) input.value = deferred;
    };
    state.deferredBlurHandler = applyDeferredValue;
    input.addEventListener("blur", applyDeferredValue, { once: true });
    return;
  }

  if (
    document.activeElement === input &&
    state.preserveSelection &&
    supportsTextSelection(input) &&
    input.value !== nextValue
  ) {
    return;
  }

  if (controlledInputValueDiffers(input, nextValue)) input.value = nextValue;
}

/** What a planned body writes on a form control: one of its properties, never an attribute. */
export type FormControlProperty = "value" | "checked";

/**
 * The value each `value` binding of a text control last wrote, held for
 * `restoreBoundValue`. Private state, never a property of the element.
 */
const boundValues = new WeakMap<Element, unknown>();

/**
 * After an edit has settled (the renders it caused are done), the field
 * shows its binding's value again if it shows something else: a handler
 * that rejected the character (`setX(digitsOnly)`) left the state as it was,
 * so nothing rendered, and the render that did run skipped the field while
 * the edit was the user's. A control no binding writes is left alone.
 */
export function restoreBoundValue(element: Element): void {
  if (!boundValues.has(element)) return;
  writeFormControl(element, "value", boundValues.get(element));
}

/** What each `value` binding of a `<select>` last wrote. */
const boundSelects = new WeakMap<Element, unknown>();

/**
 * After a change has settled, the control it was made in shows its
 * binding's value again if it shows something else: its text, its checked
 * state or its selected options. Called for the control an `input` or
 * `change` came from, whichever element's handler heard it, and for a
 * choice control when its gesture ends (`holdControl`).
 */
export function restoreBoundControl(control: Element): void {
  // A text field its own handler is following restores itself, once the
  // render its edit deferred is done.
  if (stateOf(control).preserveSelection) return;
  if (control instanceof HTMLSelectElement) {
    if (boundSelects.has(control)) applyControlledSelectValue(control, boundSelects.get(control));
    return;
  }
  restoreBoundChecked(control);
  restoreBoundValue(control);
}

/** The documents whose form resets are followed; see `followResets`. */
const followed = new WeakSet<Document>();

/**
 * A form reset puts every control back on HTML's defaults, also one a
 * binding writes: once the reset is done, each of those shows its binding's
 * value again. The reset itself happens after its event, so they are
 * written in the task after.
 */
function followResets(doc: Document): void {
  if (followed.has(doc)) return;
  followed.add(doc);
  doc.addEventListener("reset", (event) => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) return;
    setTimeout(() => {
      if (event.defaultPrevented) return;
      for (const control of Array.from(form.elements)) restoreBoundControl(control);
    });
  }, true);
}

/** What each `checked` binding of a checkbox or radio last wrote; see `restoreBoundChecked`. */
const boundChecked = new WeakMap<Element, boolean>();

/**
 * After a click on a checkbox or radio has settled, it shows its binding's
 * value again if it shows something else: a handler that did not take the
 * click left the state as it was, so nothing rendered. A click on a radio
 * also unchecked another of its group, so every radio of the group a binding
 * writes shows its own again. A control no binding writes is left alone.
 */
export function restoreBoundChecked(element: Element): void {
  if (!(element instanceof HTMLInputElement) || !boundChecked.has(element)) return;
  if (element.type !== "radio" || element.name === "") {
    applyControlledChecked(element, boundChecked.get(element)!);
    return;
  }
  const form = element.form;
  const around: Iterable<Element> =
    form !== null ? Array.from(form.elements) : Array.from((element.getRootNode() as ParentNode).querySelectorAll("input"));
  const group: HTMLInputElement[] = [];
  for (const other of around) {
    if (other instanceof HTMLInputElement && other.type === "radio" && other.name === element.name && other.form === form && boundChecked.has(other)) {
      group.push(other);
    }
  }
  // Unchecked first: checking one is what unchecks the rest.
  for (const radio of group) if (!boundChecked.get(radio)) applyControlledChecked(radio, false);
  for (const radio of group) if (boundChecked.get(radio)) applyControlledChecked(radio, true);
}

/**
 * A planned body's write of a form control's `value` or `checked`: the
 * property is what the browser shows, so that is what is written, whenever
 * it differs from the value. The attribute the author wrote is the binding,
 * not a value: it is taken off the element the first time. A plain
 * `value="text"` is never written here; it is HTML's own default.
 */
export function writeFormControl(element: Element, property: FormControlProperty, value: any): void {
  if (element.hasAttribute(property)) element.removeAttribute(property);
  followResets(element.ownerDocument);

  if (property === "checked") {
    // No value is no binding: the control is uncontrolled and shows what the user chose.
    if (value == null || !(element instanceof HTMLInputElement)) {
      boundChecked.delete(element);
      return;
    }
    boundChecked.set(element, Boolean(value));
    applyControlledChecked(element, Boolean(value));
    return;
  }

  // An undefined value is no value: the control is uncontrolled, as
  // `<input value={undefined}>` is in React, and shows what the user chose.
  if (value === undefined) {
    boundValues.delete(element);
    boundSelects.delete(element);
    return;
  }

  if (element instanceof HTMLSelectElement) {
    boundSelects.set(element, value);
    applyControlledSelectValue(element, value);
    return;
  }
  if (!(element instanceof HTMLInputElement) && !(element instanceof HTMLTextAreaElement)) return;
  boundValues.set(element, value);

  // A value written into the field the user is in keeps their caret where
  // it was, as far as the new text reaches.
  const keep = document.activeElement === element && supportsTextSelection(element) ? element : null;
  const start = keep?.selectionStart ?? null;
  const end = keep?.selectionEnd ?? null;
  const direction = keep?.selectionDirection ?? undefined;
  const before = element.value;

  if (element instanceof HTMLInputElement) {
    applyControlledInputValue(element, value);
  } else {
    const nextValue = value == null ? "" : String(value);
    if (element.value !== nextValue) element.value = nextValue;
  }

  if (keep !== null && start !== null && end !== null && element.value !== before) {
    const [from, to] = caretAfterRewrite(before, element.value, start, end);
    keep.setSelectionRange(from, to, direction);
  }
}

/**
 * Where the caret goes when the text the user is editing is written over.
 * With the text after it unchanged (a character the handler refused, one it
 * made upper case, a separator a formatter put before it) it stays as far
 * from the end as it was, so it stands after what was typed and before what
 * was already there. Else it stays as far from the start, as far as the new
 * text reaches.
 */
function caretAfterRewrite(before: string, after: string, start: number, end: number): [number, number] {
  const tail = before.slice(end);
  if (start === end && after.endsWith(tail)) {
    const at = after.length - tail.length;
    return [at, at];
  }
  return [Math.min(start, after.length), Math.min(end, after.length)];
}
