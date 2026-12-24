/**
 * The runtime's one Trusted Types policy, `pulsepoint`.
 *
 * With `require-trusted-types-for 'script'` in the page's CSP, the browser
 * refuses a plain string at every DOM sink that parses markup or code
 * (`innerHTML`, `DOMParser`, a script's text, an `on*` attribute). PulsePoint
 * routes each of its own writes through this module and nowhere else, so with
 * `trusted-types pulsepoint` the runtime is the only code on the page able to
 * write markup — a library or a stray `el.innerHTML = userText` throws.
 *
 * The markup the runtime writes is its own render output, whose values are
 * escaped, or a same-origin server response; the policy does not re-sanitize
 * it. It holds the line the runtime needs: no script text is written except
 * an empty one or a data block, and a script URL must be same-origin.
 *
 * Without Trusted Types support (or enforcement) every helper is the identity.
 */

type Policy = {
  createHTML(html: string): unknown;
  createScript(script: string): unknown;
  createScriptURL(url: string): unknown;
};

const POLICY_NAME = "pulsepoint";
const DATA_BLOCK_TYPES = new Set(["application/json", "application/ld+json"]);

let policy: Policy | null | undefined;

function getPolicy(): Policy | null {
  if (policy !== undefined) return policy;
  const factory = (globalThis as { trustedTypes?: any }).trustedTypes;
  if (!factory?.createPolicy) return (policy = null);
  try {
    policy = factory.createPolicy(POLICY_NAME, {
      createHTML: (html: string) => html,
      // Reached only from `trustedAttribute` for an `on*` attribute, which the
      // page's CSP never runs (no 'unsafe-inline'; the runtime binds the
      // registered handler itself), and from `setScriptText` for an empty
      // script or a data block.
      createScript: (script: string) => script,
      createScriptURL: (url: string) => {
        const resolved = new URL(url, document.baseURI);
        if (resolved.origin !== location.origin) {
          throw new TypeError(
            `[PP-ERROR] Refusing cross-origin script URL: ${resolved.href}. Serve the script from this page's origin.`,
          );
        }
        return url;
      },
    }) as Policy;
  } catch (error) {
    console.error(
      `[PP-ERROR] The "${POLICY_NAME}" Trusted Types policy could not be created; list it in the CSP trusted-types directive.`,
      error,
    );
    policy = null;
  }
  return policy;
}

/** `html` for an `innerHTML` assignment or `DOMParser.parseFromString`. */
export function trustedHTML(html: string): string {
  const active = getPolicy();
  return active ? (active.createHTML(html) as string) : html;
}

/**
 * `value` for `element.setAttribute(name, value)`, typed the way the browser
 * requires for that attribute (an `on*` handler, `srcdoc`, a script `src`).
 */
export function trustedAttribute(
  element: Element,
  name: string,
  value: string,
): string {
  const active = getPolicy();
  const factory = (globalThis as { trustedTypes?: any }).trustedTypes;
  if (!active || !factory?.getAttributeType) return value;

  switch (factory.getAttributeType(element.localName, name, element.namespaceURI)) {
    case "TrustedHTML":
      return active.createHTML(value) as string;
    case "TrustedScript":
      return active.createScript(value) as string;
    case "TrustedScriptURL":
      return active.createScriptURL(value) as string;
    default:
      return value;
  }
}

export function setTrustedAttribute(
  element: Element,
  name: string,
  value: string,
): void {
  element.setAttribute(name, trustedAttribute(element, name, value));
}

/** Clears a script, or fills a data block; never writes runnable script text. */
export function setScriptText(script: HTMLScriptElement, text: string): void {
  const type = (script.getAttribute("type") ?? "").trim().toLowerCase();
  if (text !== "" && !DATA_BLOCK_TYPES.has(type)) {
    throw new TypeError("[PP-ERROR] The runtime does not write script text");
  }
  const active = getPolicy();
  script.textContent = active ? (active.createScript(text) as string) : text;
}

/** Forgets the policy; for tests that install a `trustedTypes` stand-in. */
export function resetTrustedTypesPolicy(): void {
  policy = undefined;
}
