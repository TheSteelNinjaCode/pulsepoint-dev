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
/** `html` for an `innerHTML` assignment or `DOMParser.parseFromString`. */
export declare function trustedHTML(html: string): string;
/**
 * `value` for `element.setAttribute(name, value)`, typed the way the browser
 * requires for that attribute (an `on*` handler, `srcdoc`, a script `src`).
 */
export declare function trustedAttribute(element: Element, name: string, value: string): string;
export declare function setTrustedAttribute(element: Element, name: string, value: string): void;
/** Clears a script, or fills a data block; never writes runnable script text. */
export declare function setScriptText(script: HTMLScriptElement, text: string): void;
/** Forgets the policy; for tests that install a `trustedTypes` stand-in. */
export declare function resetTrustedTypesPolicy(): void;
