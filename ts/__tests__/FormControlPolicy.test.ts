import { describe, expect, it } from "vitest";

import {
  isDateLikeInput,
  isValueEditingControl,
  supportsTextSelection,
} from "../FormControlPolicy.js";

describe("FormControlPolicy", () => {
  it("classifies date-like inputs consistently", () => {
    const input = document.createElement("input");

    for (const type of ["date", "datetime-local", "month", "time", "week"]) {
      input.type = type;
      expect(isDateLikeInput(input)).toBe(true);
    }

    input.type = "text";
    expect(isDateLikeInput(input)).toBe(false);
  });

  it("distinguishes selection controls from other value-editing controls", () => {
    const input = document.createElement("input");
    const textarea = document.createElement("textarea");

    input.type = "text";
    expect(supportsTextSelection(input)).toBe(true);
    expect(isValueEditingControl(input)).toBe(true);

    input.type = "number";
    expect(supportsTextSelection(input)).toBe(false);
    expect(isValueEditingControl(input)).toBe(true);

    input.type = "checkbox";
    expect(supportsTextSelection(input)).toBe(false);
    expect(isValueEditingControl(input)).toBe(false);

    expect(supportsTextSelection(textarea)).toBe(true);
    expect(isValueEditingControl(textarea)).toBe(true);
  });
});
