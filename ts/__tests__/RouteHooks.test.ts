import { describe, expect, it } from "vitest";
import { installParams } from "../RouteHooks.js";

describe("route description contract", () => {
  it.each([null, true, [], "bad", { id: 1 }, { parts: [] }, { parts: ["a", 2] }])(
    "rejects malformed params %j before mounting the page",
    (value) => expect(() => installParams(value)).toThrow(TypeError),
  );
});
