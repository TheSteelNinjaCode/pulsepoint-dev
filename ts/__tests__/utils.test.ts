import { afterEach, describe, expect, it, vi } from "vitest";

import {
  decodeHtmlEntities,
  getScopeDescriptor,
  getScopeValues,
  isCompilableScopeKey,
  isNativeEventAttributeName,
  kebabToCamelCase,
  shallowEqual,
} from "../utils.js";

describe("utils", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("converts between kebab-case and camelCase", () => {
    expect(kebabToCamelCase("stroke-width")).toBe("strokeWidth");
    expect(kebabToCamelCase("alreadyCamel")).toBe("alreadyCamel");
  });

  it("distinguishes lowercase native events from kebab-case component props", () => {
    const button = document.createElement("button");
    const form = document.createElement("form");

    expect(isNativeEventAttributeName("onclick", button)).toBe(true);
    expect(isNativeEventAttributeName("oninput", button)).toBe(true);
    expect(isNativeEventAttributeName("onsubmit", form)).toBe(true);
    expect(isNativeEventAttributeName("on-click", button)).toBe(false);
    expect(isNativeEventAttributeName("on-open-change", button)).toBe(false);
    expect(isNativeEventAttributeName("once", button)).toBe(false);
    expect(isNativeEventAttributeName("aria-label", button)).toBe(false);
  });

  it("decodes nested HTML entities", () => {
    expect(decodeHtmlEntities("count &amp;gt;= 2 &amp;amp;&amp;amp; ready")).toBe(
      "count >= 2 && ready",
    );
  });

  it("performs a shallow equality check with key-count guards", () => {
    expect(shallowEqual({ a: 1, b: 2 }, { a: 1, b: 2 })).toBe(true);
    expect(shallowEqual({ nested: { value: 1 } }, { nested: { value: 1 } })).toBe(
      false,
    );
    expect(shallowEqual({ a: 1 }, { a: 1, b: 2 })).toBe(false);
    expect(shallowEqual(null, { a: 1 })).toBe(false);
  });

  it("caches scope descriptors while reading live scope values", () => {
    const scope = { count: 1, label: "ready" };

    const first = getScopeDescriptor(scope);
    const second = getScopeDescriptor(scope);

    expect(second).toBe(first);
    expect(first.keys).toEqual(["count", "label"]);
    expect(first.keySig).toBe("count\0label");
    expect(getScopeValues(scope, first.keys)).toEqual([1, "ready"]);

    scope.count = 2;

    expect(getScopeValues(scope, first.keys)).toEqual([2, "ready"]);
  });

  it("filters reserved and malformed keys from scope descriptors", () => {
    const scope = {
      count: 1,
      _status: "ready",
      $id: "comp_1",
      function: "bad",
      class: "bad",
      "xmlns:default": "http://www.w3.org/2000/svg",
      "data-value": "raw",
    };

    expect(isCompilableScopeKey("count")).toBe(true);
    expect(isCompilableScopeKey("function")).toBe(false);
    expect(isCompilableScopeKey("xmlns:default")).toBe(false);
    expect(isCompilableScopeKey("data-value")).toBe(false);

    const descriptor = getScopeDescriptor(scope);

    expect(descriptor.keys).toEqual(["count", "_status", "$id"]);
    expect(getScopeValues(scope, descriptor.keys)).toEqual([1, "ready", "comp_1"]);
  });
});
