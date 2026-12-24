import { afterEach, describe, expect, it } from "vitest";

import { $, $$, click, createAppHarness, settle, text } from "./fixtures/app-harness.js";

// A bound key outside a list, as React reads it:
//   function Profile({ id }) { return <div key={id}><Counter /></div> }
// Another key is another element, mounted afresh with fresh state below it;
// the same key keeps the element. As a component's root, or as one of the
// elements at the top of its body, it renders as nodes.

const app = createAppHarness();
afterEach(() => app.teardown());

const COUNT = {
  "src/components/Count.html": `<b class="c" onclick="setN(n + 1)">{n}<script>const [n, setN] = pp.state(0);</script></b>`,
};

const mount = (show: string) => {
  app.mount({
    ...COUNT,
    "src/components/Show.html": `<!-- import Count from "./Count.html" -->${show}`,
    "src/app/index.html": `<!-- import Show from "@/components/Show.html" --><main><x-show></x-show></main>`,
  });
};

describe("a bound key outside a loop", () => {
  it("mounts a component's root afresh when its key changes, and keeps it while it does not", async () => {
    mount(`<div class="box" key="{k}" data-k="{k}"><x-count></x-count><i id="t">{t}</i><button id="key" onclick="setK(k + 1)">k</button><button id="tick" onclick="setT(t + 1)">t</button><script>const [k, setK] = pp.state(1); const [t, setT] = pp.state(0);</script></div>`);
    await settle();
    const box = $(".box");
    await click(".c");
    await click("#tick");
    expect([$(".box"), text(".c"), text("#t")]).toEqual([box, "1", "1"]);
    await click("#key");
    expect($(".box")).not.toBe(box);
    expect(box.isConnected).toBe(false);
    expect([text(".c"), text("#t"), $(".box").dataset.k]).toEqual(["0", "1", "2"]);
    expect($$(".box")).toHaveLength(1);
    expect(app.stringRendered).toEqual([]);
    expect(app.console).toEqual([]);
  });

  it("mounts one element at the top of a body afresh, leaving the others", async () => {
    mount(`<p id="head">{k}</p><div class="box" key="{k}"><x-count></x-count></div><button id="key" onclick="setK(k + 1)">k</button><script>const [k, setK] = pp.state(1);</script>`);
    await settle();
    const head = $("#head");
    const box = $(".box");
    await click(".c");
    await click("#key");
    expect([$("#head"), text("#head")]).toEqual([head, "2"]);
    expect($(".box")).not.toBe(box);
    expect(text(".c")).toBe("0");
    expect(Array.from($("x-show").children).map((el) => el.localName)).toEqual(["p", "div", "button"]);
    expect(app.stringRendered).toEqual([]);
    expect(app.console).toEqual([]);
  });
});

describe("a bound key on a component's tag, or below the top of a body", () => {
  // <Form key={userId} />, written anywhere outside a list.
  it("mounts a component afresh when its tag's key changes, and keeps it while it does not", async () => {
    mount(`<section class="s"><p class="p">{t}</p><x-count key="{k}"></x-count><button id="key" onclick="setK(k + 1)">k</button><button id="tick" onclick="setT(t + 1)">t</button><script>const [k, setK] = pp.state(1); const [t, setT] = pp.state(0);</script></section>`);
    await settle();
    const count = $(".c");
    await click(".c");
    await click("#tick");
    expect([$(".c"), text(".c"), text(".p")]).toEqual([count, "1", "1"]);
    await click("#key");
    expect($(".c")).not.toBe(count);
    expect(count.isConnected).toBe(false);
    expect(text(".c")).toBe("0");
    expect($$(".c")).toHaveLength(1);
    // The tag is where it was written, between the text and the buttons.
    expect(Array.from($(".s").children).map((child) => child.localName)).toEqual(["p", "x-count", "button", "button"]);
    expect(app.stringRendered).toEqual([]);
    expect(app.console).toEqual([]);
  });

  it("mounts an element below the top of a body afresh when its key changes", async () => {
    mount(`<section class="s"><div class="inner"><span class="k" key="{k}"><x-count></x-count></span></div><button id="key" onclick="setK(k + 1)">k</button><script>const [k, setK] = pp.state(1);</script></section>`);
    await settle();
    const span = $(".k");
    await click(".c");
    expect(text(".c")).toBe("1");
    await click("#key");
    expect($(".k")).not.toBe(span);
    expect(text(".c")).toBe("0");
    expect(app.stringRendered).toEqual([]);
    expect(app.console).toEqual([]);
  });

  it("leaves the key of a loop's row to the loop", async () => {
    mount(`<ul class="l"><template pp-for="item in items"><li key="{item}"><x-count></x-count></li></template></ul><button id="rev" onclick="setItems([...items].reverse())">r</button><script>const [items, setItems] = pp.state(["a", "b"]);</script>`);
    await settle();
    const [a, b] = $$(".l li");
    await click("#rev");
    expect($$(".l li")).toEqual([b, a]);
    expect(app.stringRendered).toEqual([]);
    expect(app.console).toEqual([]);
  });
});
