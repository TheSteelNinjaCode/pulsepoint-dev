const COMPONENT_SCRIPT_SOURCE_ATTR = "data-pp-script-source";

/**
 * Keep plain component scripts from being executed by the browser when an
 * inert server template is materialized or a rendered boundary is inserted.
 *
 * PulsePoint reads and evaluates the captured source in component scope, then
 * removes the script during the component's first render. Storing the source
 * on the element keeps cloneNode()-based DOM reconciliation safe without
 * requiring a custom script MIME type.
 */
export function neutralizeComponentScripts(
  root: DocumentFragment | Element,
): void {
  root.querySelectorAll("script:not([type])").forEach((node) => {
    const script = node as HTMLScriptElement;
    if (script.hasAttribute(COMPONENT_SCRIPT_SOURCE_ATTR)) return;

    script.setAttribute(
      COMPONENT_SCRIPT_SOURCE_ATTR,
      script.textContent ?? "",
    );
    setScriptText(script, "");
  });
}

/**
 * A script a server compiled ahead of time is an empty element naming its
 * registry entry, `<script pp-script="key" pp-data="[…]"></script>`; the
 * browser skips an empty inline script before any CSP check, so it neither
 * runs nor reports. `pp-data` is the JSON array of server values the script
 * reads as `__pp_server`.
 *
 * Its source string is the key and data between NUL marks. The HTML parser
 * replaces every NUL it reads, so no authored script text can begin with one.
 */
const REGISTERED_SCRIPT_MARK = String.fromCharCode(0) + "pp-script" + String.fromCharCode(0);

export type RegisteredScript = { key: string; data: readonly unknown[] };

export function parseRegisteredScript(source: string): RegisteredScript | null {
  if (!source.startsWith(REGISTERED_SCRIPT_MARK)) return null;
  const rest = source.slice(REGISTERED_SCRIPT_MARK.length);
  const split = rest.indexOf(REGISTERED_SCRIPT_MARK);
  const key = rest.slice(0, split);
  let data: unknown = [];
  try {
    data = JSON.parse(rest.slice(split + REGISTERED_SCRIPT_MARK.length));
  } catch (error) {
    console.error(`[PP-ERROR] pp-data of script "${key}" is not JSON: the server that compiled the page wrote it. Compile the page again; never edit pp-data by hand.`, error);
  }
  return { key, data: Array.isArray(data) ? data : [] };
}

export function readComponentScriptSource(script: Element): string {
  const key = script.getAttribute("pp-script");
  if (key !== null) {
    return (
      REGISTERED_SCRIPT_MARK +
      key +
      REGISTERED_SCRIPT_MARK +
      (script.getAttribute("pp-data") ?? "[]")
    );
  }
  return (
    script.getAttribute(COMPONENT_SCRIPT_SOURCE_ATTR) ??
    script.textContent ??
    ""
  );
}import { setScriptText } from "./TrustedTypes.js";


/**
 * Prove that a component script can observe only `pp.props`.
 *
 * This deliberately accepts false negatives: comments, strings, unusual
 * whitespace and optional chaining may keep a script on the full runtime. A
 * bare/dynamic `pp`, `arguments`, eval, `this`, or an escaped identifier always
 * falls back because it could inspect or synthesize access to any runtime
 * member.
 */
export function observesOnlyProps(scriptCode: string): boolean {
  if (
    scriptCode.includes("\\u") ||
    /\barguments\b/.test(scriptCode) ||
    /\beval\b/.test(scriptCode) ||
    /\bthis\b/.test(scriptCode)
  ) {
    return false;
  }

  const withoutStaticProps = scriptCode.replace(
    /\bpp\s*\.\s*props\b/g,
    "",
  );
  return !/\bpp\b/.test(withoutStaticProps);
}
