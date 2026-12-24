import { COMPONENT_TAG_PREFIX, HYDRATE_ATTR } from "./constants.js";
import { copyNodeMarks, copyTree, markOf } from "./TagMarks.js";
import { setTrustedAttribute } from "./TrustedTypes.js";

// The server flattens the layouts at their slots. During synchronous native
// connection each route host consumes its own slice, including empty slots.
type Slices = Map<string, ChildNode[]>;
let slices: Slices | undefined;
const projections = new WeakMap<Element, ChildNode[]>();

export function withServerNodes(nodes: ChildNode[], connect: () => void): void {
  const previous = slices;
  slices = nodes.length ? new Map([["@route/pulse-route-0", nodes]]) : undefined;
  try {
    connect();
  } finally {
    slices = previous;
  }
}

export function adoptMarkup(key: string, host: Element, template: DocumentFragment): DocumentFragment | undefined {
  const projection = projections.get(host);
  const nodes = projection ?? slices?.get(key);
  projections.delete(host);
  if (!nodes) return;
  slices?.delete(key);
  const result = template.ownerDocument.createDocumentFragment();
  reconcile(template, result, nodes, slices ?? new Map());
  return result;
}

// Only opt-in, server-projected leaves can wait. Observe a real box,
// since custom hosts are display:contents. Capturing intent mounts the
// existing target before the event reaches it, without synthetic replay.
const waiting = new WeakMap<HTMLElement, () => void>();
const intent = ["pointerdown", "click", "focusin", "focus", "keydown", "touchstart", "input", "submit"];

export function cancelDeferred(host: HTMLElement): void {
  waiting.get(host)?.();
}

export function deferProjection(host: HTMLElement, mount: () => void): boolean {
  if (waiting.has(host)) return true;
  const nodes = projections.get(host);
  if (!nodes || typeof IntersectionObserver !== "function" ||
      !host.closest(`[${HYDRATE_ATTR}="visible"]`)) return false;
  const box = nodes.find((node): node is Element => node instanceof Element);
  if (!box) return false;
  const observer = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting)) activate();
  });
  function cancel() {
    observer.disconnect();
    for (const type of intent) host.removeEventListener(type, activate, true);
    waiting.delete(host);
  }
  function activate() {
    if (waiting.get(host) !== cancel || !host.isConnected) return;
    cancel();
    mount();
  }
  host.replaceChildren(...nodes);
  waiting.set(host, cancel);
  for (const type of intent) host.addEventListener(type, activate, true);
  observer.observe(box);
  return true;
}

// Script, loop and dynamic placeholders have no corresponding SSR node.
// Parser repairs and mismatches rebuild only the affected portion. In
// particular never adopt a custom element already upgraded by another library.
function omitted(node: ChildNode): boolean {
  return node instanceof Element
    ? (node.localName === "script" && node.hasAttribute("pp-script")) ||
      (node.localName === "template" && node.hasAttribute("pp-for"))
    : node.nodeType === Node.TEXT_NODE && /^\s*\{[^{}]*\}\s*$/.test(node.textContent ?? "");
}

function compatible(expected: Element, actual: Element): boolean {
  if (expected.namespaceURI !== "http://www.w3.org/1999/xhtml" ||
      actual.namespaceURI !== expected.namespaceURI || expected.localName !== actual.localName ||
      expected.localName.includes("-") || expected.hasAttribute("is") || markOf(expected) !== null ||
      /^(script|style|template|iframe|object|embed|noscript)$/.test(expected.localName)) return false;
  for (const attr of actual.attributes) {
    if (expected.getAttribute(attr.name) !== attr.value || /^on/i.test(attr.name)) return false;
  }
  for (const attr of expected.attributes) {
    if (!actual.hasAttribute(attr.name) && !attr.name.startsWith("pp-")) return false;
  }
  return true;
}

function reconcile(source: ParentNode, target: ParentNode, nodes: ChildNode[], pending: Slices): void {
  const expected = Array.from(source.childNodes);
  let cursor = 0;
  let next = target.firstChild;
  const place = (child: ChildNode) => {
    if (child === next) next = child.nextSibling;
    else target.insertBefore(child, next);
  };
  for (const [index, node] of expected.entries()) {
    let actual = nodes[cursor];
    if (node instanceof Element && /^pulse-route-\d+$/.test(node.localName)) {
      const suffix = expected.slice(index + 1).filter(child => !omitted(child)).length;
      const end = Math.max(cursor, nodes.length - suffix);
      pending.set("@route/" + node.localName, nodes.slice(cursor, end));
      cursor = end;
      place(copyTree(node));
      continue;
    }
    if (omitted(node)) {
      place(copyTree(node));
      continue;
    }
    // Skip parser whitespace before an element without shifting its siblings.
    if (node instanceof Element) {
      while (actual?.nodeType === Node.TEXT_NODE && !actual.textContent?.trim()) actual = nodes[++cursor];
    }
    if (actual) cursor++;
    if (node instanceof Element && actual instanceof Element &&
        node.localName.startsWith(COMPONENT_TAG_PREFIX) && node.localName === actual.localName &&
        actual.hasAttribute("pp-ssr") && markOf(node) !== null) {
      // A fresh host gets only the template's props and site. Its own
      // connectedCallback takes the projected children for this instance.
      const host = copyTree(node);
      projections.set(host, Array.from(actual.childNodes));
      place(host);
    } else if (node instanceof Element && actual instanceof Element && compatible(node, actual)) {
      copyNodeMarks(node, actual);
      for (const attr of node.attributes) {
        if (!actual.hasAttribute(attr.name)) setTrustedAttribute(actual, attr.name, attr.value);
      }
      const children = Array.from(actual.childNodes);
      reconcile(node, actual, children, pending);
      place(actual);
    } else if (actual && node.nodeType === Node.TEXT_NODE && node.isEqualNode(actual)) {
      place(actual);
    } else {
      place(copyTree(node));
    }
  }
  while (next) {
    const stale = next;
    next = next.nextSibling;
    stale.remove();
  }
}
