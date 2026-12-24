import { describe, expect, it } from "vitest";

describe("component script stack traces", () => {
  it("name the component instead of an anonymous eval", async () => {
    const { componentSourceName } = await import("../Component.js");
    expect(componentSourceName("page_33bf1147")).toBe("pp://component/page_33bf1147.js");
    expect(componentSourceName("a b/<c>")).toBe("pp://component/a_b__c_.js");
    expect(componentSourceName("")).toBe("pp://component/anonymous.js");
  });
});
