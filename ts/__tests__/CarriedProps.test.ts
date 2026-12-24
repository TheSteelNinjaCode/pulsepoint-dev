import { afterEach, describe, expect, it } from "vitest";

import { $, $$, click, createAppHarness, settle } from "./fixtures/app-harness.js";

// React evaluates what is written on a component's tag where it is written and
// hands the component the values; the component decides which element gets
// them. What a tag carries is a prop and nothing else:
//
//   <x-date-input value="{from}"
//                 onchange="{(event) => setFrom(event.currentTarget.value)}">
//
//   <span class="date-input">
//     <input value="{pp.props.value}" onchange="pp.props.onchange?.(event)">
//
// `from` and `setFrom` are the writer's names, evaluated in the writer's
// scope. The component reads values, never the writer's names.

const app = createAppHarness();

const input = () => $<HTMLInputElement>("input.inner");
/** The component's element, and the root its own markup writes inside it. */
const element = () => $("x-date-input");
const root = () => $("x-date-input > .date-input");
const carried = (el: Element) =>
  el.getAttributeNames().filter((name) => name.startsWith("pp-"));
const change = async (el: HTMLInputElement, value: string) => {
  el.value = value;
  el.dispatchEvent(new Event("change", { bubbles: true }));
  await settle();
};

describe("a prop carried to a component without being its root's attribute", () => {
  afterEach(() => app.teardown());

  // The component declares `setFrom` and `from` itself, on purpose: a
  // writer's expression must never read them.
  const DATE_INPUT = `
    <span class="date-input">
      <script>
        const [opened, setOpened] = pp.state(0);
        const from = "the component's own";
        function setFrom() { throw new Error("the component's setFrom ran"); }
        function toggle() { setOpened(opened + 1); }
      </script>
      <input class="inner" type="text"
        value="{pp.props.value ?? ''}"
        disabled="{pp.props.disabled}"
        title="{pp.props.title}"
        onchange="pp.props.onchange?.(event)"
        onclick="toggle()">
      <span class="opened">{opened}</span>
      <span class="own">{from}</span>
    </span>
  `;

  const page = (body: string, imports = ["DateInput"]) =>
    `${imports.map((name) => `<!-- import ${name} from "@/components/${name}.html" -->`).join("\n")}
      <div class="host">${body}</div>`;

  it("is evaluated in the writer's scope and follows its state", async () => {
    app.mount({
      "src/components/DateInput.html": DATE_INPUT,
      "src/app/index.html": page(`
        <script>
          const [from, setFrom] = pp.state("first");
          const [locked, setLocked] = pp.state(false);
        </script>
        <button class="word" onclick="setFrom('second')">word</button>
        <button class="lock" onclick="setLocked(true)">lock</button>
        <x-date-input value="{from}" disabled="{locked}" title="{from.toUpperCase()}"></x-date-input>
      `),
    });
    await settle();

    expect(input().value).toBe("first");
    expect(input().disabled).toBe(false);
    expect(input().getAttribute("title")).toBe("FIRST");
    expect($(".own")?.textContent).toBe("the component's own");

    await click(".word");
    expect(input().value).toBe("second");
    expect(input().getAttribute("title")).toBe("SECOND");

    await click(".lock");
    expect(input().disabled).toBe(true);
  });

  it("is never an attribute of the root", async () => {
    app.mount({
      "src/components/DateInput.html": DATE_INPUT,
      "src/app/index.html": page(`
        <script>const [from, setFrom] = pp.state("first");</script>
        <button class="word" onclick="setFrom('second')">word</button>
        <x-date-input value="{from}" hidden="{from === &quot;x&quot;}"></x-date-input>
      `),
    });
    await settle();

    // The root is the element the component's own markup writes. The tag's
    // element around it is the tag as its writer wrote it, and carries
    // nothing for the runtime.
    expect(carried(root())).toEqual([]);
    expect(root().hasAttribute("value")).toBe(false);
    expect(root().hasAttribute("hidden")).toBe(false);
    expect(root().getAttribute("class")).toBe("date-input");
    expect(carried(element())).toEqual([]);
    expect(element().hasAttribute("hidden")).toBe(false);

    await click(".word");
    expect(input().value).toBe("second");
    expect(carried(root())).toEqual([]);
    expect(root().hasAttribute("value")).toBe(false);
    expect(carried(element())).toEqual([]);
  });

  it("carries a handler as a function that runs in the writer's scope", async () => {
    app.mount({
      "src/components/DateInput.html": DATE_INPUT,
      "src/app/index.html": page(`
        <script>const [from, setFrom] = pp.state("first");</script>
        <span class="shown">{from}</span>
        <x-date-input value="{from}" onchange="{(event) => setFrom(event.currentTarget.value)}"></x-date-input>
      `),
    });
    await settle();

    await change(input(), "2026-12-08");

    expect($(".shown")?.textContent).toBe("2026-12-08");
    expect(input().value).toBe("2026-12-08");
    // The root has no listener of its own: the handler is the input's.
    expect(carried(root())).toEqual([]);
    expect(root().hasAttribute("onchange")).toBe(false);
    expect(carried(element())).toEqual([]);
    expect(element().hasAttribute("onchange")).toBe(false);
  });

  it("reads the writer's current state in a carried handler", async () => {
    app.mount({
      "src/components/DateInput.html": DATE_INPUT,
      "src/app/index.html": page(`
        <script>const [log, setLog] = pp.state("");</script>
        <span class="shown">{log}</span>
        <x-date-input onchange="{(event) => setLog(log + event.currentTarget.value)}"></x-date-input>
      `),
    });
    await settle();

    for (const typed of ["a", "b", "c"]) {
      await change(input(), typed);
    }
    expect($(".shown")?.textContent).toBe("abc");
  });

  it("keeps the component's own state and handlers beside it", async () => {
    app.mount({
      "src/components/DateInput.html": DATE_INPUT,
      "src/app/index.html": page(`
        <script>const [from, setFrom] = pp.state("a");</script>
        <button class="word" onclick="setFrom(from + 'b')">word</button>
        <x-date-input value="{from}"></x-date-input>
      `),
    });
    await settle();

    await click("input.inner");
    expect($(".opened")?.textContent).toBe("1");

    await click(".word");
    expect(input().value).toBe("ab");
    expect($(".opened")?.textContent).toBe("1");
  });

  it("names a prop in camelCase from the name the tag writes", async () => {
    app.mount({
      "src/components/DateInput.html": `<span class="date-input">
        <script>
          function pick() { pp.props.onPick("picked " + pp.props.range.max); }
        </script>
        <button class="pick" aria-label="{pp.props.ariaLabel}" onclick="pick()">pick</button>
      </span>`,
      "src/app/index.html": page(`
        <script>
          const [picked, setPicked] = pp.state("none");
          const range = { min: 1, max: 9 };
        </script>
        <span class="shown">{picked}</span>
        <x-date-input on-pick="{setPicked}" aria-label="{picked}" range="{range}"></x-date-input>
      `),
    });
    await settle();

    expect($(".pick")?.getAttribute("aria-label")).toBe("none");
    await click(".pick");
    expect($(".shown")?.textContent).toBe("picked 9");
    expect($(".pick")?.getAttribute("aria-label")).toBe("picked 9");
  });

  it("gives each row of a loop its own value and handler", async () => {
    app.mount({
      "src/components/Cell.html": `<li class="row">
        <script>const own = true;</script>
        <input class="cell" value="{pp.props.value}" onchange="pp.props.onchange?.(event)">
      </li>`,
      "src/app/index.html": page(
        `
        <script>
          const [rows, setRows] = pp.state([
            { id: 1, word: "one" },
            { id: 2, word: "two" },
          ]);
          function rename(id, word) {
            setRows(rows.map((row) => (row.id === id ? { ...row, word } : row)));
          }
        </script>
        <ul><template pp-for="row in rows">
          <x-cell key="{row.id}"
            value="{row.word}"
            onchange="{(event) => rename(row.id, event.currentTarget.value)}"></x-cell>
        </template></ul>
      `,
        ["Cell"],
      ),
    });
    await settle();

    const cells = () => $$<HTMLInputElement>("input.cell");
    expect(cells().map((cell) => cell.value)).toEqual(["one", "two"]);

    await change(cells()[1], "deux");

    expect(cells().map((cell) => cell.value)).toEqual(["one", "deux"]);
    // A row's value is the input's and nothing else's: it is never an
    // attribute of the component's root, and the handler is never an
    // attribute at all.
    expect($$("x-cell")).toHaveLength(2);
    [...$$("x-cell"), ...$$("x-cell > li.row")].forEach((cell) => {
      expect(cell.hasAttribute("onchange")).toBe(false);
      expect(carried(cell)).toEqual([]);
    });
    $$("x-cell > li.row").forEach((cell) => {
      expect(cell.hasAttribute("value")).toBe(false);
    });
  });

  it("gives every row of a long loop its prop under the prop's own name", async () => {
    // Rows after the first replay their props from the first row's schema.
    app.mount({
      "src/components/T.html": `<div class="t">
        <script>const label = pp.props.label; const [n] = pp.state(0);</script>
        {label}{n}
      </div>`,
      "src/app/index.html": page(
        `
        <script>
          const [items, setItems] = pp.state(["a", "b", "c", "d"]);
        </script>
        <button class="more" onclick="setItems([...items, 'e'])">more</button>
        <template pp-for="item in items">
          <x-t label="{item}" key="{item}"></x-t>
        </template>
      `,
        ["T"],
      ),
    });
    await settle();

    const labels = () => $$(".t").map((row) => (row.textContent ?? "").trim());
    expect(labels()).toEqual(["a0", "b0", "c0", "d0"]);

    await click(".more");
    expect(labels()).toEqual(["a0", "b0", "c0", "d0", "e0"]);
  });

  it("is evaluated by the writer of children, not the component around them", async () => {
    app.mount({
      "src/components/DateInput.html": DATE_INPUT,
      "src/components/Card.html": `<section class="card">
        <script>
          const from = "the card's own";
          function setFrom() { throw new Error("the card's setFrom ran"); }
        </script>
        <slot />
      </section>`,
      "src/app/index.html": page(
        `
        <script>const [from, setFrom] = pp.state("first");</script>
        <span class="shown">{from}</span>
        <x-card>
          <x-date-input value="{from}" onchange="{(event) => setFrom(event.currentTarget.value)}"></x-date-input>
        </x-card>
      `,
        ["DateInput", "Card"],
      ),
    });
    await settle();

    expect($(".card input.inner")).toBe(input());
    expect(input().value).toBe("first");
    await change(input(), "second");
    expect($(".shown")?.textContent).toBe("second");
    expect(input().value).toBe("second");
  });
});
