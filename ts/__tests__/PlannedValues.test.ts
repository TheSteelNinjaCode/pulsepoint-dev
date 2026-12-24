import { afterEach, describe, expect, it } from "vitest";

import { $, click, createAppHarness, settle, text } from "./fixtures/app-harness.js";

// Values that are not primitives, written by the plan as React writes them:
//   <p>{tags}</p>                 an array is its entries in order
//   <p title={tags}>              in an attribute too
//   <p>{null}{undefined}{false}</p>  nothing
//   <p>{{}}</p>                   omitted, with an error
//   <p hidden={{}}>               a boolean attribute: true
//   <input value={["a", "b"]}>   a control's value: its text, "a,b"
// No value hands a planned body to the string pipeline.

const app = createAppHarness();
afterEach(() => app.teardown());

const page = (body: string, script: string) => ({
  "src/components/Show.html": `<div class="show">${body}<script>${script}</script></div>`,
  "src/app/index.html": `<!-- import Show from "@/components/Show.html" --><main><x-show></x-show></main>`,
});

describe("a value that is not a primitive", () => {
  it("writes an array of primitives as its entries, in text and in attributes", async () => {
    app.mount(page(
      `<p id="t" title="{tags}" class="tag {tags}">{tags}</p><button id="more" onclick="setTags([...tags, 3, null, true])">more</button>`,
      `const [tags, setTags] = pp.state([1, "a", [2]]);`,
    ));
    await settle();
    const p = $("#t");
    expect([text("#t"), p.title, p.className]).toEqual(["1a2", "1a2", "tag 1a2"]);
    await click("#more");
    expect([text("#t"), p.title, p.className]).toEqual(["1a23", "1a23", "tag 1a23true"]);
    expect($("#t")).toBe(p);
    expect(app.stringRendered).toEqual([]);
    expect(app.console).toEqual([]);
  });

  it("writes nothing for null, undefined and booleans", async () => {
    app.mount(page(`<p id="t">[{a}{b}{c}]</p>`, `const a = null; const b = undefined; const c = false;`));
    await settle();
    expect(text("#t")).toBe("[]");
    expect(app.stringRendered).toEqual([]);
    expect(app.console).toEqual([]);
  });

  it("omits an object in text with the string pipeline's error, as nodes", async () => {
    app.mount(page(
      `<p id="t">{value}</p><button id="set" onclick="setValue(value === 1 ? { a: 1 } : 1)">set</button>`,
      `const [value, setValue] = pp.state(1);`,
    ));
    await settle();
    const p = $("#t");
    await click("#set");
    expect(text("#t")).toBe("");
    expect(app.console.some((line) => line.includes('Invalid template child of type "object" was omitted'))).toBe(true);
    app.console.length = 0;
    await click("#set");
    expect(text("#t")).toBe("1");
    expect($("#t")).toBe(p);
    expect(app.stringRendered).toEqual([]);
  });

  it("writes an object on a boolean attribute as true, and a control's value as its text", async () => {
    app.mount(page(
      `<p id="t" hidden="{flag}">{count}</p><input id="i" value="{flag}"><button id="obj" onclick="setFlag({})">obj</button><button id="arr" onclick="setFlag(['a', 'b'])">arr</button><button id="off" onclick="setFlag(false); setCount(count + 1)">off</button>`,
      `const [flag, setFlag] = pp.state(false); const [count, setCount] = pp.state(0);`,
    ));
    await settle();
    const p = $("#t");
    await click("#obj");
    expect(p.getAttribute("hidden")).toBe("");
    expect(($("#i") as HTMLInputElement).value).toBe("[object Object]");
    await click("#arr");
    expect(($("#i") as HTMLInputElement).value).toBe("a,b");
    await click("#off");
    expect([p.hasAttribute("hidden"), text("#t")]).toEqual([false, "1"]);
    expect($("#t")).toBe(p);
    expect(app.stringRendered).toEqual([]);
    expect(app.console).toEqual([]);
  });
});
