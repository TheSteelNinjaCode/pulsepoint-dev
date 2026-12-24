import { afterEach, describe, expect, it, vi } from "vitest";
import { planMarkup } from "./fixtures/stage.js";

import { Component } from "../Component.js";
import { $, $$, click, createAppHarness, settle, text, texts } from "./fixtures/app-harness.js";

// `<p>Hi {name} <b>!</b></p>`: text beside other children. Each bound run of
// text is its own Text node, held by reference and written with
// `text.data = …`, so the elements beside it are left as they are, as
// `<p>Hi {name} <b>!</b></p>` in JSX patches one text node.

const app = createAppHarness();

afterEach(() => {
  app.teardown();
  vi.restoreAllMocks();
});

const quiet = () => expect(app.console).toEqual([]);

/** Watches the string pipeline: a template compiled, or a render parsed and morphed. */
function stringPipeline() {
  const compile = vi.spyOn(Component.prototype as unknown as { reportUnrendered: (source?: string) => void }, "reportUnrendered");
  const morph = vi.spyOn(Component.prototype as unknown as { reportUnrendered: (html: string) => void }, "reportUnrendered");
  return () => compile.mock.calls.length + morph.mock.calls.length;
}

/** The element's child nodes, each as its text or its tag. */
const nodes = (selector: string) =>
  Array.from($(selector).childNodes).map((node) => (node.nodeType === Node.TEXT_NODE ? (node as Text).data : `<${(node as Element).localName}>`));

const page = (imports: string[], body: string) =>
  imports.map((name) => `<!-- import ${name} from "@/components/${name}.html" -->`).join("\n") + `\n<main>${body}</main>`;

