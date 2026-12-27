import { afterEach, describe, expect, it } from "vitest";

import { $, createAppHarness, settle } from "./fixtures/app-harness.js";

const app = createAppHarness();

afterEach(() => app.teardown());

/**
 * One gesture on a checkbox, a radio or a select is several events, and with
 * a real one the browser runs microtasks between any two handlers.
 * `element.click()` never does: its caller is still on the stack. So these
 * fire the events themselves, with the pause a browser leaves.
 */
async function gesture(control: HTMLInputElement | HTMLSelectElement, names: string[], change: () => void) {
  change();
  for (const name of names) {
    // A plain event: a `MouseEvent` would make jsdom change the box again.
    control.dispatchEvent(new Event(name, { bubbles: true }));
    for (let i = 0; i < 20; i++) await Promise.resolve();
  }
  await settle();
  await new Promise((resolve) => setTimeout(resolve, 5));
}

const pick = (box: HTMLInputElement) =>
  gesture(box, ["click", "input", "change"], () => { box.checked = box.type === "radio" || !box.checked; });

describe("a choice control inside elements that hear its events", () => {
  it.each([
    ["does nothing", "noted()"],
    ["renders", "setCount(count + 1)"],
  ])("a checkbox toggles both ways when a click handler around it %s", async (_, code) => {
    app.mount({
      "src/app/index.html": `
        <main>
          <script>
            const [on, setOn] = pp.state(false);
            const [count, setCount] = pp.state(0);
            function noted() {}
          </script>
          <div onclick="${code}">
            <input type="checkbox" checked="{on}" onchange="setOn(event.currentTarget.checked)" />
          </div>
          <p>{on ? "on" : "off"}</p>
        </main>`,
    });
    await settle();
    const box = $("input") as HTMLInputElement;
    await pick(box);
    expect([box.checked, $("p").textContent]).toEqual([true, "on"]);
    await pick(box);
    expect([box.checked, $("p").textContent]).toEqual([false, "off"]);
  });

  it("a radio is chosen when a click handler around the group renders it", async () => {
    app.mount({
      "src/app/index.html": `
        <main>
          <script>
            const [size, setSize] = pp.state("s");
            const [count, setCount] = pp.state(0);
            function choose(event) { if (event.currentTarget.checked) setSize(event.currentTarget.value); }
          </script>
          <div onclick="setCount(count + 1)">
            <input type="radio" name="size" value="s" checked="{size === 's'}" onchange="choose(event)" />
            <input type="radio" name="size" value="m" checked="{size === 'm'}" onchange="choose(event)" />
          </div>
          <p>{size} {count}</p>
        </main>`,
    });
    await settle();
    const [small, medium] = Array.from(document.querySelectorAll("input"));
    await pick(medium);
    expect([small.checked, medium.checked, $("p").textContent]).toEqual([false, true, "m 1"]);
  });

  it("a select and a checkbox change inside a form that hears input", async () => {
    app.mount({
      "src/app/index.html": `
        <main>
          <script>
            const [value, setValue] = pp.state("x");
            const [on, setOn] = pp.state(false);
            const [edits, setEdits] = pp.state(0);
          </script>
          <form oninput="setEdits(edits + 1)">
            <select value="{value}" onchange="setValue(event.currentTarget.value)">
              <option value="x">x</option>
              <option value="y">y</option>
            </select>
            <input type="checkbox" checked="{on}" onchange="setOn(event.currentTarget.checked)" />
          </form>
          <p>{value} {String(on)} {edits}</p>
        </main>`,
    });
    await settle();
    const select = $("select") as HTMLSelectElement;
    await gesture(select, ["input", "change"], () => { select.value = "y"; });
    const box = $("input") as HTMLInputElement;
    await gesture(box, ["input", "change"], () => { box.checked = true; });
    expect([select.value, box.checked, $("p").textContent]).toEqual(["y", true, "y true 2"]);
  });

  it("every handler of one change reads what the user chose", async () => {
    app.mount({
      "src/app/index.html": `
        <main>
          <script>
            const [on, setOn] = pp.state(false);
            const [count, setCount] = pp.state(0);
          </script>
          <form onchange="setOn(event.target.checked)">
            <fieldset onchange="setCount(count + 1)">
              <input type="checkbox" checked="{on}" />
            </fieldset>
          </form>
          <p>{String(on)} {count}</p>
        </main>`,
    });
    await settle();
    const box = $("input") as HTMLInputElement;
    // The inner handler renders and takes nothing; the outer one still reads it.
    await gesture(box, ["click", "input", "change"], () => { box.checked = true; });
    expect([box.checked, $("p").textContent]).toEqual([true, "true 1"]);
  });

  it.each([
    ["change is not taken", ["click", "input", "change"]],
    ["change never comes", ["click"]],
  ])("a box shows its state again when the %s", async (_, names) => {
    app.mount({
      "src/app/index.html": `
        <main>
          <script>function noted() {}</script>
          <div onclick="noted()"><input type="checkbox" checked="{false}" onchange="noted()" /></div>
        </main>`,
    });
    await settle();
    const box = $("input") as HTMLInputElement;
    await gesture(box, names, () => { box.checked = true; });
    expect(box.checked).toBe(false);
  });
});
