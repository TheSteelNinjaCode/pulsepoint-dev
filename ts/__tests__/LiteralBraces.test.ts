import { afterEach, describe, expect, it } from "vitest";

import { $, $$, click, createAppHarness, settle, text, texts } from "./fixtures/app-harness.js";

// A brace an author wants on the page is written as HTML writes any
// character: a reference, `&#123;x&#125;` or `&lbrace;x&rbrace;`. It shows as
// `{x}` and is never a binding, wherever it is written: text, an attribute,
// a loop row, a component's own markup, or a prop on a tag.

const app = createAppHarness();

afterEach(() => app.teardown());

describe("a brace written as a character reference", () => {
  it("is text in a page, an attribute and a loop row, across renders", async () => {
    app.mount({
      "src/app/index.html": `<main>
        <span id="a" title="t &#123;y&#125;">&#123;x&#125; &lbrace;z&rbrace;</span><b id="n">{n}</b>
        <template pp-for="r in [1, 2]"><i class="r" key="{r}">&#123;r&#125;{r}</i></template>
        <button id="up" onclick="setN(n + 1)">u</button>
        <script>const [n, setN] = pp.state(1);</script></main>`,
    });
    await settle();
    expect(text("#a")).toBe("{x} {z}");
    expect($("#a").getAttribute("title")).toBe("t {y}");
    expect(texts(".r")).toEqual(["{r}1", "{r}2"]);

    await click("#up");
    expect(text("#n")).toBe("2");
    expect(text("#a")).toBe("{x} {z}");
    expect($("#a").getAttribute("title")).toBe("t {y}");
    expect(texts(".r")).toEqual(["{r}1", "{r}2"]);
    expect(app.console).toEqual([]);
  });

  it("is text in a component's own markup, with or without a script", async () => {
    app.mount({
      "src/components/Plain.html": `<p class="plain">&#123;own&#125;</p>`,
      "src/components/Scripted.html": `<p class="scripted">&#123;own&#125; {n}<script>const [n] = pp.state(3);</script></p>`,
      "src/app/index.html": `<!-- import Plain from "@/components/Plain.html" -->
        <!-- import Scripted from "@/components/Scripted.html" -->
        <main><x-plain></x-plain><x-scripted></x-scripted></main>`,
    });
    await settle();
    expect(text(".plain")).toBe("{own}");
    expect(text(".scripted")).toBe("{own} 3");
    expect(app.console).toEqual([]);
  });

  it("is a brace of the value in a prop, alone or beside a binding, and leaves nothing on the tag", async () => {
    app.mount({
      "src/components/Badge.html": `<span class="badge" title="{pp.props.title}">{pp.props.title}</span>`,
      "src/app/index.html": `<!-- import Badge from "@/components/Badge.html" -->
        <main><x-badge title="@&#123;admin&#125;"></x-badge><x-badge title="@&#123;admin&#125;{n}"></x-badge>
        <button id="up" onclick="setN(n + 1)">u</button>
        <script>const [n, setN] = pp.state(1);</script></main>`,
    });
    await settle();
    expect(texts(".badge")).toEqual(["@{admin}", "@{admin}1"]);

    await click("#up");
    expect(texts(".badge")).toEqual(["@{admin}", "@{admin}2"]);
    expect($$(".badge").map((badge) => badge.getAttribute("title"))).toEqual(["@{admin}", "@{admin}2"]);
    // The tag carries what its author wrote and nothing the renderer keeps.
    expect($$("x-badge").flatMap((badge) => badge.getAttributeNames().filter((name) => name.startsWith("pp-")))).toEqual([]);
    expect(app.console).toEqual([]);
  });
});

// A server writes a value's `&` as `&amp;`, so a value holding the text
// `&#123;` arrives as `&amp;#123;`. That is the text `&#123;`, as HTML reads
// it, and never a brace: every string shows as its writer wrote it.
describe("an escaped brace reference", () => {
  for (const compiled of [false, true]) {
    const served = createAppHarness({ compiled });
    afterEach(() => served.teardown());

    it(`is the reference's text wherever it is written${compiled ? ", compiled" : ""}`, async () => {
      served.mount({
        "src/components/Badge.html": `<span class="badge" title="{pp.props.title}">{pp.props.title}</span>`,
        "src/components/Plain.html": `<p class="plain" title="&amp;#123;o&amp;#125;">&amp;#123;own&amp;#125; &amp;amp;#123;</p>`,
        "src/app/index.html": `<!-- import Badge from "@/components/Badge.html" -->
          <!-- import Plain from "@/components/Plain.html" -->
          <main><span id="a" title="&amp;#123;y&amp;#125; &#123;">&amp;#123;x&amp;#125; &#123; &amp;amp;#123; &amp;lbrace;</span><b id="n">{n}</b>
          <x-badge title="&amp;#123;a&amp;#125; &#123;"></x-badge><x-badge title="&amp;#123;a&amp;#125; &#123;{n}"></x-badge><x-plain></x-plain>
          <template pp-for="r in [1]"><i class="r" key="{r}" title="&amp;#123;r&amp;#125;">&amp;#123;r&amp;#125; &#123;{r}</i></template>
          <button id="up" onclick="setN(n + 1)">u</button>
          <script>const [n, setN] = pp.state(1);</script></main>`,
      });
      await settle();

      const read = () => ({
        text: text("#a"),
        title: $("#a").getAttribute("title"),
        props: texts(".badge"),
        own: [text(".plain"), $(".plain").getAttribute("title")],
        row: [text(".r"), $(".r").getAttribute("title")],
      });
      const expected = (n: number) => ({
        text: "&#123;x&#125; { &amp;#123; &lbrace;",
        title: "&#123;y&#125; {",
        props: ["&#123;a&#125; {", `&#123;a&#125; {${n}`],
        own: ["&#123;own&#125; &amp;#123;", "&#123;o&#125;"],
        row: ["&#123;r&#125; {1", "&#123;r&#125;"],
      });
      expect(read()).toEqual(expected(1));

      await click("#up");
      expect(read()).toEqual(expected(2));
      expect(served.console).toEqual([]);
    });
  }
});
