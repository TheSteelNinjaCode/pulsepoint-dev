import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Component } from "../Component.js";
import { boundaryIdOf } from "../ComponentBoundary.js";
import { TemplateCompiler } from "../TemplateCompiler.js";

import { $, createAppHarness, settle } from "./fixtures/app-harness.js";
import { site, planMarkup } from "./fixtures/stage.js";
import { scopeNamed } from "./fixtures/components.js";

const app = createAppHarness();

const flushMicrotasks = async () => {
  await Promise.resolve();
  await Promise.resolve();
};

/**
 * Covers the component body plan: a component whose body is plain
 * attribute/text bindings under one element root commits re-renders (and its
 * mount) by writing evaluated values straight to the live DOM, skipping the
 * parse + morph. The observable contract:
 *  - committed DOM is identical to what the string pipeline produces,
 *  - DOM node identity is preserved across plan-committed renders,
 *  - the parse + morph path (`reportUnrendered`) is not entered while the plan
 *    holds, and IS entered whenever anything disqualifies a render,
 *  - fallbacks reproduce string-pipeline semantics exactly (non-primitive
 *    values, throwing expressions, externally mutated DOM).
 */
describe("component body plan", () => {
  beforeEach(() => {
    TemplateCompiler.clearCache();
  });

  afterEach(() => app.teardown());

  /**
   * Mounts `page` as the route's page (with the components it imports) and
   * returns the page's own element, whose body is what the file wrote.
   */
  const mount = async (page: string, components: Record<string, string> = {}) => {
    app.mount({ ...components, "src/app/index.html": page });
    await settle();
    const el = $("pulse-route-0");
    return { el, scope: () => scopeNamed(boundaryIdOf(el)!)! };
  };

  const domDiffSpy = () =>
    vi.spyOn(
      Component.prototype as unknown as { reportUnrendered: (html: string) => void },
      "reportUnrendered",
    );

  it("compiles a plan for a plain body and rejects non-plan bodies", () => {
    expect(
      planMarkup(
        `<span class="chip {tone}" data-count="{count}">{label}</span>`,
      ),
    ).not.toBeNull();

    // A body of several elements is planned from the component's element.
    const several = planMarkup(
      `<i>{a}</i> static <b class="x {tone}">b</b>`,
    );
    expect(several?.descriptor.bodyRoots).toEqual(["I", "B"]);
    expect(several?.descriptor.rootTag).toBe("");
    expect(several?.descriptor.slots.map((slot) => slot.p)).toEqual([[0], [1]]);

    // A native handler is constant markup: planned, and never an expression.
    const handled = planMarkup(
      `<div><button onclick="{go()}" title="{tip}">x</button></div>`,
    );
    expect(handled?.descriptor.events).toBe(1);
    expect(handled?.exprs).toEqual(["tip"]);
    expect(
      planMarkup(`<p>{label}</p>`)?.descriptor
        .events,
    ).toBeUndefined();

    // A form control's value is a property the plan writes.
    expect(
      planMarkup(`<div><input value="{v}"></div>`)?.descriptor.slots,
    ).toEqual([{ kind: "control", p: [0], name: "value", v: 0 }]);
    // Directives, boundaries, a bound top-level key and non-native `on*`
    // names reject.
    // A loop whose row is one element or several is planned; one the plan
    // cannot hold (a loop in the row) leaves the body unplanned.
    const looped = planMarkup(
      `<div><template pp-for="(x, i) in xs"><i key="{x}" class="{tone}">{i}: {x}</i></template></div>`,
    );
    expect(looped?.descriptor.loops).toEqual([
      expect.objectContaining({ p: [0], iterator: "x", index: "i", collection: "xs", key: "x", exprs: ["tone", "i", "x"] }),
    ]);
    // Several elements per row: the first step of each path is the row's element.
    expect(
      planMarkup(
        `<div><template pp-for="x in xs"><i>{x}</i><b>{x}</b></template></div>`,
      )?.descriptor.loops,
    ).toEqual([expect.objectContaining({ several: 1, key: null, slots: [expect.objectContaining({ p: [0] }), expect.objectContaining({ p: [1] })] })]);
    // Its key is one, on the first element.
    expect(
      planMarkup(
        `<div><template pp-for="x in xs"><i key="{x}">{x}</i><b key="{x}">{x}</b></template></div>`,
      ),
    ).toBeNull();
    expect(
      planMarkup(
        `<div><template pp-for="x in xs"><p><template pp-for="y in x">{y}</template></p></template></div>`,
      ),
    ).toBeNull();
    expect(
      planMarkup(
        `<div><article ${site("c")}>x</article></div>`,
      ),
    ).toBeNull();
    expect(
      planMarkup(`<i key="{id}">a</i><i>b</i>`),
    ).toBeNull();
    // Text beside top-level elements is a run of its own Text node.
    expect(
      planMarkup(`{label} <i>a</i><i>b</i>`)?.descriptor.slots,
    ).toEqual([{ kind: "run", p: [], n: 0, w: "{label} ", parts: [0, " "] }]);
    expect(
      planMarkup(
        `<div><button on-pick="{go}">x</button></div>`,
      ),
    ).toBeNull();
  });

  it("mounts and re-renders a body of several elements with handlers through the plan", async () => {
    // A file that writes several elements side by side: the component's
    // body is those elements, under the component's own element.
    const spy = domDiffSpy();
    (globalThis as any).__planHandlerRuns = 0;
    const { el } = await mount(
      `
        <span class="label" title="{label}">{label}</span><b class="n">{n}</b>
        <button type="button" class="inc" onclick="bump()">+</button>
        <script>
          const [n, setN] = pp.state(0);
          const label = "Row " + n;
          function bump() { globalThis.__planHandlerRuns++; setN(n + 1); }
        </script>`,
    );

    expect(spy).not.toHaveBeenCalled();
    expect(el.querySelector("script")).toBeNull();
    const label = el.querySelector(".label")!;
    const count = el.querySelector(".n")!;
    const button = el.querySelector<HTMLButtonElement>(".inc")!;
    expect(label.textContent).toBe("Row 0");
    expect(label.getAttribute("title")).toBe("Row 0");
    expect(count.textContent).toBe("0");
    // Rendering never runs the handler; a click runs it once.
    expect((globalThis as any).__planHandlerRuns).toBe(0);

    button.click();
    await flushMicrotasks();
    button.click();
    await flushMicrotasks();
    expect((globalThis as any).__planHandlerRuns).toBe(2);
    expect(count.textContent).toBe("2");
    expect(label.textContent).toBe("Row 2");
    expect(label.getAttribute("title")).toBe("Row 2");
    expect(el.querySelector(".label")).toBe(label);
    expect(el.querySelector(".inc")).toBe(button);
    expect(spy).not.toHaveBeenCalled();

    spy.mockRestore();
    delete (globalThis as any).__planHandlerRuns;
  });

  it("mounts the body again when a top-level element of it was added or replaced", async () => {
    const { el, scope } = await mount(
      `
        <script>const [n, setN] = pp.state(0);</script>
        <i class="a">{n}</i><b class="b">{n}</b>`,
    );
    const setN = scope().setN as any;
    const spy = domDiffSpy();

    setN(1);
    await flushMicrotasks();
    expect(spy).not.toHaveBeenCalled();
    expect(el.querySelector(".b")!.textContent).toBe("1");

    // Something outside the runtime adds a top-level element: the plan's
    // paths no longer mean what they did, so the body is mounted again from
    // its definition, which also leaves the stranger out. The state stays.
    const before = el.querySelector(".b");
    el.insertBefore(document.createElement("u"), el.querySelector(".b"));
    setN(2);
    await flushMicrotasks();
    expect(spy).not.toHaveBeenCalled();
    expect(el.querySelector("u")).toBeNull();
    expect(el.querySelector(".b")).not.toBe(before);
    expect(el.querySelector(".a")!.textContent).toBe("2");
    expect(el.querySelector(".b")!.textContent).toBe("2");

    // And the plan writes the new body from then on.
    const remounted = el.querySelector(".b");
    setN(3);
    await flushMicrotasks();
    expect(spy).not.toHaveBeenCalled();
    expect(el.querySelector(".b")).toBe(remounted);
    expect(el.querySelector(".b")!.textContent).toBe("3");
    expect(app.stringRendered).toEqual([]);
    spy.mockRestore();
  });

  it("mounts and re-renders through the plan without entering the morph path", async () => {
    const spy = domDiffSpy();
    const { el, scope } = await mount(
      `
      <div>
        <script>
          const [count, setCount] = pp.state(0);
          const label = "Count " + count;
        </script>
        <span class="chip" data-count="{count}" hidden="{count === 2}">{label}</span>
      </div>`,
    );

    // Mount committed through the plan: raw {expr} markup was evaluated in
    // place and the own script removed, with no parse + morph.
    expect(spy).not.toHaveBeenCalled();
    expect(el.querySelector("script")).toBeNull();
    const span = el.querySelector("span")!;
    expect(span.textContent).toBe("Count 0");
    expect(span.getAttribute("data-count")).toBe("0");
    expect(span.hasAttribute("hidden")).toBe(false);

    const setCount = scope().setCount as any;
    setCount(1);
    await flushMicrotasks();
    expect(el.querySelector("span")).toBe(span);
    expect(span.textContent).toBe("Count 1");
    expect(span.getAttribute("data-count")).toBe("1");

    setCount(2);
    await flushMicrotasks();
    expect(span.hasAttribute("hidden")).toBe(true);
    expect(span.getAttribute("hidden")).toBe("");

    setCount(3);
    await flushMicrotasks();
    expect(span.hasAttribute("hidden")).toBe(false);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it("takes off an attribute whose value is nullish, and a boolean attribute whose value is false", async () => {
    const { el, scope } = await mount(
      `
      <div>
        <script>
          const [state, setState] = pp.state({ title: "t", flag: true });
        </script>
        <p data-title="{state.title}" hidden="{state.flag}">{state.title}</p>
      </div>`,
    );

    const setState = scope().setState as any;
    const p = el.querySelector("p")!;
    expect(p.getAttribute("data-title")).toBe("t");
    expect(p.hasAttribute("hidden")).toBe(true);

    setState({ title: null, flag: false });
    await flushMicrotasks();
    // No value is no attribute, as in React; a false boolean removes the
    // boolean attribute; nullish text renders nothing.
    expect(el.querySelector("p")).toBe(p);
    expect(p.hasAttribute("data-title")).toBe(false);
    expect(p.hasAttribute("hidden")).toBe(false);
    expect(p.textContent).toBe("");

    setState({ title: 0, flag: "yes" });
    await flushMicrotasks();
    expect(p.getAttribute("data-title")).toBe("0");
    expect(p.getAttribute("hidden")).toBe("yes");
    expect(p.textContent).toBe("0");
  });

  it("writes an array value itself, as the string pipeline renders it", async () => {
    const spy = domDiffSpy();
    const { el, scope } = await mount(
      `
      <div>
        <script>
          const [value, setValue] = pp.state("plain");
        </script>
        <span>{value}</span>
      </div>`,
    );

    expect(spy).not.toHaveBeenCalled();
    const setValue = scope().setValue as any;

    // An array is its entries, concatenated with no separator.
    setValue(["a", "b"]);
    await flushMicrotasks();
    expect(el.querySelector("span")!.textContent).toBe("ab");

    setValue("simple");
    await flushMicrotasks();
    expect(spy).not.toHaveBeenCalled();
    expect(el.querySelector("span")!.textContent).toBe("simple");
  });

  it("contains throwing expressions exactly like the string pipeline", async () => {
    const { el, scope } = await mount(
      `
      <div>
        <script>
          const [row, setRow] = pp.state({ label: "ok" });
        </script>
        <span>{row.label.toUpperCase()}</span>
      </div>`,
    );

    expect(el.querySelector("span")!.textContent).toBe("OK");
    const setRow = scope().setRow as any;

    // row.label.toUpperCase() throws; the string pipeline contains it
    // per-expression and renders ''.
    setRow({ label: null });
    await flushMicrotasks();
    expect(el.querySelector("span")!.textContent).toBe("");
    expect(
      app.console.some(
        (line) => line.startsWith("error: ") && line.includes("Template Expression Failed"),
      ),
    ).toBe(true);

    setRow({ label: "back" });
    await flushMicrotasks();
    expect(el.querySelector("span")!.textContent).toBe("BACK");
  });

  it("mounts the body again when a node it writes was taken away", async () => {
    const { el, scope } = await mount(
      `
      <div>
        <script>
          const [label, setLabel] = pp.state("one");
        </script>
        <span>{label}</span>
      </div>`,
    );

    // Rip the body root out from under the runtime.
    el.querySelector("span")!.remove();

    const setLabel = scope().setLabel as any;
    setLabel("two");
    await flushMicrotasks();

    // The body was mounted again from its definition.
    expect(el.querySelector("span")!.textContent).toBe("two");

    // And the plan writes the new body from then on.
    const span = el.querySelector("span")!;
    setLabel("three");
    await flushMicrotasks();
    expect(el.querySelector("span")).toBe(span);
    expect(span.textContent).toBe("three");
    expect(app.stringRendered).toEqual([]);
  });

  it("applies the plan to nested children mounted by a parent render", async () => {
    const { el, scope } = await mount(
      `<!-- import PlanChild from "@/components/PlanChild.html" -->
      <section>
        <script>
          const [rows, setRows] = pp.state(
            Array.from({ length: 3 }, (_, id) => ({ id, label: "Child " + id + ":0" }))
          );
        </script>
        <div>
          <template pp-for="row in rows">
            <x-plan-child key="{row.id}" label="{row.label}"></x-plan-child>
          </template>
        </div>
      </section>`,
      {
        "src/components/PlanChild.html": `<article>
          <script>const label = pp.props.label;</script>
          <span>{label}</span>
        </article>`,
      },
    );

    const spans = () =>
      Array.from(el.querySelectorAll("article span"), (s) => s.textContent);
    expect(spans()).toEqual(["Child 0:0", "Child 1:0", "Child 2:0"]);
    // Every child's own script was removed by its mount commit or morph.
    expect(el.querySelectorAll("article script").length).toBe(0);

    const setRows = scope().setRows as any;
    let rows = Array.from({ length: 3 }, (_, id) => ({
      id,
      label: `Child ${id}:0`,
    }));
    setRows(rows.slice());
    await flushMicrotasks();
    const articles = Array.from(el.querySelectorAll("article"));

    for (let commit = 1; commit <= 3; commit++) {
      const target = commit % 3;
      rows = rows.map((row) =>
        row.id === target ? { ...row, label: `Child ${row.id}:${commit}` } : row,
      );
      setRows(rows);
      await flushMicrotasks();
    }

    expect(spans()).toEqual(["Child 0:3", "Child 1:1", "Child 2:2"]);
    const after = Array.from(el.querySelectorAll("article"));
    for (let i = 0; i < 3; i++) expect(after[i]).toBe(articles[i]);
  });

  describe("a body that holds components", () => {
    const components = {
      "src/components/Tally.html": `<button onclick="setCount(count + 1); pp.props.onTick?.(count + 1)">{pp.props.label}: {count}
        <script>const [count, setCount] = pp.state(0);</script></button>`,
      "src/components/Total.html": `<output>{pp.props.items.length} items</output>`,
    };
    const page = `<!-- import Tally from "@/components/Tally.html" -->
      <!-- import Total from "@/components/Total.html" -->
      <section>
        <h1 class="{tone}">{title}</h1>
        <x-tally label="{title}" on-tick="{setLast}"></x-tally>
        <x-total items="{items}"></x-total>
        <p>{last}</p>
        <script>
          const [title, setTitle] = pp.state("Apples");
          const [tone, setTone] = pp.state("calm");
          const [items, setItems] = pp.state([1, 2]);
          const [last, setLast] = pp.state(0);
        </script>
      </section>`;
    const text = (selector: string) => $(selector).textContent!.trim();

    it("mounts and renders again with no string compiled, parsed or morphed", async () => {
      const morph = domDiffSpy();
      const compile = vi.spyOn(Component.prototype as unknown as { reportUnrendered: (source?: string) => void }, "reportUnrendered");
      const { scope } = await mount(page, components);

      const tally = $("x-tally");
      expect(tally).toBeInstanceOf(customElements.get("x-tally")!);
      expect(tally.getAttributeNames()).toEqual([]);
      expect([text("h1"), text("x-tally"), text("x-total")]).toEqual(["Apples", "Apples: 0", "2 items"]);

      // The child keeps its own state while the page hands it new props.
      tally.querySelector("button")!.click();
      await flushMicrotasks();
      expect([text("x-tally"), text("p")]).toEqual(["Apples: 1", "1"]);

      (scope().setTitle as any)("Pears");
      (scope().setItems as any)([1, 2, 3]);
      await flushMicrotasks();
      expect($("x-tally")).toBe(tally);
      expect([text("h1"), text("x-tally"), text("x-total")]).toEqual(["Pears", "Pears: 1", "3 items"]);

      // A value no child reads touches the page's own nodes only.
      (scope().setTone as any)("loud");
      await flushMicrotasks();
      expect($("h1").className).toBe("loud");
      expect(text("x-tally")).toBe("Pears: 1");

      expect(compile).not.toHaveBeenCalled();
      expect(morph).not.toHaveBeenCalled();
      expect(app.console).toEqual([]);
    });

    it("keeps its children mounted when a value is an array, and writes it as nodes", async () => {
      const morph = domDiffSpy();
      const { scope } = await mount(page, components);
      const tally = $("x-tally");
      tally.querySelector("button")!.click();
      await flushMicrotasks();

      (scope().setTitle as any)(["Ki", "wis"]);
      await flushMicrotasks();
      // The page, and the child handed the array as its label.
      expect(morph).not.toHaveBeenCalled();
      expect($("x-tally")).toBe(tally);
      expect([text("h1"), text("x-tally")]).toEqual(["Kiwis", "Kiwis: 1"]);

      const compile = vi.spyOn(Component.prototype as unknown as { reportUnrendered: (source?: string) => void }, "reportUnrendered");
      (scope().setTitle as any)("Figs");
      await flushMicrotasks();
      (scope().setTitle as any)("Limes");
      await flushMicrotasks();
      expect(morph).not.toHaveBeenCalled();
      expect(compile).not.toHaveBeenCalled();
      (scope().setTitle as any)("Figs");
      await flushMicrotasks();
      expect($("x-tally")).toBe(tally);
      expect([text("h1"), text("x-tally"), text("x-total")]).toEqual(["Figs", "Figs: 1", "2 items"]);
      expect(app.console).toEqual([]);
    });
  });

  describe("a body that holds a loop", () => {
    const components = {
      "src/components/Tally.html": `<li class="tally"><button class="inc" onclick="setCount(count + 1)">{pp.props.item.name}: {count}</button>
        <button class="del" onclick="pp.props.onRemove()">x</button>
        <script>const [count, setCount] = pp.state(0);</script></li>`,
    };
    const script = `<script>
        const [tone, setTone] = pp.state("calm");
        const [picked, setPicked] = pp.state("none");
        const [items, setItems] = pp.state([{ id: 1, name: "a" }, { id: 2, name: "b" }, { id: 3, name: "c" }]);
      </script>`;
    const plain = `<section>
        <h1 class="{tone}">{picked}</h1>
        <ul>
          <template pp-for="(item, i) in items">
            <li key="{item.id}" class="row {tone}"><span>{i}: {item.name}</span><button class="pick" onclick="setPicked(item.name + i)">pick</button></li>
          </template>
        </ul>
        <p>{items.length} rows</p>
        ${script}
      </section>`;
    const withComponents = `<!-- import Tally from "@/components/Tally.html" -->
      <section>
        <h1>{picked}</h1>
        <ul><template pp-for="item in items"><x-tally key="{item.id}" item="{item}" on-remove="{() => setItems(items.filter((it) => it.id !== item.id))}"></x-tally></template></ul>
        ${script}
      </section>`;
    const all = (selector: string) => Array.from(document.querySelectorAll<HTMLElement>(selector));
    const texts = (selector: string) => all(selector).map((el) => el.textContent!.trim());

    it("renders, moves, adds and removes rows with no string compiled, parsed or morphed", async () => {
      const morph = domDiffSpy();
      const compile = vi.spyOn(Component.prototype as unknown as { reportUnrendered: (source?: string) => void }, "reportUnrendered");
      const { scope } = await mount(plain);
      const set = (name: string, value: unknown) => (scope()[name] as any)(value);

      expect(texts(".row span")).toEqual(["0: a", "1: b", "2: c"]);
      expect($("p").textContent).toBe("3 rows");
      // A row is its element: no template, comment or attribute of the runtime's.
      expect($("ul").querySelector("template")).toBeNull();
      expect(all(".row").map((row) => row.getAttributeNames())).toEqual([["class"], ["class"], ["class"]]);
      const [a, b, c] = all(".row");

      set("setItems", [{ id: 3, name: "c" }, { id: 1, name: "a!" }, { id: 4, name: "d" }]);
      await flushMicrotasks();
      expect(texts(".row span")).toEqual(["0: c", "1: a!", "2: d"]);
      expect(all(".row").slice(0, 2)).toEqual([c, a]);
      expect(b.isConnected).toBe(false);
      expect($("p").textContent).toBe("3 rows");

      // A value of the page reaches every row; the rows stay.
      set("setTone", "loud");
      await flushMicrotasks();
      expect(all(".row").map((row) => row.className)).toEqual(["row loud", "row loud", "row loud"]);
      expect($("h1").className).toBe("loud");
      expect(all(".row").slice(0, 2)).toEqual([c, a]);

      // A handler reads the row it is written in, as it stands now.
      all(".pick")[1].click();
      await flushMicrotasks();
      expect($("h1").textContent).toBe("a!1");

      set("setItems", []);
      await flushMicrotasks();
      expect(all(".row")).toEqual([]);
      expect($("p").textContent).toBe("0 rows");

      expect(compile).not.toHaveBeenCalled();
      expect(morph).not.toHaveBeenCalled();
      expect(app.console).toEqual([]);
    });

    it("keeps each row's component, its state and its newest callback", async () => {
      const morph = domDiffSpy();
      const compile = vi.spyOn(Component.prototype as unknown as { reportUnrendered: (source?: string) => void }, "reportUnrendered");
      const { el, scope } = await mount(withComponents, components);
      const set = (name: string, value: unknown) => (scope()[name] as any)(value);

      const rows = all("x-tally");
      expect(rows.map((row) => row.getAttributeNames())).toEqual([[], [], []]);
      expect(texts(".inc")).toEqual(["a: 0", "b: 0", "c: 0"]);
      all(".inc")[1].click();
      await flushMicrotasks();

      const [first, second, third] = scope().items as Array<{ id: number; name: string }>;
      set("setItems", [third, { ...second, name: "B" }, first, { id: 4, name: "d" }]);
      await flushMicrotasks();
      expect(all("x-tally").slice(0, 3)).toEqual([rows[2], rows[1], rows[0]]);
      expect(texts(".inc")).toEqual(["c: 0", "B: 1", "a: 0", "d: 0"]);

      // The callback closes over the list as it is now, not as the row was made.
      all(".del")[0].click();
      await flushMicrotasks();
      expect(texts(".inc")).toEqual(["B: 1", "a: 0", "d: 0"]);
      expect(rows[2].isConnected).toBe(false);

      // The page's own string was never built; a row's component renders as it does anywhere.
      expect(compile.mock.calls.every(([source]) => !String(source).includes("pp-for"))).toBe(true);
      expect(morph.mock.contexts.every((component) => (component as unknown as { el: Element }).el !== el)).toBe(true);
      expect(app.console).toEqual([]);
    });

    it("warns about a key two rows share, and keeps both", async () => {
      const { scope } = await mount(plain);
      (scope().setItems as any)([{ id: 7, name: "x" }, { id: 7, name: "y" }]);
      await flushMicrotasks();
      expect(texts(".row span")).toEqual(["0: x", "1: y"]);
      expect(app.console.filter((line) => line.includes("Duplicate key values detected: 7"))).toHaveLength(1);
    });

    it("keeps the rows' components when the page falls back to the morph", async () => {
      const { scope } = await mount(withComponents, components);
      const set = (name: string, value: unknown) => (scope()[name] as any)(value);
      const rows = all("x-tally");
      all(".inc")[2].click();
      await flushMicrotasks();

      set("setPicked", ["no", "ne"]);
      await flushMicrotasks();
      expect($("h1").textContent).toBe("none");
      expect(all("x-tally")).toEqual(rows);

      const [first, second, third] = scope().items as Array<{ id: number; name: string }>;
      set("setItems", [{ ...third, name: "C" }, first, second]);
      await flushMicrotasks();
      expect(all("x-tally")).toEqual([rows[2], rows[0], rows[1]]);
      expect(texts(".inc")).toEqual(["C: 1", "a: 0", "b: 0"]);
      all(".del")[1].click();
      await flushMicrotasks();
      expect(texts(".inc")).toEqual(["C: 1", "b: 0"]);
      expect(app.console).toEqual([]);
    });

    it("writes a row's array value as nodes", async () => {
      const morph = domDiffSpy();
      const { scope } = await mount(plain);
      const rows = all(".row");

      (scope().setItems as any)([{ id: 1, name: ["a", "a"] }, { id: 2, name: "b" }, { id: 3, name: "c" }]);
      await flushMicrotasks();
      expect(morph).not.toHaveBeenCalled();
      expect(texts(".row span")).toEqual(["0: aa", "1: b", "2: c"]);

      (scope().setItems as any)([{ id: 3, name: "c" }, { id: 2, name: "b" }]);
      await flushMicrotasks();
      expect(texts(".row span")).toEqual(["0: c", "1: b"]);
      all(".pick")[0].click();
      await flushMicrotasks();
      expect($("h1").textContent).toBe("c0");
      expect(rows[1].isConnected).toBe(true);
      expect(app.console).toEqual([]);
    });
  });

  describe("a component that is passed children", () => {
    const components = {
      "src/components/Card.html": `<article class="card {pp.props.tone}">
        <h2>{pp.props.title} ({opens})</h2>
        <button class="open" onclick="setOpens(opens + 1)">open</button>
        <div class="body"><slot /></div>
        <footer><slot name="footer">no footer</slot></footer>
        <script>const [opens, setOpens] = pp.state(0);</script></article>`,
      "src/components/Badge.html": `<b class="badge"><i>{pp.props.label}:{clicks}</i>
        <button class="bump" onclick="setClicks(clicks + 1)">+</button>
        <script>const [clicks, setClicks] = pp.state(0);</script></b>`,
      "src/components/Label.html": `<label class="label"><slot /></label>`,
    };
    const script = `<script>
        const [count, setCount] = pp.state(1);
        const [tone, setTone] = pp.state("calm");
        const [items, setItems] = pp.state([{ id: 1, name: "a" }, { id: 2, name: "b" }]);
      </script>`;
    const imports = `<!-- import Card from "@/components/Card.html" -->
      <!-- import Badge from "@/components/Badge.html" -->
      <!-- import Label from "@/components/Label.html" -->`;
    const all = (selector: string) => Array.from(document.querySelectorAll<HTMLElement>(selector));
    const texts = (selector: string) => all(selector).map((el) => el.textContent!.replace(/\s+/g, " ").trim());
    const comments = (root: Node) => {
      const found: string[] = [];
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_COMMENT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) found.push((node as Comment).data);
      return found;
    };

    it("renders them in their writer's scope with no string compiled, parsed or morphed", async () => {
      const morph = domDiffSpy();
      const compile = vi.spyOn(Component.prototype as unknown as { reportUnrendered: (source?: string) => void }, "reportUnrendered");
      const { el, scope } = await mount(
        `${imports}<main>
          <x-card title="Totals" tone="{tone}">
            <p class="count {tone}">count is {count}</p>
            <button class="add" onclick="setCount(count + 1)">add</button>
            <span slot="footer">{count} in all</span>
          </x-card>
          <x-label>plain {count}</x-label>
          ${script}</main>`,
        components,
      );
      const set = (name: string, value: unknown) => (scope()[name] as any)(value);

      expect(texts(".count")).toEqual(["count is 1"]);
      expect(texts("footer")).toEqual(["1 in all"]);
      expect(texts(".label")).toEqual(["plain 1"]);
      expect(texts("h2")).toEqual(["Totals (0)"]);
      // Nothing stands in the page to say where the children are.
      expect(comments(el)).toEqual([]);
      const paragraph = $(".count");

      // A handler among the children runs in the script of the file they are written in.
      $(".add").click();
      await flushMicrotasks();
      expect(texts(".count")).toEqual(["count is 2"]);
      expect(texts("footer")).toEqual(["2 in all"]);
      expect(texts(".label")).toEqual(["plain 2"]);

      // The card's own state renders the card, and leaves its children alone.
      $(".open").click();
      await flushMicrotasks();
      expect(texts("h2")).toEqual(["Totals (1)"]);

      set("setTone", "loud");
      await flushMicrotasks();
      expect($(".card").className).toBe("card loud");
      expect($(".count").className).toBe("count loud");
      expect($(".count")).toBe(paragraph);
      expect(texts("h2")).toEqual(["Totals (1)"]);

      expect(compile.mock.calls.map(([source]) => source)).toEqual([]);
      expect(morph).not.toHaveBeenCalled();
      expect(app.console).toEqual([]);
    });

    it("keeps a component among the children, hands it props and keeps its state", async () => {
      const morph = domDiffSpy();
      const compile = vi.spyOn(Component.prototype as unknown as { reportUnrendered: (source?: string) => void }, "reportUnrendered");
      const { scope } = await mount(
        `${imports}<main>
          <x-card title="Badges"><x-badge label="{count}"></x-badge><x-label><x-badge label="in {tone}"></x-badge></x-label></x-card>
          ${script}</main>`,
        components,
      );
      const set = (name: string, value: unknown) => (scope()[name] as any)(value);
      const badges = all("x-badge");
      expect(texts(".badge")).toEqual(["1:0 +", "in calm:0 +"]);
      expect(texts("footer")).toEqual(["no footer"]);

      all(".bump")[0].click();
      all(".bump")[1].click();
      await flushMicrotasks();
      set("setCount", 5);
      set("setTone", "loud");
      await flushMicrotasks();
      expect(all("x-badge")).toEqual(badges);
      expect(texts(".badge")).toEqual(["5:1 +", "in loud:1 +"]);

      expect(compile.mock.calls.map(([source]) => source)).toEqual([]);
      expect(morph).not.toHaveBeenCalled();
      expect(app.console).toEqual([]);
    });

    it("renders a loop among the children as rows of the writer's list", async () => {
      const morph = domDiffSpy();
      const compile = vi.spyOn(Component.prototype as unknown as { reportUnrendered: (source?: string) => void }, "reportUnrendered");
      const { scope } = await mount(
        `${imports}<main>
          <x-card title="List">
            <template pp-for="(item, i) in items">
              <p key="{item.id}" class="row"><span>{i}:{item.name}:{count}</span><button class="drop" onclick="setItems(items.filter((it) => it.id !== item.id))">x</button></p>
            </template>
            <span slot="footer"><template pp-for="item in items"><x-badge key="{item.id}" label="{item.name}"></x-badge></template></span>
          </x-card>
          ${script}</main>`,
        components,
      );
      const set = (name: string, value: unknown) => (scope()[name] as any)(value);
      expect(texts(".row span")).toEqual(["0:a:1", "1:b:1"]);
      expect(texts(".badge")).toEqual(["a:0 +", "b:0 +"]);
      const [a, b] = all(".row");
      const [badgeA, badgeB] = all("x-badge");
      all(".bump")[1].click();
      await flushMicrotasks();

      set("setItems", [{ id: 2, name: "B" }, { id: 3, name: "c" }, { id: 1, name: "a" }]);
      set("setCount", 2);
      await flushMicrotasks();
      expect(texts(".row span")).toEqual(["0:B:2", "1:c:2", "2:a:2"]);
      expect([all(".row")[0], all(".row")[2]]).toEqual([b, a]);
      expect([all("x-badge")[0], all("x-badge")[2]]).toEqual([badgeB, badgeA]);
      expect(texts(".badge")).toEqual(["B:1 +", "c:0 +", "a:0 +"]);

      // A handler in a row reads the row, in the writer's script.
      all(".drop")[1].click();
      await flushMicrotasks();
      expect(texts(".row span")).toEqual(["0:B:2", "1:a:2"]);
      expect(texts(".badge")).toEqual(["B:1 +", "a:0 +"]);

      expect(compile.mock.calls.map(([source]) => source)).toEqual([]);
      expect(morph).not.toHaveBeenCalled();
      expect(app.console).toEqual([]);
    });

    it("renders a holder again only when what its children read changed", async () => {
      const compile = vi.spyOn(Component.prototype as unknown as { reportUnrendered: (source?: string) => void }, "reportUnrendered");
      const { scope } = await mount(
        `${imports}<!-- import Probe from "@/components/Probe.html" --><main>
          <x-probe>static text</x-probe>
          <x-probe><i class="read">{count}</i></x-probe>
          <ul><template pp-for="item in items"><x-probe key="{item.id}"><i class="tone">{tone}</i></x-probe></template></ul>
          ${script}</main>`,
        {
          ...components,
          "src/components/Probe.html": `<li class="probe"><slot />
            <script>globalThis.__probeRenders = (globalThis.__probeRenders ?? 0) + 1;</script></li>`,
        },
      );
      const set = (name: string, value: unknown) => (scope()[name] as any)(value);
      const renders = () => (globalThis as any).__probeRenders as number;
      expect(texts(".probe")).toEqual(["static text", "1", "calm", "calm"]);
      const mounted = renders();
      const rows = all("ul .probe");

      // Only the one reading `count` has anything to do.
      set("setCount", 2);
      await flushMicrotasks();
      expect(texts(".probe")).toEqual(["static text", "2", "calm", "calm"]);
      expect(renders()).toBe(mounted + 1);

      // Rows move with what they hold; the new one mounts, the rest stay.
      const [first, second] = scope().items as Array<{ id: number }>;
      set("setItems", [second, { id: 3, name: "c" }, first]);
      await flushMicrotasks();
      expect([all("ul .probe")[0], all("ul .probe")[2]]).toEqual([rows[1], rows[0]]);
      expect(renders()).toBe(mounted + 2);

      set("setTone", "loud");
      await flushMicrotasks();
      expect(texts(".probe")).toEqual(["static text", "2", "loud", "loud", "loud"]);
      expect(renders()).toBe(mounted + 5);

      delete (globalThis as any).__probeRenders;
      expect(compile.mock.calls.map(([source]) => source)).toEqual([]);
      expect(app.console).toEqual([]);
    });

    it("renders children that read the row of their tag, through a component that passes them on", async () => {
      const morph = domDiffSpy();
      const compile = vi.spyOn(Component.prototype as unknown as { reportUnrendered: (source?: string) => void }, "reportUnrendered");
      const { scope } = await mount(
        `${imports}<!-- import Tile from "@/components/Tile.html" --><main>
          <output id="picked">{picked}</output>
          <ul><template pp-for="(item, i) in items">
            <x-tile key="{item.id}" title="{item.name}">
              <em class="kid">{i}:{item.name}:{count}</em>
              <button class="pick" onclick="setPicked(item.name + i + count)">pick</button>
              <x-badge label="{item.name}"></x-badge>
            </x-tile>
          </template></ul>
          ${script.replace("</script>", `const [picked, setPicked] = pp.state("none");</script>`)}</main>`,
        {
          ...components,
          "src/components/Tile.html": `<!-- import Card from "./Card.html" -->
            <li class="tile"><x-card title="{pp.props.title}"><slot /></x-card></li>`,
        },
      );
      const set = (name: string, value: unknown) => (scope()[name] as any)(value);
      expect(texts(".kid")).toEqual(["0:a:1", "1:b:1"]);
      expect(texts(".badge i")).toEqual(["a:0", "b:0"]);
      const kids = all(".kid");
      const badges = all("x-badge");
      all(".bump")[0].click();
      await flushMicrotasks();

      // The page's own state reaches the children of every row.
      set("setCount", 2);
      await flushMicrotasks();
      expect(texts(".kid")).toEqual(["0:a:2", "1:b:2"]);

      // The rows move and one is renamed: its children, its badge and its handler follow.
      const [first, second] = scope().items as Array<{ id: number; name: string }>;
      set("setItems", [{ ...second, name: "B" }, first]);
      await flushMicrotasks();
      expect(texts(".kid")).toEqual(["0:B:2", "1:a:2"]);
      expect(all(".kid")).toEqual([kids[1], kids[0]]);
      expect(all("x-badge")).toEqual([badges[1], badges[0]]);
      expect(texts(".badge i")).toEqual(["B:0", "a:1"]);
      expect(texts("h2")).toEqual(["B (0)", "a (0)"]);

      all(".pick")[0].click();
      await flushMicrotasks();
      expect($("#picked").textContent).toBe("B02");

      expect(compile.mock.calls.map(([source]) => source)).toEqual([]);
      expect(morph).not.toHaveBeenCalled();
      expect(app.console).toEqual([]);
    });

    it("renders children that take values from the slot placing them", async () => {
      const morph = domDiffSpy();
      const compile = vi.spyOn(Component.prototype as unknown as { reportUnrendered: (source?: string) => void }, "reportUnrendered");
      const { scope } = await mount(
        `<!-- import Feed from "@/components/Feed.html" --><main>
          <x-feed>
            <template let="entry"><b class="entry {tone}">{entry.name}/{count}</b><button class="take" onclick="setCount(count + entry.id)">take</button></template>
          </x-feed>
          ${script}</main>`,
        {
          "src/components/Feed.html": `<ul class="feed"><template pp-for="entry in entries"><li key="{entry.id}"><slot entry="{entry}"></slot></li></template>
            <button class="more" onclick="setEntries([...entries, { id: 30, name: 'third' }])">more</button>
            <script>const [entries, setEntries] = pp.state([{ id: 10, name: "first" }, { id: 20, name: "second" }]);</script></ul>`,
        },
      );
      const set = (name: string, value: unknown) => (scope()[name] as any)(value);
      expect(texts(".entry")).toEqual(["first/1", "second/1"]);
      const entries = all(".entry");

      set("setTone", "loud");
      await flushMicrotasks();
      expect(all(".entry").map((el) => el.className)).toEqual(["entry loud", "entry loud"]);

      // A handler among them reads what the slot handed them, and the page's state.
      all(".take")[1].click();
      await flushMicrotasks();
      expect(texts(".entry")).toEqual(["first/21", "second/21"]);

      $(".more").click();
      await flushMicrotasks();
      expect(texts(".entry")).toEqual(["first/21", "second/21", "third/21"]);
      expect(all(".entry").slice(0, 2)).toEqual(entries);

      // The list is the component's own, rendered by its own pipeline; the
      // children it places are nodes.
      expect(compile.mock.calls.map(([source]) => String(source)).filter((source) => source.includes("entry.name"))).toEqual([]);
      expect(morph.mock.contexts.every((component) => (component as unknown as { el: Element }).el.tagName !== "SLOT")).toBe(true);
      expect(app.console).toEqual([]);
    });

    it("writes children's array value as nodes, and keeps what was mounted", async () => {
      const morph = domDiffSpy();
      const { scope } = await mount(
        `${imports}<main>
          <x-card title="Mixed"><p class="count">count is {count}</p><x-badge label="{tone}"></x-badge></x-card>
          ${script}</main>`,
        components,
      );
      const set = (name: string, value: unknown) => (scope()[name] as any)(value);
      const badge = $("x-badge");
      const paragraph = $(".count");
      $(".bump").click();
      $(".open").click();
      await flushMicrotasks();

      set("setCount", [4, 2]);
      await flushMicrotasks();
      expect(morph).not.toHaveBeenCalled();
      expect(texts(".count")).toEqual(["count is 42"]);

      set("setCount", 7);
      set("setTone", "loud");
      await flushMicrotasks();
      expect(texts(".count")).toEqual(["count is 7"]);
      expect($(".count")).toBe(paragraph);
      expect($("x-badge")).toBe(badge);
      expect(texts(".badge")).toEqual(["loud:1 +"]);
      expect(texts("h2")).toEqual(["Mixed (1)"]);
      expect(app.console).toEqual([]);
    });
  });
});
