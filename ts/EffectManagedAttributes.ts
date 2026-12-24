/**
 * Attributes an effect may own on a component's root. A dialog's or a
 * popover's surface (`data-slot="dialog-content"`, …) is opened, closed and
 * animated by its effects, which write `data-state`, `hidden`, `style` and the
 * like on it; the props its parent hands it do not overwrite those.
 */

const EFFECT_MANAGED_ATTRS = new Set([
  "data-state",
  "data-open",
  "style",
  "aria-hidden",
  "aria-checked",
  "hidden",
  "inert",
]);

const EFFECT_MANAGED_SLOTS = new Set([
  "alert-dialog-content",
  "alert-dialog-overlay",
  "alert-dialog-portal",
  "checkbox",
  "dialog-content",
  "dialog-overlay",
  "dialog-portal",
  "popover-content",
  "sheet-content",
  "sheet-overlay",
  "sheet-portal",
  "tooltip-content",
]);

/** Whether an effect may own `name` on a surface it manages. */
export function isEffectManagedAttr(name: string): boolean {
  return EFFECT_MANAGED_ATTRS.has(name);
}

/** Whether `element` is a surface whose effects own the attributes above. */
export function isEffectManagedSurfaceElement(element: Element): boolean {
  const slot = element.getAttribute("data-slot");
  return slot !== null && EFFECT_MANAGED_SLOTS.has(slot);
}
