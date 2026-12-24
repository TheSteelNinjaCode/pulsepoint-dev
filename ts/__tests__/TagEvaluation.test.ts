import { beforeEach, describe, expect, it, vi } from "vitest";

import { AstParser } from "../AstParser.js";
import { TagEvaluation } from "../TagEvaluation.js";
import { createScopeBundle } from "../utils.js";

// Minimal stand-in for Component.getCachedFunction so the manager can be
// exercised in isolation.
const getCachedFunction = (
  cache: Map<string, Function>,
  expr: string,
  keys: string[],
  keySig: string,
  _maxSize: number,
): Function => {
  const cacheKey = expr + "|" + keySig;
  let fn = cache.get(cacheKey);
  if (!fn) {
    fn = new Function(...keys, `"use strict"; return (${expr});`);
    cache.set(cacheKey, fn);
  }
  return fn;
};

const makeManager = () =>
  new TagEvaluation("test-component", getCachedFunction);

describe("TagEvaluation.interpolateAttrString", () => {
  beforeEach(() => {
    AstParser.clearCaches();
    vi.restoreAllMocks();
  });

  it("interpolates a valid expression placeholder", () => {
    const manager = makeManager();
    expect(manager.interpolateAttrString("text-{color}-500", { color: "red" })).toBe(
      "text-red-500",
    );
  });

  it("interpolates a ternary even though it contains a colon", () => {
    const manager = makeManager();
    expect(
      manager.interpolateAttrString("{active ? 'on' : 'off'}", { active: true }),
    ).toBe("on");
  });

  it("leaves an inline JSON object literal untouched instead of evaluating it", () => {
    const manager = makeManager();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const json = '{"revenue":{"label":"Revenue","color":"var(--chart-1)"}}';
    expect(manager.interpolateAttrString(json, {})).toBe(json);
    // No PP-WARN: it is recognized as data, not a broken expression.
    expect(warn).not.toHaveBeenCalled();
  });

  it("leaves inner JSON objects inside an array literal untouched", () => {
    const manager = makeManager();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const json = '[{"month":"Jan","revenue":186},{"month":"Feb","revenue":305}]';
    expect(manager.interpolateAttrString(json, {})).toBe(json);
    expect(warn).not.toHaveBeenCalled();
  });

  it("still warns when a genuine expression throws at runtime", () => {
    const manager = makeManager();
    const warn = vi.spyOn(console, "error").mockImplementation(() => {});

    // Valid syntax, but `missing` is undefined so the member access throws.
    expect(manager.interpolateAttrString("{missing.value}", {})).toBe("");
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toMatch(
      /^\[PP-ERROR\] Failed attribute interpolation for \{missing\.value\} in .*Declare missing in the file's <script>/,
    );
    expect(warn.mock.calls[0][2]).toEqual({
      component: expect.any(String),
      expression: "missing.value",
    });
  });
});

describe("TagEvaluation.applyBoundaryBindings boolean attrs", () => {
  beforeEach(() => {
    AstParser.clearCaches();
    vi.restoreAllMocks();
  });

  const applyHidden = (expr: string, scope: Record<string, any>): HTMLElement => {
    const manager = makeManager();
    const el = document.createElement("div");
    const binding = `{${expr}}`;
    el.setAttribute("hidden", binding);
    manager.applyBoundaryBindings(
      el,
      { hidden: binding },
      createScopeBundle(scope),
    );
    return el;
  };

  it("removes a boolean attr when the expression is an empty string (falsy)", () => {
    // false || false || '' -> '' : falsy, so the element must be visible.
    const el = applyHidden("a || b || c", { a: false, b: false, c: "" });
    expect(el.hasAttribute("hidden")).toBe(false);
  });

  it("removes a boolean attr for other falsy non-booleans (0, NaN)", () => {
    expect(applyHidden("n", { n: 0 }).hasAttribute("hidden")).toBe(false);
    expect(applyHidden("n", { n: NaN }).hasAttribute("hidden")).toBe(false);
  });

  it("sets a boolean attr for a truthy non-boolean value", () => {
    expect(applyHidden("s", { s: "x" }).hasAttribute("hidden")).toBe(true);
  });

  it("still honors real boolean values", () => {
    expect(applyHidden("b", { b: true }).hasAttribute("hidden")).toBe(true);
    expect(applyHidden("b", { b: false }).hasAttribute("hidden")).toBe(false);
  });

  it("commits a truthy string value on a boolean attr (component prop passing)", () => {
    // e.g. selected="{selectedDate}" on a component boundary must keep its
    // string value, not be flattened to "".
    const el = applyHidden("s", { s: "keep-me" });
    expect(el.getAttribute("hidden")).toBe("keep-me");
  });

  it("leaves a non-primitive (object) binding as the raw string", () => {
    // Objects fall through untouched so prop computation can re-evaluate the
    // raw binding, e.g. selected="{selectedRange}" -> object prop.
    const manager = makeManager();
    const el = document.createElement("div");
    el.setAttribute("selected", "{range}");
    manager.applyBoundaryBindings(
      el,
      { selected: "{range}" },
      createScopeBundle({ range: { from: "a", to: "b" } }),
    );
    expect(el.getAttribute("selected")).toBe("{range}");
  });
});