describe("text beside other children in a planned body", () => {
  it("writes each bound run in its own text node, and leaves the elements beside it", async () => {
    const pipeline = stringPipeline();
    app.mount({
      "src/app/index.html": `<main>
        <p class="greet">Hi {name}, <b class="b">you</b> have {count} new <i>{count === 1 ? "message" : "messages"}</i>.</p>
        <button id="b" onclick="setName('Bob'); setCount(count + 1)">b</button>
        <script>const [name, setName] = pp.state("Ada"); const [count, setCount] = pp.state(1);</script>
      </main>`,
    });
    const bold = $(".b");
    const first = $(".greet").firstChild;
    expect(text(".greet")).toBe("Hi Ada, you have 1 new message.");
    expect(nodes(".greet")).toEqual(["Hi Ada, ", "<b>", " have 1 new ", "<i>", "."]);

    await click("#b");
    expect(text(".greet")).toBe("Hi Bob, you have 2 new messages.");
    expect($(".b")).toBe(bold);
    expect($(".greet").firstChild).toBe(first);
    expect(pipeline()).toBe(0);
    quiet();
  });

  it("writes text beside a body's top-level elements", async () => {
    // function Total({ n }) { return <>{n} items <button>clear</button></> }
    const pipeline = stringPipeline();
    app.mount({
      "src/components/Total.html": `<x-total-root>{pp.props.n} items <button class="clear" onclick="pp.props.onClear()">clear</button> left</x-total-root>`,
      "src/app/index.html": page(
        ["Total"],
        `<x-total n="{n}" on-clear="{() => setN(0)}"></x-total><button id="add" onclick="setN(n + 1)">+</button>
        <script>const [n, setN] = pp.state(3);</script>`,
      ),
    });
    expect(text("x-total")).toBe("3 items clear left");
    await click("#add");
    expect(text("x-total")).toBe("4 items clear left");
    await click(".clear");
    expect(text("x-total")).toBe("0 items clear left");
    expect(pipeline()).toBe(0);
    quiet();
  });

  it("keeps an empty run as its node, so it can be written again", async () => {
    app.mount({
      "src/app/index.html": `<main>
        <p class="p">{label}<b>!</b></p>
        <button id="b" onclick="setLabel(label === '' ? 'back' : '')">b</button>
        <script>const [label, setLabel] = pp.state("start");</script>
      </main>`,
    });
    await click("#b");
    expect(nodes(".p")).toEqual(["", "<b>"]);
    await click("#b");
    expect(text(".p")).toBe("back!");
    quiet();
  });

  it("writes text beside the children a component places", async () => {
    // function Panel({ title, children }) { return <p>{title}: {children} ({count})</p> }
    const pipeline = stringPipeline();
    app.mount({
      "src/components/Panel.html": `<div><p class="panel">{pp.props.title}: <slot /> ({count})</p>
        <button class="inc" onclick="setCount(count + 1)">+</button>
        <script>const [count, setCount] = pp.state(0);</script></div>`,
      "src/app/index.html": page(
        ["Panel"],
        `<x-panel title="{title}"><em class="kid">{word}</em></x-panel>
        <button id="b" onclick="setTitle('Later'); setWord('there')">b</button>
        <script>const [title, setTitle] = pp.state("Now"); const [word, setWord] = pp.state("here");</script>`,
      ),
    });
    const kid = $(".kid");
    expect(text(".panel")).toBe("Now: here (0)");
    await click(".inc");
    expect(text(".panel")).toBe("Now: here (1)");
    await click("#b");
    expect(text(".panel")).toBe("Later: there (1)");
    expect($(".kid")).toBe(kid);
    expect(pipeline()).toBe(0);
    quiet();
  });

  it("writes text beside elements in a list's rows and in the children a tag passes", async () => {
    const pipeline = stringPipeline();
    app.mount({
      "src/components/Card.html": `<div class="card"><slot /></div>`,
      "src/app/index.html": page(
        ["Card"],
        `<ul><template pp-for="item in items"><li key="{item.id}" class="row">{item.name} has <b>{item.n}</b> left</li></template></ul>
        <x-card>Hello <b class="who">{who}</b>, {greeting}</x-card>
        <button id="b" onclick="setItems(items.map((i) => ({ ...i, n: i.n - 1 }))); setWho('Bob'); setGreeting('bye')">b</button>
        <script>
          const [items, setItems] = pp.state([{ id: 1, name: "a", n: 2 }, { id: 2, name: "b", n: 5 }]);
          const [who, setWho] = pp.state("Ada");
          const [greeting, setGreeting] = pp.state("hi");
        </script>`,
      ),
    });
    const rows = $$(".row");
    expect(texts(".row")).toEqual(["a has 2 left", "b has 5 left"]);
    expect(text(".card")).toBe("Hello Ada, hi");
    await click("#b");
    expect(texts(".row")).toEqual(["a has 1 left", "b has 4 left"]);
    expect($$(".row")).toEqual(rows);
    expect(text(".card")).toBe("Hello Bob, bye");
    expect(pipeline()).toBe(0);
    quiet();
  });

  it("plans one run per bound text node, and none for static text", () => {
    const plan = planMarkup(`<p>Hi {name} <b>!</b> static <i>x</i>{n}</p>`);
    expect(plan?.descriptor.runs).toBe(1);
    expect(plan?.descriptor.slots).toEqual([
      { kind: "run", p: [], n: 0, w: "Hi {name} ", parts: ["Hi ", 0, " "] },
      { kind: "run", p: [], n: 4, w: "{n}", parts: [1] },
    ]);
  });

  it("still renders text beside elements through the string pipeline where the plan stops", async () => {
    // A row of several elements is not planned yet (B1).
    app.mount({
      "src/app/index.html": `<main><dl><template pp-for="item in items"><dt>{item} is <b>{item.length}</b></dt><dd>x</dd></template></dl>
        <script>const items = ["ab", "c"];</script></main>`,
    });
    await settle();
    expect(texts("dt")).toEqual(["ab is 2", "c is 1"]);
    quiet();
  });
});
