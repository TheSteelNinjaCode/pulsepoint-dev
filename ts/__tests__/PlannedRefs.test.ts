import { readFileSync } from "node:fs";
import { planMarkup } from "./fixtures/stage.js";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { Component } from "../Component.js";
import { $, click, createAppHarness, settle, text } from "./fixtures/app-harness.js";

// HTML has no ref, so `pp-ref` stays in the author's file. A body that writes
// one renders as nodes: the plan knows where the element is, and hands it to
// the ref by reference. The live element carries no `pp-ref` and no mark,
// as `<div ref={box}>` leaves nothing on the div in React.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

const app = createAppHarness();

afterEach(() => {
  app.teardown();
  vi.restoreAllMocks();
  delete (globalThis as any).__refLog;
});

const quiet = () => expect(app.console).toEqual([]);

/** Watches the string pipeline: a template compiled, or a render parsed and morphed. */
function stringPipeline() {
  const compile = vi.spyOn(Component.prototype as unknown as { reportUnrendered: (source?: string) => void }, "reportUnrendered");
  const morph = vi.spyOn(Component.prototype as unknown as { reportUnrendered: (html: string) => void }, "reportUnrendered");
  return () => compile.mock.calls.length + morph.mock.calls.length;
}

const refMarks = () =>
  Array.from(document.querySelectorAll("*")).flatMap((el) =>
    el.getAttributeNames().filter((name) => name === "pp-ref" || name.startsWith("data-pp-")).map((name) => `${name} on ${el.localName}`),
  );

const page = (imports: string[], body: string) =>
  imports.map((name) => `<!-- import ${name} from "@/components/${name}.html" -->`).join("\n") + `\n<main>${body}</main>`;

