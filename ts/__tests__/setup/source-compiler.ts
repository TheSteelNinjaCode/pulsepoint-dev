/**
 * Vitest setup: fixtures are plain HTML with inline scripts and bindings, not
 * ahead-of-time compiled pages, so every suite compiles them from source.
 * Suites that test the registry itself uninstall this compiler.
 *
 * Only authored code may reach it. The template compiler's own glue is the
 * `__pp_` call language the runtime evaluates without compiling anything; a
 * `__pp_` name arriving here means glue leaked into code a server would have
 * to register, so the test that produced it fails.
 */
import { afterEach, expect } from "vitest";

import { installSourceCompiler } from "../../ClientCode.js";
import { evalSourceCompiler } from "../../dev/eval-source-compiler.js";

const leakedGlue: string[] = [];

installSourceCompiler({
  ...evalSourceCompiler,
  expression(source) {
    if (source.includes("__pp_")) leakedGlue.push(source);
    return evalSourceCompiler.expression(source);
  },
});

afterEach(() => {
  const leaked = leakedGlue.splice(0);
  expect(leaked, "compiler glue reached the source compiler").toEqual([]);
});
