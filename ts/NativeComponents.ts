import { cancelDeferred } from "./Hydration.js";
import { installParams } from "./RouteHooks.js";
import { componentOf, forgetComponent, mountElement } from "./Component.js";
import {
  adoptHostRules,
  attachNativeBoundary,
  detachNativeBoundary,
  handedProps,
  handProps,
  isNativeBoundary,
  standsWhereMade,
  stateOf,
} from "./ComponentBoundary.js";
import { adoptComponentStyles } from "./ComponentStyles.js";
import {
  DYNAMIC_TAG,
  installedApp,
  noteRouteFile,
  registerComponents,
  registerStandaloneSite,
  sameDefinition,
  setComponentTags,
  type AppDescription,
  type ComponentDefinition,
} from "./ComponentTemplates.js";

// The browser registry lasts across navigations. Never silently reuse a tag
// owned by an external library. Import aliases are scoped to each template.
const registered = new WeakSet<CustomElementConstructor>();
const activeDefinitions = new Map<string, string>();

/**
 * The tag of the route's element at `index`, by its depth alone: the root
 * layout is `pulse-route-0` and the page the deepest. A layout's `<slot>`
 * holds the next depth's tag whether a page or a layout is there, so what
 * stands below a layout can change kind while the layout stays.
 */
const routeTag = (index: number): string => `pulse-route-${index}`;

/** The element the page of the route on screen is, or `null`. */
export function pageElement(): HTMLElement | null {
  const depth = installedApp()?.route.length ?? 0;
  return depth === 0 ? null : document.querySelector<HTMLElement>(routeTag(depth - 1));
}

/**
 * The route's own elements, outermost first: each entry's definition, its
 * layout's `<slot>` holding the tag of the next one.
 */
function routeElements(app: AppDescription): Array<{ tag: string; key: string; definition: ComponentDefinition }> {
  if (!app.route.length) throw new Error("Missing route");
  const slot = /<slot\b[^>]*?(?:\/>|>\s*<\/slot>)/i;
  return app.route.map((entry, i) => {
    const source = app.components[entry.component];
    const tag = routeTag(i);
    if (i === app.route.length - 1) return { tag, key: `@route/${tag}`, definition: { ...source } };
    if (!slot.test(source.template)) throw new Error("A layout must place its page with <slot />");
    const child = routeTag(i + 1);
    return { tag, key: `@route/${tag}`, definition: { ...source, template: source.template.replace(slot, `<${child}></${child}>`) } };
  });
}

// A fully native route only needs the outermost host. Each layout connects
// the next host through its slot. Definitions are refreshed on SPA navigation
// while the document's registered constructors remain stable.
function nativeRoute(app: AppDescription, names: Map<string, string>): string {
  const elements = routeElements(app);
  elements.forEach(({ tag, key, definition }, i) => {
    app.components[key] = definition;
    noteRouteFile(key, app.route[i].component);
    names.set(tag, key);
  });
  return elements[0].tag;
}

/**
 * Whether `key` mounts from the same definitions in `before` and `after`:
 * itself and every one its markup and theirs import. `keys` gets them.
 */
function sameUnder(
  key: string,
  before: Record<string, ComponentDefinition>,
  after: Record<string, ComponentDefinition>,
  keys: Set<string>,
): boolean {
  if (keys.has(key)) return true;
  const was = before[key];
  const is = after[key];
  if (was === undefined || is === undefined || !sameDefinition(was, is)) return false;
  keys.add(key);
  return Object.values(was.imports ?? {}).every((next) => sameUnder(next, before, after, keys));
}

/**
 * The route entries the page `next` describes shares with the one on
 * screen, from its root layout down: the same file at the same place,
 * written the same, its route element placing the same tag, with the same
 * definitions under it. Those stay mounted through a navigation; the page
 * never does. `keys` gets the definitions they mount from.
 */