describe("refs in a planned body", () => {
  it("hands the element to a bare ref, a path ref and a callback ref", async () => {
    // const box = useRef(null); const refs = { field: useRef(null) };
    // <div ref={box} /> <input ref={refs.field} /> <b ref={(el) => log(el)} />
    const pipeline = stringPipeline();
    app.mount({
      "src/app/index.html": `<main>
        <div class="box" pp-ref="box">{label}</div>
        <input class="field" pp-ref="refs.field" />
        <b class="cb" pp-ref="{(el) => (globalThis.__refLog ??= []).push(el ? el.className : null)}">b</b>
        <button id="b" onclick="setLabel(box.current.className + ':' + refs.field.current.className)">read</button>
        <output id="o">{label}</output>
        <script>
          const box = pp.ref(null);
          const refs = { field: pp.ref(null) };
          const [label, setLabel] = pp.state("none");
        </script>
      </main>`,
    });
    await settle();
    await click("#b");
    expect(text("#o")).toBe("box:field");
    expect((globalThis as any).__refLog[0]).toBe("cb");
    expect(refMarks()).toEqual([]);
    expect(pipeline()).toBe(0);
    quiet();
  });

  it("gives several refs on one element the same element", async () => {
    app.mount({
      "src/app/index.html": `<main>
        <p class="p" pp-ref="{a}{b}">x</p>
        <button id="b" onclick="setOut(String(a.current === b.current && a.current.className))">read</button>
        <output id="o">{out}</output>
        <script>const a = pp.ref(null); const b = pp.ref(null); const [out, setOut] = pp.state("");</script>
      </main>`,
    });
    await settle();
    await click("#b");
    expect(text("#o")).toBe("p");
    expect(refMarks()).toEqual([]);
    quiet();
  });

  it("hands a ref on a component's tag the root that component renders", async () => {
    // const input = useRef(null); <TextField ref={input} />  (TextField forwards it to its <input>)
    const pipeline = stringPipeline();
    app.mount({
      "src/components/Card.html": `<div class="card"><section>{pp.props.title}</section></div>`,
      "src/app/index.html": page(
        ["Card"],
        `<x-card pp-ref="{card}" title="Hi"></x-card>
        <button id="b" onclick="setOut(card.current.className)">read</button>
        <output id="o">{out}</output>
        <script>const card = pp.ref(null); const [out, setOut] = pp.state("");</script>`,
      ),
    });
    await settle();
    await click("#b");
    expect(text("#o")).toBe("card");
    expect(refMarks()).toEqual([]);
    expect(pipeline()).toBe(0);
    quiet();
  });

  it("calls a callback ref again when the function is new, and detaches it when the component goes", async () => {
    app.mount({
      "src/app/index.html": `<main>
        <span class="s" pp-ref="{track}">{n}</span>
        <button id="b" onclick="setN(n + 1)">+</button>
        <script>
          const [n, setN] = pp.state(0);
          function track(el) { (globalThis.__refLog ??= []).push(el ? "on" : "off"); }
        </script>
      </main>`,
    });
    await settle();
    await click("#b");
    await click("#b");
    expect(text(".s")).toBe("2");
    // `track` is declared again by every render: a new ref, so the old one
    // is called with null and the new one with the element, as in React.
    expect((globalThis as any).__refLog).toEqual(["on", "off", "on", "off", "on"]);
    app.teardown();
    expect((globalThis as any).__refLog).toEqual(["on", "off", "on", "off", "on", "off"]);
  });

  it("renders the modal example as nodes, its dialog reached by its ref", async () => {
    // jsdom has no `showModal` or `close`; these do what the page sees of
    // them (the browser's own are covered live on /examples/modal).
    const dialog = HTMLDialogElement.prototype as { showModal?: () => void; close?: () => void };
    const had = { showModal: dialog.showModal, close: dialog.close };
    dialog.showModal ??= function (this: HTMLDialogElement) {
      this.open = true;
    };
    dialog.close ??= function (this: HTMLDialogElement) {
      if (!this.open) return;
      this.open = false;
      this.dispatchEvent(new Event("close"));
    };
    onTestFinished(() => {
      Object.assign(dialog, had);
    });
    const pipeline = stringPipeline();
    const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8");
    app.mount({
      "src/components/examples/Modal.html": read("src/components/examples/Modal.html"),
      "src/app/index.html": read("src/app/examples/modal/index.html"),
    });
    await settle();
    const box = $(".ex-modal") as HTMLDialogElement;
    expect(box.parentElement).toBe($("x-modal"));
    expect(box.open).toBe(false);
    await click("#ex-modal-open");
    await click("#ex-modal-inc");
    expect([box.open, text("#ex-modal-count"), text("#ex-modal-state")]).toEqual([true, "Count is 1", "open"]);
    await click(".ex-modal-close");
    expect([$(".ex-modal"), box.open, text("#ex-modal-open"), text("#ex-modal-state")]).toEqual([box, false, "Open (1)", "closed"]);
    expect(refMarks()).toEqual([]);
    expect(pipeline()).toBe(0);
    quiet();
  });

  it("reports a ref that names nothing in the file's scope", async () => {
    app.mount({ "src/app/index.html": `<main><i pp-ref="missing">x</i></main>` });
    await settle();
    expect(app.console.some((line) => line.includes(`Could not resolve pp-ref="missing"`))).toBe(true);
  });
});

describe("refs in rows and in children a tag passes", () => {
  it("binds a ref in a loop row, in each row", async () => {
    app.mount({
      "src/app/index.html": `<main><ul><template pp-for="item in items"><li key="{item}" pp-ref="{(el) => el && (globalThis.__refLog ??= []).push(el.textContent)}">{item}</li></template></ul>
        <script>const items = ["a", "b"];</script></main>`,
    });
    await settle();
    expect((globalThis as any).__refLog).toEqual(["a", "b"]);
    expect(app.stringRendered).toEqual([]);
    quiet();
  });

  it("plans the refs of a body, of a row and of children", () => {
    expect(planMarkup(`<div><i pp-ref="box">x</i></div>`)?.descriptor.refs).toEqual([
      { p: [0], names: ["box"] },
    ]);
    expect(planMarkup(`<div><i pp-ref="{a}{b}">x</i></div>`)?.descriptor.refs).toEqual([
      { p: [0], names: ["a", "b"] },
    ]);
    // A row's are the row's, by paths from it.
    expect(
      planMarkup(`<ul><template pp-for="x in xs"><li pp-ref="{r}">{x}</li></template></ul>`)
        ?.descriptor.loops?.[0].refs,
    ).toEqual([{ p: [], names: ["r"] }]);
    expect(planMarkup(`<i pp-ref="box">x</i>`, true)?.descriptor.refs).toEqual([
      { p: [0], names: ["box"] },
    ]);
  });
});
