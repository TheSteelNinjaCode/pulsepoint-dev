import { describe, expect, it } from "vitest";

import { mergeTailwindClasses } from "../tailwind-merge.js";

describe("tailwind-merge helper", () => {
  it("keeps the last conflicting utility", () => {
    expect(
      mergeTailwindClasses("p-2 rounded-md", "p-4 rounded-full"),
    ).toBe("p-4 rounded-full");
  });

  it("ignores falsy class inputs", () => {
    expect(
      mergeTailwindClasses("px-3", false, null, undefined, "px-6"),
    ).toBe("px-6");
  });
});