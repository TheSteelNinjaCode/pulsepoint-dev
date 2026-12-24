import { whereIs } from "./FailureDetail.js";
import { setTrustedAttribute } from "./TrustedTypes.js";
import { kebabToCamelCase } from "./utils.js";
import { clearMark, marksIn, markOf } from "./TagMarks.js";


type Properties = Record<string, unknown>;

const previous = new WeakMap<HTMLElement, Map<string, unknown>>();
const pending = new WeakMap<HTMLElement, Properties>();
/** Elements of a defined class, written before they were in the page: upgraded once they are. */
const awaitingUpgrade = new Set<HTMLElement>();

/** The registry an element is defined in: its page's, also for one made apart from it. */
const registryOf = (element: Element): CustomElementRegistry | undefined =>
  element.ownerDocument.defaultView?.customElements ?? globalThis.customElements;

/** The values written on one element, by the attribute names its author wrote. */
export function webProps(...pairs: unknown[]): Properties {
  const props: Properties = {};
  for (let i = 0; i + 1 < pairs.length; i += 2) props[String(pairs[i])] = pairs[i + 1];
  return props;
}

/**
 * Gives a custom element the values its author wrote on it, as a renderer
 * does: a name the element defines is its property (`selected-item` is
 * `selectedItem`), and so is any object or function; a plain value for a
 * name it does not define is the attribute, absent for `null`, `undefined`
 * and `false`.
 */
function write(element: HTMLElement, props: Properties): void {
  const last = previous.get(element) ?? new Map<string, unknown>();
  previous.set(element, last);
  for (const [name, value] of Object.entries(props)) {
    const property = kebabToCamelCase(name);
    // Only custom API names. Never turn a value into a DOM sink, inline
    // handler or prototype write, even when it came from remote data.
    if (property in HTMLElement.prototype || property === "prototype" || /^on/i.test(property)) {
      console.error(
        `[PP-ERROR] <${element.localName}> cannot be given "${name}" as a value: it is an HTML property or a handler. Write it as an attribute (${name}="…"), or hand the value under a name of the element's own API.`,
      );
      continue;
    }
    if (last.has(name) && Object.is(last.get(name), value)) continue;
    try {
      const plain = value === null || (typeof value !== "object" && typeof value !== "function");
      if (property in element || !plain) {
        if (!Reflect.set(element, property, value)) throw new Error("Property is read-only");
      } else if (value === null || value === undefined || value === false) {
        element.removeAttribute(name);
      } else {
        setTrustedAttribute(element, name, value === true ? "" : String(value));
      }
      last.set(name, value);
    } catch (error) {
      console.error(
        `[PP-ERROR] Cannot set ${element.localName}.${property}: the element refused it (the error below). Check the property in its library's documentation, or write it as an attribute.`,
        error,
      );
    }
  }
}

/** Hands `element` its values, once its class is defined; see `write`. */
export function bindWebElement(element: HTMLElement, props: Properties): void {
  const registry = registryOf(element);
  if (!registry || !element.localName.includes("-")) return;
  const defined = registry.get(element.localName);
  if (defined !== undefined && element instanceof defined) {
    pending.delete(element);
    write(element, props);
    return;
  }

  // Writing before upgrade would shadow setters on the future prototype:
  // also for a class defined already, on an element not yet in the page
  // (one a render made apart from it), which is upgraded when it is put
  // there.
  // Keep just the latest render and don't retain nodes awaiting a definition.
  const waiting = pending.has(element);
  pending.set(element, props);
  if (defined !== undefined) awaitingUpgrade.add(element);
  if (waiting) return;
  const ref = new WeakRef(element);
  void registry.whenDefined(element.localName).then(() => {
    const node = ref.deref();
    if (!node) return;
    const latest = pending.get(node);
    pending.delete(node);
    awaitingUpgrade.delete(node);
    if (latest && node.isConnected) write(node, latest);
  }, () => {
    const node = ref.deref();
    if (node) pending.delete(node);
  });
}

/**
 * Writes what waits for an element that is now in the page, and so
 * upgraded: a render that made its nodes apart from the page calls this
 * once it has put them there, so the element has its values in that render.
 */
export function flushUpgradedWebElements(): void {
  if (awaitingUpgrade.size === 0) return;
  for (const element of awaitingUpgrade) {
    const defined = registryOf(element)?.get(element.localName);
    if (defined === undefined || !(element instanceof defined)) continue;
    awaitingUpgrade.delete(element);
    const latest = pending.get(element);
    pending.delete(element);
    if (latest && element.isConnected) write(element, latest);
  }
}

/**
 * Only an opaque id crosses HTML, and only as far as the live element: once
 * the id has named the element it is taken off it, and the element is
 * remembered by it. A render that writes the same markup finds no attribute
 * and reaches the element through that memory. Commit after the body's
 * writes and event binding, including renders where the id stayed
 * identical but its value changed.
 */
export class WebComponentBindings {
  private readonly values = new Map<string, Properties>();
  private readonly elements = new Map<string, WeakRef<HTMLElement>>();
  constructor(private readonly owner: string) {}

  private capture = (value: unknown): string => {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      console.error(`[PP-ERROR] The values written on a custom element in ${whereIs(this.owner)} did not arrive as an object: write each as its own attribute, name="{value}".`);
      return "";
    }
    const token = `web_${this.owner}_${this.values.size}`;
    this.values.set(token, value as Properties);
    return token;
  };

  begin() {
    this.values.clear();
    return this.capture;
  }

  commit(root: Element): void {
    if (!this.values.size) return;
    for (const element of marksIn(root)) {
      const token = markOf(element)!;
      if (!this.values.has(token) || !(element instanceof HTMLElement)) continue;
      this.elements.set(token, new WeakRef(element));
      clearMark(element);
    }
    for (const [token, props] of this.values) {
      const element = this.elements.get(token)?.deref();
      if (element?.isConnected) bindWebElement(element, props);
    }
    for (const token of this.elements.keys()) {
      if (!this.values.has(token)) this.elements.delete(token);
    }
    this.values.clear();
  }
}
