/**
 * A `SourceCompiler` that compiles page text with the `Function` constructor.
 *
 * Development tooling only: the test suite and the live test server install
 * it so fixtures written as plain HTML run without an ahead-of-time compile
 * step. The runtime bundle never imports this module, and a page that loads
 * it needs `'unsafe-eval'` — the exact thing the registry exists to remove.
 */
import {
  installSourceCompiler,
  type ExpressionFunction,
  type HandlerFunction,
  type ScriptFunction,
  type SourceCompiler,
} from "../ClientCode.js";

/* eslint-disable no-new-func */

function expression(source: string): ExpressionFunction | null {
  try {
    // The strict form decides validity; the evaluator below runs the same
    // strict code with the scope object's properties in scope.
    new Function(`"use strict"; return (${source});`);
  } catch {
    return null;
  }
  return new Function(
    "__pp_scope",
    `with (__pp_scope) { return (() => { "use strict"; return (${source}); })(); }`,
  ) as ExpressionFunction;
}

const EVENT_ALIASES: Array<[string, string]> = [
  ["e", "event"],
  ["$event", "event"],
  ["target", "event?.target"],
  ["currentTarget", "event?.currentTarget"],
  ["el", "event?.currentTarget"],
];
/** The names a handler reads the event by; shared with the ahead-of-time compiler. */
export const EVENT_PRELUDE = EVENT_ALIASES.map(
  ([name, value]) =>
    `const ${name} = "${name}" in __pp_scope ? __pp_scope["${name}"] : ${value};`,
).join(" ");

function handler(source: string): HandlerFunction | null {
  // An expression when it parses as one, a statement body otherwise.
  const bodies = [`return (${source});`, source];
  for (const body of bodies) {
    const strict = `"use strict"; const event = __pp_event; ${EVENT_PRELUDE} ${body}`;
    try {
      new Function("__pp_scope", "__pp_event", strict);
    } catch {
      continue;
    }
    return new Function(
      "__pp_scope",
      "__pp_event",
      `with (__pp_scope) { return (function () { ${strict} }).call(this); }`,
    ) as HandlerFunction;
  }
  return null;
}

function script(
  source: string,
  bindings: readonly string[],
  sourceName: string,
): ScriptFunction {
  // The script starts on the body's first line, so its line N is the
  // function body's line N.
  return new Function(
    "pp",
    `"use strict"; ${source}
return { pp, ${bindings.join(", ")} };
//# sourceURL=${sourceName}`,
  ) as ScriptFunction;
}

export const evalSourceCompiler: SourceCompiler = { expression, handler, script };

export function installEvalSourceCompiler(): void {
  installSourceCompiler(evalSourceCompiler);
}
