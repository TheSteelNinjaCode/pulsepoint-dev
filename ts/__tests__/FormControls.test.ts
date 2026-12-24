import { afterEach, describe, expect, it, vi } from "vitest";

import { click, createAppHarness, settle } from "./fixtures/app-harness.js";

// A component is light DOM, so a native control inside it is a control of
// the page's `<form>` as it would be anywhere: the form submits it, checks
// its validity and resets it, and a `<label>` around the tag labels it
// (its first labelable descendant, so the input comes before the buttons).
// PulsePoint adds nothing for that; the tag itself is no form control.

const app = createAppHarness();

afterEach(() => app.teardown());

const QTY = `<div class="qty">
  <input type="number" class="n" pp-ref="input" name="{pp.props.name}" min="{0}" />
  <button type="button" class="dec" onclick="step(-1)">-</button>
  <button type="button" class="inc" onclick="step(1)">+</button>
  <script>
    const start = pp.props.start ?? 0;
    const input = pp.ref(null);
    pp.layoutEffect(() => { input.current.defaultValue = String(start); }, [start]);
    function step(by) { input.current.value = String(Number(input.current.value) + by); }
  </script>
</div>`;

const PAGE = `<!-- import Qty from "@/components/Qty.html" -->
<main>
  <form id="order">
    <label id="qty-label">How many <x-qty name="qty" start="{2}"></x-qty></label>
    <input name="note" value="hi">
  </form>
</main>`;

function mount() {
  app.mount({ "src/components/Qty.html": QTY, "src/app/index.html": PAGE });
}

const form = () => document.querySelector("#order") as HTMLFormElement;
const input = () => document.querySelector(".n") as HTMLInputElement;

describe("a native input inside a component", () => {
  it("is one of its form's controls and its label's control; the tag is not", async () => {
    mount();
    await settle();

    expect((customElements.get("x-qty") as { formAssociated?: boolean }).formAssociated).toBeUndefined();
    expect([...form().elements]).toContain(input());
    expect((document.querySelector("#qty-label") as HTMLLabelElement).control).toBe(input());
  });

  it("submits under the name the tag gives, and is validated by the form", async () => {
    mount();
    await settle();

    expect([...new FormData(form()).entries()]).toEqual([["qty", "2"], ["note", "hi"]]);
    await click(".inc");
    expect(new FormData(form()).get("qty")).toBe("3");
    for (let i = 0; i < 4; i++) await click(".dec");
    expect(input().value).toBe("-1");
    expect(form().checkValidity()).toBe(false);
    expect(input().validity.rangeUnderflow).toBe(true);
  });

  it("goes back to its default value when its form is reset", async () => {
    mount();
    await settle();

    await click(".inc");
    await click(".inc");
    expect(input().value).toBe("4");
    form().reset();
    await settle();
    expect(input().value).toBe("2");
    expect(form().checkValidity()).toBe(true);
  });
});

it("never shows the browser a control's binding as its value, also when its type is bound", async () => {
  // A browser reads `value` as soon as `type` makes the field a number's.
  const raw: string[] = [];
  const setAttribute = Element.prototype.setAttribute;
  const spy = vi.spyOn(Element.prototype, "setAttribute").mockImplementation(function (this: Element, name, value) {
    setAttribute.call(this, name, value);
    const held = this.getAttribute("value");
    if (name === "type" && held?.includes("{")) raw.push(held);
  });
  try {
    app.mount({
      "src/components/TypedField.html": `<label class="typed"><input type="{pp.props.kind}" value="{value}" oninput="setValue(event.target.value)">
        <script>const [value, setValue] = pp.state("4");</script></label>`,
      "src/components/ListedField.html": `<div><input class="listed" type="{pp.props.kind}" value="{value}" oninput="setValue(event.target.value)">
        <template pp-for="n in [1]"><i key="{n}">{n}</i></template>
        <script>const [value, setValue] = pp.state("5");</script></div>`,
      "src/components/Holder.html": `<section><slot /></section>`,
      "src/app/index.html": `<main>
        <x-typed-field kind="number"></x-typed-field>
        <x-listed-field kind="number"></x-listed-field>
        <x-holder><input class="passed" type="{kind}" value="{n}" oninput="setN(event.target.value)"></x-holder>
        <script>const kind = "number"; const [n, setN] = pp.state("6");</script>
      </main>`,
    });
    await settle();
  } finally {
    spy.mockRestore();
  }
  const fields = Array.from(document.querySelectorAll<HTMLInputElement>("input"));
  expect(fields.map((field) => [field.type, field.value])).toEqual([["number", "4"], ["number", "5"], ["number", "6"]]);
  expect(raw).toEqual([]);
  expect(app.console).toEqual([]);
});
