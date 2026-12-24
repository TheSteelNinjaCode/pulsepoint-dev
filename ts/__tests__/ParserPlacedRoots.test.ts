import { afterEach, describe, expect, it } from "vitest";

import { createAppHarness, settle } from "./fixtures/app-harness.js";

// Where the HTML parser takes no `<x-…>` (a table, a `<select>`, an `<svg>`),
// a component written as one element with no binding on it is that element:
// a `<tr>`, an `<option>`, a `<g>`. It is reached as any component's element
// is: `el.props` reads and hands its props, and what it hands
// `pp.imperativeHandle` is callable on it.

const app = createAppHarness();

afterEach(() => app.teardown());

type Driven = Element & { props: Record<string, unknown>; bump(): void };

const script = `<script>
    const [count, setCount] = pp.state(0);
    pp.imperativeHandle(null, () => ({ bump: () => setCount(count + 1) }), [count]);
  </script>`;

const cases = [
  {
    root: "tr",
    file: `<tr class="root">${script}<td class="label">{pp.props.label}</td><td class="note">{pp.props.note ?? ""}</td><td class="count">{count}</td></tr>`,
    page: `<table><tbody><x-item label="A"></x-item></tbody></table>`,
  },
  {
    root: "option",
    file: `<option class="root">${script}{pp.props.label} {pp.props.note ?? ""} {count}</option>`,
    page: `<select><x-item label="A"></x-item></select>`,
  },
  {
    root: "g",
    file: `<g class="root">${script}<text class="label">{pp.props.label}</text><text class="note">{pp.props.note ?? ""}</text><text class="count">{count}</text></g>`,
    page: `<svg viewBox="0 0 10 10"><x-item label="A"></x-item></svg>`,
  },
];

describe.each(cases)("a component whose root is <$root>", ({ root, file, page }) => {
  const mount = async () => {
    app.mount({
      "src/components/Item.html": file,
      "src/app/index.html": `<main>${page}</main>`,
    });
    await settle();
    const element = document.querySelector(`${root}.root`) as Driven | null;
    expect(element).not.toBeNull();
    return element!;
  };
  const shown = (element: Element) =>
    element.children.length
      ? [...element.children].map((child) => child.textContent!.trim()).filter(Boolean).join(" ")
      : element.textContent!.replace(/\s+/g, " ").trim();

  it("reads its props from el.props, and renders again when handed a record", async () => {
    const element = await mount();
    expect(element.props).toEqual({ label: "A" });
    expect(shown(element)).toBe("A 0");

    // As on any element a tag wrote, the tag's props win, since their writer
    // owns them; a prop it does not write is the script's to hand.
    element.props = { label: "B", note: "noted" };
    await settle();

    expect(element.props).toEqual({ label: "A", note: "noted" });
    expect(shown(element)).toBe("A noted 0");
  });

  it("gives the accessor back when the component goes", async () => {
    const element = await mount();
    app.teardown();
    expect(Object.prototype.hasOwnProperty.call(element, "props")).toBe(false);
  });

  it("is driven by the methods it hands pp.imperativeHandle", async () => {
    const element = await mount();
    element.bump();
    await settle();
    element.bump();
    await settle();
    expect(shown(element)).toBe("A 2");
    expect(app.console).toEqual([]);
  });
});
