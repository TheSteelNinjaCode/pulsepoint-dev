import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { TemplateCompiler } from "../TemplateCompiler.js";

import { $, createAppHarness, settle } from "./fixtures/app-harness.js";

const app = createAppHarness();

afterEach(() => app.teardown());

/**
 * A `checked` binding is a *controlled* checkbox, and a controlled checkbox has
 * to track state in both directions.
 *
 * The `checked` content attribute only seeds the property on parse: once an
 * element exists — and especially once a user has clicked it — the attribute
 * and the `checked` IDL property are independent. So writing the attribute
 * alone leaves the box drawn as the user last left it, no matter what the state
 * says. The DOM property is what the browser paints.
 *
 * These cover a body's own controls and a keyed loop's rows, which write
 * the property where their values change.
 */
describe("controlled checked stays in sync with state", () => {
  beforeEach(() => {
    TemplateCompiler.clearCache();
  });

  const mount = async (html: string) => {
    app.mount({ "src/app/index.html": html });
    await settle();
    return { el: $("main") };
  };

  it("clears the property when a plain checked binding goes false", async () => {
    const { el } = await mount(
      `
      <main>
        <script>
          const [on, setOn] = pp.state(true);
        </script>
        <input type="checkbox" checked="{on}" />
        <button onclick="setOn(!on)">toggle</button>
      </main>
      `,
    );

    const box = el.querySelector("input") as HTMLInputElement;
    expect(box.checked).toBe(true);

    (el.querySelector("button") as HTMLButtonElement).click();
    await settle();

    // The attribute was always removed correctly; the property was not.
    expect(box.hasAttribute("checked")).toBe(false);
    expect(box.checked).toBe(false);
  });

  it("restores the property when the user diverges from state", async () => {
    // The rerender has to be caused by something *other* than the checkbox's
    // own state: `pp.state` compares with `Object.is` and setting a value to
    // what it already holds does not rerender at all, so a `setOn(false)` on a
    // box that is already false reconciles nothing — there is no commit.
    const { el } = await mount(
      `
      <main>
        <script>
          const [on, setOn] = pp.state(false);
          const [tick, setTick] = pp.state(0);
          const bump = () => setTick(tick + 1);
        </script>
        <input type="checkbox" checked="{on}" />
        <span>{tick}</span>
        <button onclick="bump()">bump</button>
      </main>
      `,
    );

    const box = el.querySelector("input") as HTMLInputElement;

    // A real click sets the property without touching the attribute, which is
    // exactly the state divergence a controlled box has to snap back from.
    box.checked = true;
    (el.querySelector("button") as HTMLButtonElement).click();
    await settle();

    expect(el.querySelector("span")?.textContent).toBe("1");
    expect(box.checked).toBe(false);
  });

  it("clears the property on keyed loop rows when state deselects them", async () => {
    const { el } = await mount(
      `
      <main>
        <script>
          const [picked, setPicked] = pp.state(["a", "b"]);
          const rows = [{ id: "a" }, { id: "b" }];
          const clearAll = () => setPicked([]);
        </script>
        <ul>
          <template pp-for="r in rows">
            <li key="{r.id}">
              <input type="checkbox" data-row-id="{r.id}" checked="{picked.includes(r.id)}" />
            </li>
          </template>
        </ul>
        <button onclick="clearAll()">clear</button>
      </main>
      `,
    );

    const boxes = () =>
      Array.from(el.querySelectorAll("input")) as HTMLInputElement[];
    expect(boxes().map((b) => b.checked)).toEqual([true, true]);

    (el.querySelector("button") as HTMLButtonElement).click();
    await settle();

    expect(boxes().map((b) => b.hasAttribute("checked"))).toEqual([
      false,
      false,
    ]);
    expect(boxes().map((b) => b.checked)).toEqual([false, false]);
  });

  it("sets the property on keyed loop rows when state selects them", async () => {
    const { el } = await mount(
      `
      <main>
        <script>
          const [picked, setPicked] = pp.state([]);
          const rows = [{ id: "a" }, { id: "b" }];
          const pickAll = () => setPicked(["a", "b"]);
        </script>
        <ul>
          <template pp-for="r in rows">
            <li key="{r.id}">
              <input type="checkbox" checked="{picked.includes(r.id)}" />
            </li>
          </template>
        </ul>
        <button onclick="pickAll()">all</button>
      </main>
      `,
    );

    const boxes = () =>
      Array.from(el.querySelectorAll("input")) as HTMLInputElement[];
    expect(boxes().map((b) => b.checked)).toEqual([false, false]);

    (el.querySelector("button") as HTMLButtonElement).click();
    await settle();

    expect(boxes().map((b) => b.checked)).toEqual([true, true]);
  });

});
