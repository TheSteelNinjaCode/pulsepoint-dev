/**
 * Attributes an effect may own on a component's root. A dialog's or a
 * popover's surface (`data-slot="dialog-content"`, …) is opened, closed and
 * animated by its effects, which write `data-state`, `hidden`, `style` and the
 * like on it; the props its parent hands it do not overwrite those.
 */
/** Whether an effect may own `name` on a surface it manages. */
export declare function isEffectManagedAttr(name: string): boolean;
/** Whether `element` is a surface whose effects own the attributes above. */
export declare function isEffectManagedSurfaceElement(element: Element): boolean;
