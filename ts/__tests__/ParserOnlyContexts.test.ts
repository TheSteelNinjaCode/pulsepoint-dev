import { afterEach, describe, expect, it } from "vitest";

import { createAppHarness, settle, texts } from "./fixtures/app-harness.js";

// Under `<select>`, `<optgroup>` and `<colgroup>` the HTML parser and the DOM
// take no element but their own, a platform limit (E8). A component whose
// markup is one such element with no binding on it is that element; any
// other cannot stand there, renders nothing and says so.

const app = createAppHarness();

afterEach(() => app.teardown());

describe("a component under <select> or <colgroup>", () => {
  it("is its own <option> when its markup is one, with no binding on it", async () => {
    app.mount({
      "src/components/Choice.html": `<option>{pp.props.label}</option>`,
      "src/app/index.html": `<!-- import Choice from "@/components/Choice.html" -->
        <main><select id="pick"><x-choice label="One"></x-choice><x-choice label="Two"></x-choice></select></main>`,
    });
    await settle();

    expect(texts("#pick > option")).toEqual(["One", "Two"]);
    expect(document.querySelector("#pick x-choice")).toBeNull();
    expect(app.console.filter((line) => line.includes("[PP-ERROR]"))).toEqual([]);
  });

  it("cannot stand there as several nodes: it renders nothing and says why", async () => {
    app.mount({
      "src/components/Pair.html": `<option>a</option><option>b</option>`,
      "src/app/index.html": `<!-- import Pair from "@/components/Pair.html" -->
        <main><select id="pick"><option>first</option><x-pair></x-pair></select></main>`,
    });
    await settle();

    expect(texts("#pick > option")).toEqual(["first"]);
    const errors = app.console.filter((line) => line.includes("[PP-ERROR]"));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("was not mounted");
    expect(errors[0]).toContain("<select>");
  });

  it("cannot stand in a <colgroup> as several nodes either", async () => {
    app.mount({
      "src/components/Cols.html": `<col class="a"><col class="b">`,
      "src/app/index.html": `<!-- import Cols from "@/components/Cols.html" -->
        <main><table><colgroup id="cols"><x-cols></x-cols></colgroup><tbody><tr><td>1</td><td>2</td></tr></tbody></table></main>`,
    });
    await settle();

    expect(document.querySelectorAll("#cols col")).toHaveLength(0);
    expect(app.console.filter((line) => line.includes("was not mounted"))).toHaveLength(1);
  });
});
