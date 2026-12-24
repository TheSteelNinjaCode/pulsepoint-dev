import { afterEach, describe, expect, it } from "vitest";

import { createAppHarness } from "./fixtures/app-harness.js";

// Shapes an app serves when a component writes children for another
// component, and something around them — a loop, more children passed on, a
// script-less receiver — belongs to someone else. Children belong to the
// component that wrote them, wherever they are placed.

const flush = async () => {
  for (let i = 0; i < 4; i++) await Promise.resolve();
};

const texts = (selector: string) =>
  Array.from(document.querySelectorAll(selector)).map((el) =>
    el.textContent?.trim(),
  );

const app = createAppHarness();

/** What the runtime logged with `console.error`. */
const errors = () => app.console.filter((line) => line.startsWith("error: "));

// A component with a script of its own that places its children.
const SURFACE = `<div class="surface"><slot /><script>const who = "surface";</script></div>`;

describe("owned children keep their writer's scope", () => {
  afterEach(() => app.teardown());

  it("reads the row component's props in children it writes, inside a page loop", async () => {
    app.mount({
      "src/components/Surface.html": SURFACE,
      "src/components/Probe.html": `<!-- import Surface from "@/components/Surface.html" -->
        <div class="probe"><span class="self">{pp.props.label}</span><x-surface><span class="child">{pp.props.label}</span></x-surface><script></script></div>`,
      "src/app/index.html": `<!-- import Probe from "@/components/Probe.html" -->
        <section>
          <template pp-for="item in items"><div key="{item.id}"><x-probe label="{'row-' + item.name + '-' + count}"></x-probe></div></template>
          <button id="inc" onclick="setCount(count + 1)">+</button>
          <script>const [count, setCount] = pp.state(0); const items = [{ id: 1, name: "one" }, { id: 2, name: "two" }];</script>
        </section>`,
    });
    await flush();

    expect(texts(".self")).toEqual(["row-one-0", "row-two-0"]);
    expect(texts(".child")).toEqual(["row-one-0", "row-two-0"]);

    (document.getElementById("inc") as HTMLButtonElement).click();
    await flush();
    expect(texts(".child")).toEqual(["row-one-1", "row-two-1"]);
    expect(errors()).toEqual([]);
  });

  it("reads the row component's script names in children it writes, without emptying the parent loop", async () => {
    app.mount({
      "src/components/Surface.html": SURFACE,
      "src/components/Card.html": `<!-- import Surface from "@/components/Surface.html" -->
        <div class="card"><x-surface><span class="child">{upper}</span></x-surface><script>const upper = pp.props.name.toUpperCase();</script></div>`,
      "src/app/index.html": `<!-- import Card from "@/components/Card.html" -->
        <section>
          <template pp-for="item in items"><div key="{item.id}" class="row"><x-card name="{item.name}"></x-card></div></template>
          <script>const items = [{ id: 1, name: "one" }, { id: 2, name: "two" }];</script>
        </section>`,
    });
    await flush();

    expect(document.querySelectorAll(".row").length).toBe(2);
    expect(texts(".child")).toEqual(["ONE", "TWO"]);
    expect(errors()).toEqual([]);
  });

  it("reads the row component's props in a loop it writes as children", async () => {
    // KANBAN-01: Card, a row of Column's loop, writes a loop of its own
    // between Dropdown's tags and reads its own props there.
    app.mount({
      "src/components/Dropdown.html": `<div class="dropdown"><slot /><script>const [open, setOpen] = pp.state(false);</script></div>`,
      "src/components/Card.html": `<!-- import Dropdown from "@/components/Dropdown.html" -->
        <div class="card"><x-dropdown><template pp-for="col in pp.props.columns"><button key="{col.id}" class="opt" disabled="{col.id === pp.props.cardId}">{col.title}</button></template></x-dropdown><script></script></div>`,
      "src/app/index.html": `<!-- import Card from "@/components/Card.html" -->
        <section>
          <template pp-for="card in cards"><div key="{card.id}"><x-card card-id="{card.id}" columns="{columns}"></x-card></div></template>
          <script>const cards = [{ id: 1 }, { id: 2 }]; const columns = [{ id: 1, title: "A" }, { id: 2, title: "B" }];</script>
        </section>`,
    });
    await flush();

    const opts = Array.from(document.querySelectorAll<HTMLButtonElement>(".opt"));
    expect(opts.map((b) => b.textContent)).toEqual(["A", "B", "A", "B"]);
    expect(opts.map((b) => b.disabled)).toEqual([true, false, false, true]);
    expect(errors()).toEqual([]);
  });

  it("reads the writer's pp.props in children placed by a script-less component", async () => {
    // SHOPFRONT-08: PaymentStep writes an input between Field's tags; Field
    // has no script, so it has no scope of its own to lend the children.
    app.mount({
      "src/components/Field.html": `<label><span>Card</span><div><slot /></div></label>`,
      "src/components/FieldError.html": `<p><span id="msg">{pp.props.message}</span><script></script></p>`,
      "src/components/PaymentStep.html": `<!-- import Field from "@/components/Field.html" -->
        <!-- import FieldError from "@/components/FieldError.html" -->
        <div><x-field><input id="card" value="{pp.props.card}" oninput="pp.props.onCard(event.target.value)"><x-field-error message="{pp.props.error}"></x-field-error></x-field><script></script></div>`,
      "src/app/index.html": `<!-- import PaymentStep from "@/components/PaymentStep.html" -->
        <section>
          <x-payment-step card="{card}" error="{error}" on-card="{setCard}"></x-payment-step>
          <script>const [card, setCard] = pp.state("4242"); const error = card.length < 4 ? "too short" : "";</script>
        </section>`,
    });
    await flush();

    const input = document.getElementById("card") as HTMLInputElement;
    expect(input.value).toBe("4242");
    expect(document.getElementById("msg")?.textContent).toBe("");

    input.value = "42";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await flush();
    await new Promise((r) => setTimeout(r, 40));
    await flush();

    expect((document.getElementById("card") as HTMLInputElement).value).toBe("42");
    expect(document.getElementById("msg")?.textContent).toBe("too short");
    expect(errors()).toEqual([]);
  });

  // KANBAN-02: children handed through a component into a component written
  // among them, with the writer's loop on either side of the handoff. The
  // first render was right; every later one kept the first values.
  it("re-renders nested owned children when Panel holds a loop whose rows hand them into Dropdown", async () => {
    app.mount({
      "src/components/Surface.html": SURFACE,
      "src/components/Panel.html": `<!-- import Surface from "@/components/Surface.html" -->
        <section><x-surface><slot /></x-surface><script>const who = "panel";</script></section>`,
      "src/components/MenuList.html": `<div><slot /><script>const role = "list";</script></div>`,
      "src/components/Menu.html": `<!-- import MenuList from "@/components/MenuList.html" -->
        <div><x-menu-list><slot /></x-menu-list></div>`,
      "src/components/Dropdown.html": `<!-- import Menu from "@/components/Menu.html" -->
        <div><button>menu</button><div hidden="{!open}"><x-menu><slot /></x-menu></div><script>const [open, setOpen] = pp.state(false);</script></div>`,
      "src/app/index.html": `<!-- import Panel from "@/components/Panel.html" -->
        <!-- import Dropdown from "@/components/Dropdown.html" -->
        <section><x-panel><template pp-for="item in items"><div key="{item.id}"><x-dropdown><span class="probe">{item.name}:{count}</span></x-dropdown></div></template></x-panel><button id="inc" onclick="setCount(count + 1)">+</button><script>const [count, setCount] = pp.state(0); const items = [{ id: 1, name: "one" }];</script></section>`,
    });
    await flush();
    expect(texts(".probe")).toEqual(["one:0"]);

    (document.getElementById("inc") as HTMLButtonElement).click();
    await flush();
    await new Promise((r) => setTimeout(r, 20));
    await flush();
    expect(texts(".probe")).toEqual(["one:1"]);
    expect(errors()).toEqual([]);
  });

  // The same handoff with the loop outside: the row writes Panel, Panel hands
  // its children on to Surface, and among them is Tooltip with children of
  // its own that read the row and the page's state.
  it("re-renders nested owned children when a loop row hands them through Panel into Tooltip", async () => {
    app.mount({
      "src/components/Surface.html": `<div><slot /><script>const who = "surface";</script></div>`,
      "src/components/Panel.html": `<!-- import Surface from "@/components/Surface.html" -->
        <section><x-surface><slot /></x-surface><script>const who = "panel";</script></section>`,
      "src/components/Tooltip.html": `<span><slot /><i hidden="{!show}">{pp.props.tip}</i><script>const [show, setShow] = pp.state(false);</script></span>`,
      "src/app/index.html": `<!-- import Panel from "@/components/Panel.html" -->
        <!-- import Tooltip from "@/components/Tooltip.html" -->
        <section><ul><template pp-for="item in items"><li key="{item.id}"><x-panel><x-tooltip tip="{'t ' + item.name}"><span class="probe">{item.name}:{count}</span></x-tooltip></x-panel></li></template></ul><button id="inc" onclick="setCount(count + 1)">+</button><script>const [count, setCount] = pp.state(0); const items = [{ id: 1, name: "one" }];</script></section>`,
    });
    await flush();
    expect(texts(".probe")).toEqual(["one:0"]);

    (document.getElementById("inc") as HTMLButtonElement).click();
    await flush();
    await new Promise((r) => setTimeout(r, 20));
    await flush();
    expect(texts(".probe")).toEqual(["one:1"]);
    expect(errors()).toEqual([]);
  });

  // What a script-less component places, and the open state the browser set
  // on it: ReactComponentEdgeCases, "what a component with no script places".

  // The same, for an element a render inserted rather than the mount: what it
  // arrived with is what that render wrote, and nothing after it.
  it("keeps an attribute set after a render inserted the element", async () => {
    app.mount({
      "src/app/index.html": `<section><div class="slot"><span hidden="{n === 0}">count</span></div><template pp-for="i in n > 0 ? [1] : []"><details class="late" key="{i}"><summary>{n}</summary></details></template><button id="bump" onclick="setN(n + 1)">+</button><script>const [n, setN] = pp.state(0);</script></section>`,
    });
    await flush();

    const bump = async () => {
      (document.getElementById("bump") as HTMLButtonElement).click();
      await flush();
      await new Promise((r) => setTimeout(r, 20));
      await flush();
    };
    await bump();
    const late = document.querySelector("details.late") as HTMLDetailsElement;
    expect(late).not.toBeNull();
    late.open = true;
    late.setAttribute("data-widget", "mine");
    await bump();
    const after = document.querySelector("details.late") as HTMLDetailsElement;
    expect(after.textContent).toContain("2");
    expect(after.open).toBe(true);
    expect(after.getAttribute("data-widget")).toBe("mine");
    expect(errors()).toEqual([]);
  });
});
