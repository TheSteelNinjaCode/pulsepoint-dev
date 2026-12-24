import { afterEach, describe, expect, it } from "vitest";
import { createAppHarness, settle } from "./fixtures/app-harness.js";

// What a tag passes is a record its site keeps: no element holds it as
// markup, and a component renders it where its `<slot>` stands.

const app = createAppHarness();
afterEach(() => app.teardown());

const texts = (selector: string) =>
  [...document.querySelectorAll(selector)].map((el) => el.textContent!.replace(/\s+/g, " ").trim());
const click = async (selector: string, index = 0) => {
  (document.querySelectorAll(selector)[index] as HTMLElement).click();
  await settle();
};

/** Every `<template>` in the page that is not a loop, template contents included. */
function templatesHeld(root: ParentNode = document.body): string[] {
  const found: string[] = [];
  for (const template of root.querySelectorAll("template")) {
    if (!template.hasAttribute("pp-for")) found.push(template.outerHTML);
    found.push(...templatesHeld(template.content));
  }
  return found;
}

describe("the children a tag passes", () => {
  it("are rendered where the slot stands, with no element holding them as markup", async () => {
    app.mount({
      "src/components/Card.html": `<section class="card"><header><slot name="head">no head</slot></header><div class="body"><slot /></div><div class="again"><slot /></div></section>`,
      "src/app/index.html": `<!-- import Card from "@/components/Card.html" -->
        <main>
          <x-card><b slot="head" class="h">{title}</b><p class="kid">{count}</p></x-card>
          <x-card><p class="kid">plain</p></x-card>
          <button id="inc" onclick="setCount(count + 1)">+</button>
          <script>const [count, setCount] = pp.state(0); const title = "T";</script>
        </main>`,
    });
    await settle();
    expect(templatesHeld()).toEqual([]);
    expect(texts("header")).toEqual(["T", "no head"]);
    // A second `<slot>` of the same name renders the same children again.
    expect(texts(".body .kid")).toEqual(["0", "plain"]);
    expect(texts(".again .kid")).toEqual(["0", "plain"]);

    await click("#inc");
    expect(texts(".body .kid")).toEqual(["1", "plain"]);
    expect(texts(".again .kid")).toEqual(["1", "plain"]);
    expect(templatesHeld()).toEqual([]);
    expect(app.console).toEqual([]);
  });

  it("pass on what their writer holds, where its own slot stands among them", async () => {
    app.mount({
      "src/components/Inner.html": `<div class="inner"><slot /></div>`,
      "src/components/Outer.html": `<!-- import Inner from "./Inner.html" -->
        <div class="outer"><x-inner><h3 class="own">{label}</h3><slot>nothing given</slot><i class="tail">{label}!</i></x-inner>
        <script>const label = pp.props.label;</script></div>`,
      "src/app/index.html": `<!-- import Outer from "@/components/Outer.html" -->
        <main>
          <x-outer label="a"><p class="kid" onclick="setPicked(word)">{word}</p></x-outer>
          <x-outer label="b"></x-outer>
          <span id="picked">{picked}</span>
          <button id="next" onclick="setWord('two')">next</button>
          <script>const [word, setWord] = pp.state("one"); const [picked, setPicked] = pp.state("");</script>
        </main>`,
    });
    await settle();
    expect(texts(".inner")).toEqual(["aonea!", "bnothing givenb!"]);

    // The children passed on are still the page's: its state, its handler.
    await click("#next");
    expect(texts(".inner")).toEqual(["atwoa!", "bnothing givenb!"]);
    await click(".kid");
    expect(texts("#picked")).toEqual(["two"]);
    expect(templatesHeld()).toEqual([]);
    expect(app.console).toEqual([]);
  });

  it("pass rows on inside a table, where no element but a row may stand", async () => {
    app.mount({
      "src/components/Grid.html": `<table class="grid"><tbody><slot /></tbody></table>`,
      "src/components/Sheet.html": `<!-- import Grid from "./Grid.html" -->
        <div class="sheet"><x-grid><tr class="first"><td>{pp.props.title}</td></tr><slot><tr class="none"><td>empty</td></tr></slot></x-grid></div>`,
      "src/app/index.html": `<!-- import Sheet from "@/components/Sheet.html" -->
        <main>
          <x-sheet title="A"><template pp-for="row in rows"><tr class="row" key="{row}"><td>{row}</td></tr></template></x-sheet>
          <x-sheet title="B"></x-sheet>
          <button id="add" onclick="setRows([...rows, 'z'])">add</button>
          <script>const [rows, setRows] = pp.state(["x", "y"]);</script>
        </main>`,
    });
    await settle();
    const rowsOf = (index: number) =>
      [...document.querySelectorAll("table")[index].querySelectorAll("tbody > tr")].map(
        (row) => `${row.className}:${row.textContent}`,
      );
    expect(rowsOf(0)).toEqual(["first:A", "row:x", "row:y"]);
    expect(rowsOf(1)).toEqual(["first:B", "none:empty"]);

    await click("#add");
    expect(rowsOf(0)).toEqual(["first:A", "row:x", "row:y", "row:z"]);
    expect(app.console).toEqual([]);
  });
});
