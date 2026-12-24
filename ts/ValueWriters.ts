/**
 * How a render writes a value into a node it holds: a text node's runs,
 * an attribute, a spread, a child that is a list. Body plans, loop rows and
 * children use these once they hold their nodes (`applyRowValuePatch`), and
 * each value is checked before it is written (`planWrites`): one that is no
 * renderable child is reported (`reportUnrendered`) and written as nothing.
 */

import { setTrustedAttribute } from "./TrustedTypes.js";
import type { RowPlanSlot } from "./TemplateCompiler.js";
import { bindWebElement } from "./WebComponentBindings.js";
import { failureDetail, whereIs } from "./FailureDetail.js";
import { applyControlledChecked, writeFormControl, type FormControlProperty } from "./FormControlPolicy.js";
import { BOOL_ATTRS, ELEMENT_SPREAD_ATTR } from "./constants.js";
import { clearMark } from "./TagMarks.js";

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
 * Serialization of one dynamic value with `__pp_render_value` semantics for the
 * primitives the value lane admits: booleans and nullish render as nothing,
 * everything else stringifies. The string is written as a text node's data,
 * so nothing in it is ever parsed as markup.
 */
function renderPrimitiveText(value: any): string {
  if (typeof value === "boolean" || value == null) return "";
  if (typeof value === "object" || typeof value === "function" || typeof value === "symbol") {
    return renderChildText(value);
  }
  return String(value);
}

/**
 * A value written as text, with `__pp_render_value` semantics: an array is
 * its entries in order, booleans and nullish are nothing, and an object, a
 * function or a symbol is omitted (`reportUnrendered` said so when it was
 * evaluated).
 */
function renderChildText(value: any): string {
  if (typeof value === "boolean" || value == null) return "";
  if (Array.isArray(value)) return value.map(renderChildText).join("");
  if (typeof value === "object" || typeof value === "function" || typeof value === "symbol") return "";
  return String(value);
}

/**
 * Reports each entry of a value written as text that is omitted (an object,
 * a function or a symbol), with the binding it came from.
 */
export function reportUnrendered(value: any, component: string, expression: string): void {
  if (value === null || (typeof value !== "object" && typeof value !== "function" && typeof value !== "symbol")) return;
  if (Array.isArray(value)) {
    for (const entry of value) reportUnrendered(entry, component, expression);
    return;
  }
  console.error(
    `[PP-ERROR] Invalid template child of type "${typeof value}" was omitted: {${expression}} in ${whereIs(component)}. Render a string, a number or a list of them: one field of it, or {JSON.stringify(value)}.`,
    value,
    failureDetail(component, undefined, expression),
  );
}

/** One value in a mixed attribute (`class="row {x}"`), with `__pp_attr_text` semantics. */
function renderAttrPart(value: any): string {
  if (typeof value === "boolean" || value == null) return "";
  if (Array.isArray(value)) return value.join("");
  return String(value);
}

/** A value the plan writes only when it is a primitive: a key, an attribute of a component's tag. */
export const VALUE_PRIMITIVE = 0;
/**
 * A value the plan writes whatever it is: a part of a mixed attribute (as
 * text), a boolean attribute (an object is true), a form control's property,
 * a spread.
 */
export const VALUE_ANY = 1;
/**
 * A value the plan writes whatever it is, as a child: text or a whole
 * attribute, where an entry that is no primitive is omitted and reported.
 */
export const VALUE_CHILD = 2;

/**
 * What each value may be for the plan to write it: the strictest mode of
 * the slots that read it. A value no slot reads (a key) is a primitive.
 */
export function valueModesOf(slots: readonly RowPlanSlot[], size: number): Uint8Array {
  const modes = new Uint8Array(size).fill(255);
  const read = (v: number, mode: number) => {
    if (mode < modes[v]) modes[v] = mode;
  };
  for (const slot of slots) {
    if (slot.kind === "spread" || slot.kind === "control" || slot.kind === "web") read(slot.v, VALUE_ANY);
    else if (slot.kind === "attr") read(slot.v, slot.bool ? VALUE_ANY : VALUE_CHILD);
    else {
      const mode = slot.kind === "attrParts" ? VALUE_ANY : VALUE_CHILD;
      for (const part of slot.parts) if (typeof part === "number") read(part, mode);
    }
  }
  for (let v = 0; v < size; v++) if (modes[v] === 255) modes[v] = VALUE_PRIMITIVE;
  return modes;
}

