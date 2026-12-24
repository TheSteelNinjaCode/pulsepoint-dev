import { beforeEach, describe, expect, it, vi } from "vitest";

import { AstParser } from "../AstParser.js";

describe("AstParser", () => {
  beforeEach(() => {
    AstParser.clearCaches();
  });

  it("extracts top-level bindings across supported declaration shapes", () => {
    const script = `
      const [count, setCount] = pp.state(0);
      const [total, dispatchTotal] = makePair((state, action) => state + action, 0);
      const title = "Pulse";
      const { label: renamedLabel, visible, title: displayTitle = "Untitled", nested: { value: nestedValue = 1 }, ...rest } = props;
      function submitForm() {}
      if (true) {
        const nested = 1;
      }
    `;

    const bindings = AstParser.extractStateBindings(script);

    expect(bindings).toEqual(
      expect.arrayContaining([
        "count",
        "setCount",
        "total",
        "dispatchTotal",
        "title",
        "displayTitle",
        "renamedLabel",
        "nestedValue",
        "visible",
        "rest",
        "submitForm",
      ]),
    );
    expect(bindings).not.toContain("nested");
  });

  it("binds array destructuring from any initializer, not just pp.state", () => {
    const script = `
      const [isPending, startTransition] = usePending();
      const [boundaryError, resetBoundary] = pp.errorBoundary();
      const [likes, addLike] = layered(0, (state, action) => state + action);
      const [, setterOnly] = pp.state(0);
      const [first = "fallback", ...remaining] = someTuple();
      const [{ id: nestedId }] = rows;
    `;

    const bindings = AstParser.extractStateBindings(script);

    expect(bindings).toEqual(
      expect.arrayContaining([
        "isPending",
        "startTransition",
        "boundaryError",
        "resetBoundary",
        "likes",
        "addLike",
        "setterOnly",
        "first",
        "remaining",
        "nestedId",
      ]),
    );
  });

  it("returns an empty binding list when parsing fails", () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(AstParser.extractStateBindings("const = broken")).toEqual([]);
    expect(errorSpy).toHaveBeenCalled();
  });

  it("validates expressions and rejects empty or malformed input", () => {
    const validExpression = AstParser.isValidExpression("items.filter(Boolean)");

    expect(validExpression).toBe(true);
    expect(AstParser.isValidExpression(" ")).toBe(false);
    expect(AstParser.isValidExpression("foo(")).toBe(false);
  });
});
