import { afterEach, describe, expect, it } from "vitest";


import { $, createAppHarness, settle } from "./fixtures/app-harness.js";
import { boundaryIdOf, closestBoundary, keyOf } from "../ComponentBoundary.js";
import { scopeNamed } from "./fixtures/components.js";

/** A row by the key it was rendered with: a live row carries no `key` attribute. */
const rowByKey = (root: ParentNode, tag: string, key: string): HTMLElement | null =>
  (Array.from(root.querySelectorAll(tag)) as HTMLElement[]).find((row) => keyOf(row) === key) ?? null;
/** The scope of the component `el` is rendered by. */
const scopeOf = (el: Element) => scopeNamed(boundaryIdOf(closestBoundary(el)!)!)!;

const app = createAppHarness();

afterEach(() => app.teardown());

/**
 * Covers the keyed-row reuse path: a row whose markup did not change is stood in
 * for by a `<tag pp-keep key="...">` placeholder, which the morph pass resolves
 * by repositioning the live node instead of re-parsing and re-diffing it.
 *
 * The observable contract these tests pin down is:
 *  - unchanged rows keep their DOM node identity,
 *  - changed rows still update,
 *  - a placeholder never reaches the live DOM,
 *  - and the optimisation stays off for shapes it cannot represent safely.
 */