/** Whether the plan writes `value` where its mode says what it may be. */
export function planWrites(value: any, mode: number | undefined): boolean {
  if (value === null || (typeof value !== "object" && typeof value !== "function" && typeof value !== "symbol")) {
    return true;
  }
  return mode !== undefined && mode !== VALUE_PRIMITIVE;
}

/**
 * The bit of the changed-slot mask that slot `index` answers to. A plan of
 * more than 30 slots shares bits among them: a slot is then also written
 * when another one of its bit changed, which writes the value it shows.
 */
export const slotBit = (index: number): number => 1 << (index % 30);

/** The attributes each element's spread wrote, which the next one removes when it has them no more. */
const spreadNames = new WeakMap<Element, Set<string>>();

/**
 * Writes a spread, `<span {...rest}>`: one attribute per entry. Nullish entries,
 * handlers and names no attribute can have write nothing, nor does a name
 * written beside the spread (`own`), which keeps its own value. An entry
 * the last spread wrote and this one has not is removed.
 */
export function writeSpread(el: Element, object: any, own: readonly string[]): void {
  // The mark the spread was written as is no attribute of the element.
  if (el.hasAttribute(ELEMENT_SPREAD_ATTR)) el.removeAttribute(ELEMENT_SPREAD_ATTR);
  const written = new Set<string>();
  if (object !== null && typeof object === "object") {
    for (const [key, value] of Object.entries(object)) {
      if (value == null) continue;
      // A tag's `aria-label` and `data-kind` are `ariaLabel` and `dataKind`
      // in its record: on an element they are the attributes they were.
      const name = /^(?:aria|data)[A-Z]/.test(String(key))
        ? String(key).replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)
        : String(key);
      const lower = name.toLowerCase();
      if (!/^[^\s"'<>/=]+$/.test(name) || /^(?:pp-)?on/i.test(name) || lower === "children" || own.includes(lower)) continue;
      if (BOOL_ATTRS.has(lower) && value === false) continue;
      const text = BOOL_ATTRS.has(lower) && value === true ? "" : String(value);
      written.add(name);
      if (el.getAttribute(name) !== text) setTrustedAttribute(el, name, text);
    }
  }
  const last = spreadNames.get(el);
  if (last !== undefined) {
    for (const name of last) if (!written.has(name)) el.removeAttribute(name);
  }
  spreadNames.set(el, written);
}

/** Writes one run of text among other children: its own Text node's `data`. */
export function writeTextRun(node: Text, parts: (string | number)[], values: any[], base = 0): void {
  let text = "";
  for (let p = 0; p < parts.length; p++) {
    const part = parts[p];
    text += typeof part === "number" ? renderPrimitiveText(values[base + part]) : part;
  }
  if (node.data !== text) node.data = text;
}

/**
 * Takes the text of each `value` and `checked` binding off its control,
 * before anything is written on it. A control is written last, and a
 * `type="{kind}"` written before it makes the browser read what `value`
 * holds: the binding's own text, which it logs as no number or date.
 */
export function takeControlBindings(
  slots: readonly RowPlanSlot[],
  elementOf: (index: number) => Node | null,
): void {
  for (let index = 0; index < slots.length; index++) {
    const slot = slots[index];
    if (slot.kind === "control") (elementOf(index) as Element | null)?.removeAttribute(slot.name);
  }
}

/**
 * Apply one row's changed values to its live root. Returns false when the
 * row's structure no longer matches the plan, which the caller treats exactly
 * like a failed liveness check.
 */
export function applyRowValuePatch(
  root: Element | readonly Element[],
  plan: PreparedRowPlan,
  values: any[],
  changedSlots: number,
  base = 0,
  /** Each slot's element, when the caller has just found them where the paths lead. */
  found?: readonly (Element | null)[],
): boolean {
  const slotCount = plan.slots.length;
  // A control's properties are written once the rest of its element is: a
  // value is read against the type, options and attributes it now has.
  let controls: Array<{ el: Element; name: FormControlProperty; v: number }> | null = null;

  for (let slotIndex = 0; slotIndex < slotCount; slotIndex++) {
    if ((changedSlots & slotBit(slotIndex)) === 0) continue;
    const slot = plan.slots[slotIndex];

    // A row of several elements is a list of them, which the path's first step indexes.
    const path = slot.p;
    let seg = 0;
    let el: Element | null;
    if (found !== undefined) {
      el = found[slotIndex];
      seg = path.length;
    } else if (Array.isArray(root)) {
      el = (root as readonly Element[])[path[0]] ?? null;
      seg = 1;
    } else {
      el = root as Element;
    }
    // Counted along the siblings, as `elementAt` does: no live collection.
    for (; seg < path.length && el; seg++) {
      const at = path[seg];
      let child: Element | null = at >= 0 ? el.firstElementChild : null;
      for (let n = at; n > 0 && child !== null; n--) child = child.nextElementSibling;
      el = child;
    }
    if (!el) return false;

    if (slot.kind === "control") {
      (controls ??= []).push({ el, name: slot.name, v: slot.v });
      continue;
    }

    if (slot.kind === "spread") {
      writeSpread(el, values[base + slot.v], slot.own);
      continue;
    }

    if (slot.kind === "web") {
      // The record's mark is the runtime's: the element is handed it.
      clearMark(el);
      if (el instanceof HTMLElement) bindWebElement(el, values[base + slot.v]);
      continue;
    }

    if (slot.kind === "run") {
      // A row's own children never move, so the run is where it was written.
      const node = el.childNodes[slot.n];
      if (node === undefined || node.nodeType !== Node.TEXT_NODE) return false;
      writeTextRun(node as Text, slot.parts, values, base);
      continue;
    }

    if (slot.kind === "attr") {
      const value = values[base + slot.v];
      if (slot.bool) {
        // Mirrors the boolean-attribute serialization branch: booleans toggle
        // presence, nullish and falsy primitives remove, truthy primitives
        // keep their string value.
        if (typeof value === "boolean") {
          if (value) el.setAttribute(slot.name, "");
          else el.removeAttribute(slot.name);
        } else if (value == null || !value) {
          el.removeAttribute(slot.name);
        } else if (typeof value === "object" || typeof value === "function" || typeof value === "symbol") {
          // Any other value is true, as React reads it.
          el.setAttribute(slot.name, "");
        } else {
          setTrustedAttribute(el, slot.name, String(value));
        }

        // The attribute alone does not move a box the user has touched, so
        // the property write a controlled checkbox needs happens here. Without it a `checked` binding moves
        // the attribute on every render while the box stays painted however
        // the user last left it — the row is reused, so the parse-time seeding
        // that hides this on a freshly built row never runs again.
        if (slot.name === "checked" && el instanceof HTMLInputElement) {
          applyControlledChecked(el, Boolean(value));
        }
      } else if (value == null) {
        // No value is no attribute, as in React: an empty `form`, `for`,
        // `pattern` or `href` is not the same as none.
        if (el.hasAttribute(slot.name)) el.removeAttribute(slot.name);
      } else {
        // Booleans are their text (`aria-checked="false"`).
        setTrustedAttribute(
          el,
          slot.name,
          typeof value === "boolean"
            ? String(value)
            : renderChildText(value),
        );
      }
      continue;
    }

    if (slot.kind === "attrParts") {
      const parts = slot.parts;
      let text = "";
      for (let p = 0; p < parts.length; p++) {
        const part = parts[p];
        text +=
          typeof part === "number"
            ? renderAttrPart(values[base + part])
            : part;
      }
      setTrustedAttribute(el, slot.name, text);
      continue;
    }

    // kind === "text"
    const parts = slot.parts;
    let text: string;
    if (parts.length === 1) {
      // The dominant row shape is a single `{expr}` text child.
      const only = parts[0];
      text =
        typeof only === "number"
          ? renderPrimitiveText(values[base + only])
          : only;
    } else {
      text = "";
      for (let p = 0; p < parts.length; p++) {
        const part = parts[p];
        text +=
          typeof part === "number"
            ? renderPrimitiveText(values[base + part])
            : part;
      }
    }

    const first = el.firstChild;
    if (
      first !== null &&
      first.nodeType === Node.TEXT_NODE &&
      first.nextSibling === null &&
      text !== ""
    ) {
      (first as Text).data = text;
    } else {
      el.textContent = text;
    }
  }

  if (controls !== null) {
    for (const control of controls) writeFormControl(control.el, control.name, values[base + control.v]);
  }
  return true;
}

/** The name of one row's captures and the ids built from it, by ordinal. */
export type LoopRowCaptureName = { name: string; ids: string[] };