export function sharedRouteEntries(next: AppDescription, keys: Set<string> = new Set()): number {
  const before = installedApp();
  if (before === null) return 0;
  let elements: ReturnType<typeof routeElements>;
  try {
    elements = routeElements(next);
  } catch {
    return 0;
  }
  const after = { ...next.components };
  for (const { key, definition } of elements) after[key] = definition;
  const limit = Math.min(before.route.length, next.route.length) - 1;
  let shared = 0;
  while (
    shared < limit &&
    before.route[shared].component === next.route[shared].component &&
    sameUnder(elements[shared].key, before.components, after, keys)
  ) {
    shared++;
  }
  return shared;
}

/**
 * A navigation keeps the route's first `kept` entries mounted, and mounts
 * the rest of the route `app` describes in the element the deepest kept
 * layout places its page at. False, having changed nothing, when that
 * layout is not on the page.
 */
export function continueRoute(app: AppDescription, kept: number, keys: ReadonlySet<string>): boolean {
  const layout = document.querySelector(routeTag(kept - 1));
  const at = layout?.querySelector<HTMLElement>(routeTag(kept));
  const owner = layout ? componentOf(layout) : undefined;
  if (!layout || !owner || owner.destroyed) return false;
  installRoute(app, keys);
  // A layout that is not showing its `<slot />` now (`{open && children}`)
  // stays as it is, as any kept layout does: the element it places there
  // when it shows it again mounts from the route installed.
  if (!at) return true;
  leaveRouteElement(at);
  at.replaceChildren();
  mountStandalone(at);
  return true;
}

/**
 * The page the route element `element` shows is on its way: its component
 * goes, and the element is no component until the navigation mounts the
 * next one there (`continueRoute`) or replaces the route.
 */
export function awaitPage(element: HTMLElement): void {
  leaveRouteElement(element);
}

/** A route element's component goes, with every one below it, and the element is no component. */
function leaveRouteElement(element: HTMLElement): void {
  const component = componentOf(element);
  if (component && !component.destroyed) component.destroy();
  forgetComponent(element);
  detachNativeBoundary(element);
}

/**
 * An element the page holds, with no scope handed to it, mounts from the
 * definition its tag names. What it held is replaced: children are what a
 * tag passes in the markup of the component that writes it, and a deep
 * clone holds what the original rendered, which nothing tells from children
 * a script put there.
 */
function mountStandalone(element: HTMLElement): boolean {
  const definition = activeDefinitions.get(element.localName);
  if (!definition) return false;
  if (!standsWhereMade(element, definition)) return false;
  registerStandaloneSite(attachNativeBoundary(element), definition);
  mountElement(element);
  return true;
}

/**
 * Which file of a route of `length` entries wrote `element`: the index in
 * the route of the layout whose markup holds it, `Infinity` inside the
 * page, `-1` in the document around the route. Read from the route's own
 * elements, the nearest one around `element`.
 */
export function routeIndexOf(element: Element, length: number): number {
  for (let at: Element | null = element; at; at = at.parentElement) {
    const depth = /^pulse-route-(\d+)$/.exec(at.localName);
    if (depth) return Number(depth[1]) === length - 1 ? Infinity : Number(depth[1]);
  }
  return -1;
}

export function registerNativeComponents(app: AppDescription): HTMLElement {
  return document.createElement(installRoute(app));
}

/**
 * Defines what the page `app` describes: its definitions, by key, and a
 * custom element for each tag. `kept` are the keys the layouts a navigation
 * keeps mounted from. The tag of the route's outermost element.
 */