describe("keyed loop row reuse", () => {
  /** Mounts `page` as the route and answers its root element. */
  const mount = async (page: string) => {
    app.mount({ "src/app/index.html": page });
    await settle();
    return $(".page");
  };

  it("keeps node identity across a collapsed run while updating one row", async () => {
    const el = await mount(
      `
      <div class="page">
        <script>
          const [selected, setSelected] = pp.state(0);
          const items = Array.from({ length: 12 }, (_, i) => ({
            id: i,
            label: "Row " + i,
          }));
        </script>
        <ul>
          <template pp-for="item in items">
            <li key="{item.id}" class="{item.id === selected ? 'on' : 'off'}">{item.label}</li>
          </template>
        </ul>
      </div>`,
    );

    const row = (key: number) =>
      rowByKey(el, "li", String(key)) as HTMLLIElement;

    scopeOf(el).setSelected(4);
    await settle();

    const untouched = [0, 1, 2, 7, 8, 11].map((k) => [k, row(k)] as const);

    // Rows 4 and 9 change; everything else is reused through run markers.
    scopeOf(el).setSelected(9);
    await settle();

    for (const [key, node] of untouched) {
      expect(row(key)).toBe(node);
    }
    expect(row(4).className).toBe("off");
    expect(row(9).className).toBe("on");
    expect(el.querySelectorAll("li").length).toBe(12);
    expect(el.querySelectorAll("[pp-keep], [pp-keep-run]").length).toBe(0);
    expect(
      Array.from(el.querySelectorAll("li")).map((li) => keyOf(li)),
    ).toEqual(["0","1","2","3","4","5","6","7","8","9","10","11"]);
  });

  it("handles rows removed from and inserted into the middle of a run", async () => {
    const el = await mount(
      `
      <div class="page">
        <script>
          const [dropped, setDropped] = pp.state(false);
          const [extra, setExtra] = pp.state(false);
          const base = Array.from({ length: 10 }, (_, i) => ({
            id: i,
            label: "Row " + i,
          }));
          let items = dropped ? base.filter((item) => item.id !== 4 && item.id !== 5) : base;
          if (extra) {
            items = [...items.slice(0, 3), { id: 99, label: "Inserted" }, ...items.slice(3)];
          }
        </script>
        <ul>
          <template pp-for="item in items">
            <li key="{item.id}">{item.label}</li>
          </template>
        </ul>
      </div>`,
    );

    const keys = () =>
      Array.from(el.querySelectorAll("li")).map((li) => keyOf(li));

    // Establish the cache, then remove two rows from inside what is a run.
    scopeOf(el).setDropped(false);
    await settle();
    const survivor = rowByKey(el, "li", "7") as HTMLLIElement;

    scopeOf(el).setDropped(true);
    await settle();

    expect(keys()).toEqual(["0", "1", "2", "3", "6", "7", "8", "9"]);
    expect(rowByKey(el, "li", "7")).toBe(survivor);

    // Now insert a new row into the middle of the remaining run.
    scopeOf(el).setExtra(true);
    await settle();

    expect(keys()).toEqual(["0", "1", "2", "99", "3", "6", "7", "8", "9"]);
    expect(rowByKey(el, "li", "99")?.textContent).toBe("Inserted");
    expect(rowByKey(el, "li", "7")).toBe(survivor);
    expect(el.querySelectorAll("[pp-keep], [pp-keep-run]").length).toBe(0);
  });

  it("does not abandon reuse when the same rows return after an empty render", async () => {
    const el = await mount(
      `
      <div class="page">
        <script>
          const items = [
            { id: "a", label: "Alpha" },
            { id: "b", label: "Beta" },
          ];
          const [show, setShow] = pp.state(true);
          const visible = show ? items : [];
        </script>
        <ul>
          <template pp-for="item in visible">
            <li key="{item.id}">{item.label}</li>
          </template>
        </ul>
      </div>`,
    );

    scopeOf(el).setShow(false);
    await settle();
    expect(el.querySelectorAll("li").length).toBe(0);

    scopeOf(el).setShow(true);
    await settle();

    expect(Array.from(el.querySelectorAll("li"), (li) => li.textContent)).toEqual([
      "Alpha",
      "Beta",
    ]);
    expect(
      app.console.some((line) => line.includes("Loop row reuse was abandoned")),
    ).toBe(false);
  });

  it("keeps unchanged rows' DOM nodes while updating only the changed row", async () => {
    const el = await mount(
      `
      <div class="page">
        <script>
          const [selected, setSelected] = pp.state(0);
          const items = [
            { id: 1, label: "One" },
            { id: 2, label: "Two" },
            { id: 3, label: "Three" },
          ];
        </script>
        <ul>
          <template pp-for="item in items">
            <li key="{item.id}" class="{item.id === selected ? 'active' : 'idle'}">{item.label}</li>
          </template>
        </ul>
      </div>`,
    );

    const row = (key: string) =>
      rowByKey(el, "li", String(key)) as HTMLLIElement;

    // Render twice before snapshotting: the first render populates the cache,
    // so reuse only becomes possible from the second render onwards.
    scopeOf(el).setSelected(1);
    await settle();

    const before = { one: row("1"), two: row("2"), three: row("3") };
    expect(before.one.className).toBe("active");

    scopeOf(el).setSelected(3);
    await settle();

    // Rows 1 and 3 changed class; row 2 was untouched and must be the same node.
    expect(row("2")).toBe(before.two);
    expect(row("1").className).toBe("idle");
    expect(row("3").className).toBe("active");
    expect(el.querySelectorAll("[pp-keep]").length).toBe(0);
    expect(
      Array.from(el.querySelectorAll("li")).map((li) => li.textContent),
    ).toEqual(["One", "Two", "Three"]);
  });

  it("reuses rows across a reorder without dropping or duplicating them", async () => {
    const el = await mount(
      `
      <div class="page">
        <script>
          const [reversed, setReversed] = pp.state(false);
          const base = [
            { id: "a", label: "Alpha" },
            { id: "b", label: "Beta" },
            { id: "c", label: "Gamma" },
          ];
          const items = reversed ? [...base].reverse() : base;
        </script>
        <ul>
          <template pp-for="item in items">
            <li key="{item.id}">{item.label}</li>
          </template>
        </ul>
      </div>`,
    );

    const beta = rowByKey(el, "li", "b") as HTMLLIElement;

    scopeOf(el).setReversed(true);
    await settle();

    expect(
      Array.from(el.querySelectorAll("li")).map((li) => keyOf(li)),
    ).toEqual(["c", "b", "a"]);
    expect(rowByKey(el, "li", "b")).toBe(beta);
    expect(el.querySelectorAll("[pp-keep]").length).toBe(0);

    scopeOf(el).setReversed(false);
    await settle();

    expect(
      Array.from(el.querySelectorAll("li")).map((li) => li.textContent),
    ).toEqual(["Alpha", "Beta", "Gamma"]);
    expect(el.querySelectorAll("li").length).toBe(3);
  });

  it("keeps per-row handlers working after rows are reused", async () => {
    const el = await mount(
      `
      <div class="page">
        <script>
          const [ticks, setTicks] = pp.state(0);
          const items = [
            { id: 1, label: "One" },
            { id: 2, label: "Two" },
          ];
          const picked = { ids: [] };
          function pick(item) { picked.ids.push(item.id); }
        </script>
        <p>{ticks}</p>
        <ul>
          <template pp-for="item in items">
            <li key="{item.id}"><button onclick="pick(item)">{item.label}</button></li>
          </template>
        </ul>
      </div>`,
    );

    for (let i = 1; i <= 3; i++) {
      scopeOf(el).setTicks(i);
      await settle();
    }

    const buttons = Array.from(el.querySelectorAll("button"));
    buttons[1].click();
    buttons[0].click();

    expect(scopeOf(el).picked.ids).toEqual([
      2, 1,
    ]);
    expect(el.querySelector("p")?.textContent).toBe("3");
  });

  it("reuses table rows without foster-parenting them out of the table", async () => {
    const el = await mount(
      `
      <div class="page">
        <script>
          const [ticks, setTicks] = pp.state(0);
          const rows = [
            { id: "r1", name: "Alpha" },
            { id: "r2", name: "Beta" },
          ];
        </script>
        <p>{ticks}</p>
        <table>
          <tbody>
            <template pp-for="row in rows">
              <tr key="{row.id}"><td>{row.name}</td></tr>
            </template>
          </tbody>
        </table>
      </div>`,
    );

    const firstRow = rowByKey(el, "tr", "r1") as HTMLTableRowElement;

    scopeOf(el).setTicks(1);
    await settle();
    scopeOf(el).setTicks(2);
    await settle();

    const tbody = el.querySelector("tbody") as HTMLTableSectionElement;
    expect(Array.from(tbody.children).map((c) => c.tagName)).toEqual([
      "TR",
      "TR",
    ]);
    expect(rowByKey(el, "tr", "r1")).toBe(firstRow);
    expect(el.querySelectorAll("[pp-keep]").length).toBe(0);
    expect(el.querySelector("td")?.textContent).toBe("Alpha");
  });
});
