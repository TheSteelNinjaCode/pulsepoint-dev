import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  compileComponentScript,
  compileExpression,
  compileExpressionList,
  installSourceCompiler,
  isExpressionSource,
  registerClient,
  resetClientCode,
  resolveExpression,
} from "../ClientCode.js";
import { evalSourceCompiler } from "../dev/eval-source-compiler.js";

const RUNTIME_DIR = path.resolve(process.cwd(), "ts");
// `Function(` / `new Function(` and `eval(`, but not `getCachedFunction(`
// or a method named `eval`.
const CODE_FROM_TEXT = /(?<![\w$])(?:new\s+)?Function\s*\(|(?<![\w$.])eval\s*\(/;

describe("ClientCode", () => {
  beforeEach(() => {
    resetClientCode();
    installSourceCompiler(null);
  });

  afterEach(() => {
    resetClientCode();
    installSourceCompiler(evalSourceCompiler);
  });

  it("leaves no runtime module able to turn text into code", () => {
    // `ts/dev/` holds the development source compiler, which the bundle
    // never imports; every module the bundle is built from is listed here.
    const offenders = readdirSync(RUNTIME_DIR)
      .filter((name) => name.endsWith(".ts"))
      .filter((name) =>
        CODE_FROM_TEXT.test(readFileSync(path.join(RUNTIME_DIR, name), "utf8")),
      );

    expect(offenders).toEqual([]);
  });

  it("keeps the development source compiler out of the runtime's imports", () => {
    const importers = readdirSync(RUNTIME_DIR)
      .filter((name) => name.endsWith(".ts"))
      .filter((name) =>
        /from\s+["']\.\/dev\//.test(readFileSync(path.join(RUNTIME_DIR, name), "utf8")),
      );

    expect(importers).toEqual([]);
  });

  it("runs registered expressions against the scope", () => {
    registerClient({ expressions: { "a + b": (scope) => scope.a + scope.b } });

    expect(compileExpression("a + b", ["a", "b"])(2, 3)).toBe(5);
    expect(compileExpression(" a + b ", ["a", "b"])(1, 1)).toBe(2);
  });

  it("treats unregistered code as text, not code", () => {
    expect(isExpressionSource("alert(1)")).toBe(false);
    expect(isExpressionSource("document.cookie")).toBe(false);
    expect(() => compileExpression("alert(1)", [])).toThrow(SyntaxError);
  });

  it("evaluates the compiler's call language without the registry", () => {
    const render = (value: unknown) => `<${String(value)}>`;
    const attr = (name: string, value: unknown) => `${name}=${String(value)}`;
    const list = compileExpressionList(
      ["__pp_render_value(item)", "__pp_attr('class', (item))", "i", "true"],
      ["__pp_render_value", "__pp_attr", "item", "i"],
    );

    expect(list(render, attr, "x", 3)).toEqual(["<x>", "class=x", 3, true]);
  });

  it("calls only __pp_ helpers that are in scope", () => {
    expect(isExpressionSource("__pp_render_value(1)")).toBe(true);
    expect(() =>
      compileExpression("__pp_render_value(1)", [])(),
    ).toThrow(ReferenceError);
    // A global function is not a compiler helper.
    expect(isExpressionSource("fetch('/x')")).toBe(false);
  });

  it("is code only when every authored part of a call is registered", () => {
    expect(isExpressionSource("__pp_attr('class', (a.b))")).toBe(false);
    registerClient({ expressions: { "a.b": (scope) => scope.a.b } });
    expect(isExpressionSource("__pp_attr('class', (a.b))")).toBe(true);
  });

  it("guards a top-level binding: a failure logs and renders nothing", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    registerClient({
      expressions: {
        "boom()": () => {
          throw new Error("no");
        },
      },
    });
    const guarded = compileExpression("__pp_guard((boom()))", ["__pp_render_value"]);

    expect(guarded(String)).toBe("");
    expect(error.mock.calls[0][0]).toMatch(/^\[PP-ERROR\] Template Expression Failed: "boom\(\)" in the page: .*Fix the code it names\.$/);
    expect(error.mock.calls[0][2]).toEqual({ component: "", expression: "boom()" });
  });

  it("uses a registered component script by key", () => {
    registerClient({ scripts: { card: (pp) => ({ pp, n: 7 }) } });

    expect(compileComponentScript("card", "", [], "pp://component/card.js")({}, [])).toEqual({
      pp: {},
      n: 7,
    });
    expect(() =>
      compileComponentScript("other", "const n = 1;", ["n"], "pp://component/other.js"),
    ).toThrow(SyntaxError);
  });

  it("reads a binding that is JSON as that value, and runs nothing", () => {
    const rows = resolveExpression('[{"id":1,"label":"a {b}"},{"id":2,"nested":{"ok":true}}]')!({});
    expect(rows).toEqual([{ id: 1, label: "a {b}" }, { id: 2, nested: { ok: true } }]);
    // One value per binding text, shared by every tag writing it: frozen.
    expect(Object.isFrozen(rows)).toBe(true);
    expect(Object.isFrozen(rows[1].nested)).toBe(true);
    expect(resolveExpression('{"count":3}')!({})).toEqual({ count: 3 });
    expect(resolveExpression("1e3")!({})).toBe(1000);
    expect(resolveExpression('"caf\\u00e9"')!({})).toBe("café");
    expect(compileExpression("[1, 2]", [])()).toEqual([1, 2]);

    // JavaScript that is not JSON is still code, and unregistered.
    expect(resolveExpression("{ count: 3 }")).toBeNull();
    expect(resolveExpression("[count]")).toBeNull();
    expect(resolveExpression("[1, 2")).toBeNull();
  });

  it("reads JSON as its value also where a registry compiled the text", () => {
    registerClient({ expressions: { "[1]": () => [1] } });

    const first = resolveExpression("[1]")!({});
    expect(first).toEqual([1]);
    // One value, not a new array per render.
    expect(resolveExpression("[1]")!({})).toBe(first);
  });

  it("compiles from source only through an installed source compiler", () => {
    expect(resolveExpression("a * 2")).toBeNull();

    installSourceCompiler(evalSourceCompiler);

    expect(compileExpression("a * 2", ["a"])(4)).toBe(8);
    expect(isExpressionSource("color: red;")).toBe(false);
  });
});