function installRoute(app: AppDescription, kept?: ReadonlySet<string>): string {
  const names = new Map<string, string>();
  const tagsOf = new Map<string, string[]>();
  for (const definition of Object.values(app.components)) {
    for (const [tag, key] of Object.entries(definition.imports ?? {})) {
      if (!app.components[key]) throw new Error(`Unknown component ${key}`);
      const tags = tagsOf.get(key) ?? [];
      if (!tags.includes(tag)) tags.push(tag);
      tagsOf.set(key, tags);
      // One tag is one component: the server keeps it so (a tag is its
      // file, and a rename may not take another file's tag).
      const known = names.get(tag);
      if (known !== undefined && known !== key) {
        throw new Error(`<${tag}> names two components, ${known} and ${key}: one tag is one component.`);
      }
      names.set(tag, key);
    }
  }

  const root = nativeRoute(app, names);
  // Which component `<x-dynamic>` is comes from its parent's render, so it
  // has no standalone definition.
  names.set(DYNAMIC_TAG, "");
  for (const [tag, key] of names) {
    const existing = customElements.get(tag);
    if (existing && !registered.has(existing)) {
      throw new Error(`Cannot register <${tag}> for ${key}: the name is already in use.`);
    }
  }
  installParams(app.params);
  activeDefinitions.clear();
  setComponentTags(tagsOf);
  registerComponents(app.components, kept);
  for (const [tag, key] of names) {
    if (key) activeDefinitions.set(tag, key);
    if (customElements.get(tag)) continue;
    class NativeComponent extends HTMLElement {
      #observer?: MutationObserver;

      /**
       * The component's props, as a property of its element. Reading gives
       * the props it last rendered with. Writing hands it a record, as a
       * tag does in markup, and it renders again: `el.props = { items }`.
       * Any attribute is a prop too, so attributes are watched by an
       * observer and not by `attributeChangedCallback`, which the browser
       * calls only for names fixed when the class is defined.
       */
      get props(): Record<string, unknown> {
        return componentOf(this)?.givenProps ?? { ...handedProps(this) };
      }

      set props(record: Record<string, unknown> | null | undefined) {
        handProps(this, record);
        if (this.isConnected) componentOf(this)?.refreshPropsFromParent();
      }

      connectedCallback() {
        // The browser tells every custom element of a tree it connects, also
        // one the element around it has taken out again by then.
        if (!this.isConnected) return;
        // Props set before the class was defined are an own property of
        // the element, which hides the accessor: hand them over.
        if (Object.prototype.hasOwnProperty.call(this, "props")) {
          const early = (this as { props?: unknown }).props;
          delete (this as { props?: unknown }).props;
          handProps(this, early);
        }
        // A nested element mounts from the scope its parent's render handed
        // it, once the render has put it in the page (`insertHeldBody`).
        const handed = stateOf(this).handed;
        if (handed !== undefined) {
          if (!handed.awaited) mountElement(this);
          return;
        }
        // One that connects before its scope is handed (a row a loop adds to
        // a live body) mounts when it is handed it.
        if (isNativeBoundary(this) || componentOf(this)) {
          // Moved in one task, where the browser has no `moveBefore`.
          componentOf(this)?.settleMoved();
          return;
        }
        if (!mountStandalone(this)) return;
        this.#observer ??= new MutationObserver(() => {
          if (this.isConnected) componentOf(this)?.refreshPropsFromParent();
        });
        this.#observer.observe(this, { attributes: true });
      }

      /**
       * `moveBefore` moves the element without taking it out of the
       * document: the browser calls this instead of disconnecting and
       * connecting it, so the component, its state and its effects stay as
       * they are, and nothing is torn down to be rebuilt.
       */
      connectedMoveCallback() {
        componentOf(this)?.settleMoved();
      }

      /**
       * Moved to another document (`otherDocument.adoptNode(el)` or an
       * append there): the component keeps running, and that document gets
       * the rules that lay out tags as their children.
       */
      adoptedCallback() {
        adoptHostRules(this.ownerDocument);
        adoptComponentStyles(this.ownerDocument);
      }

      disconnectedCallback() {
        // Where the browser has no `moveBefore`, a move is a disconnect and
        // a connect in one task: the microtask finds the element connected
        // again and keeps its hooks.
        queueMicrotask(() => {
          const component = componentOf(this);
          if (this.isConnected) return;
          cancelDeferred(this);
          if (!component) return;
          this.#observer?.disconnect();
          if (!component.destroyed) component.destroy();
          forgetComponent(this);
          detachNativeBoundary(this);
        });
      }
    }
    registered.add(NativeComponent);
    customElements.define(tag, NativeComponent);
  }
  return root;
}
