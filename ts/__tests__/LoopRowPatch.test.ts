import { afterEach, describe, expect, it } from "vitest";


import { $, createAppHarness, settle, type AppFiles } from "./fixtures/app-harness.js";
import { boundaryIdOf, closestBoundary, keyOf } from "../ComponentBoundary.js";
import { instanceNamed, scopeNamed } from "./fixtures/components.js";

/** A row by the key it was rendered with: a live row carries no `key` attribute. */
const rowByKey = (root: ParentNode, tag: string, key: string): HTMLElement | null =>
  (Array.from(root.querySelectorAll(tag)) as HTMLElement[]).find((row) => keyOf(row) === key) ?? null;
/** The scope of the component `el` is rendered by. */
const scopeOf = (el: Element) => scopeNamed(boundaryIdOf(closestBoundary(el)!)!)!;

const app = createAppHarness();

afterEach(() => app.teardown());

/**
 * Covers the direct row-patch lanes layered on keyed loop reuse: while a
 * loop's key sequence is stable, the emitted document string stays
 * byte-identical (placeholders for every row) and content changes are applied
 * straight to the live keyed nodes — as evaluated values when the row compiled
 * to a plan, and as parsed row markup otherwise.
 *
 * The observable contract:
 *  - changed rows update text and attributes exactly as a full render would,
 *  - unchanged rows keep DOM node identity and receive no writes,
 *  - reorders, key changes, inserts and removals still reconcile correctly
 *    after any number of patched renders,
 *  - per-row event handlers keep working,
 *  - and boundary-carrying rows refresh only the changed child component.
 */
describe("keyed loop direct row patching", () => {
  /** Mounts `page` as the route, with the components it imports, and answers its root element. */
  const mount = async (page: string, components: AppFiles = {}) => {
    app.mount({ ...components, "src/app/index.html": page });
    await settle();
    return { el: $(".page") };
  };

  it("mounts planned rows and patches a changed one in place", async () => {
    const { el } = await mount(
      `
      <div class="page">
        <script>
          const [rows, setRows] = pp.state(
            Array.from({ length: 5 }, (_, id) => ({ id, label: "Row " + id }))
          );
        </script>
        <ul>
          <template pp-for="row in rows">
            <li key="{row.id}" data-row-id="{row.id}">{row.label}</li>
          </template>
        </ul>
      </div>`,
    );

    expect(
      Array.from(el.querySelectorAll("li"), (li) => [
        keyOf(li),
        li.getAttribute("data-row-id"),
        li.textContent,
      ]),
    ).toEqual([
      ["0", "0", "Row 0"],
      ["1", "1", "Row 1"],
      ["2", "2", "Row 2"],
      ["3", "3", "Row 3"],
      ["4", "4", "Row 4"],
    ]);
    expect(el.querySelector("[pp-keep-run]")).toBeNull();

    const before = Array.from(el.querySelectorAll("li"));
    const setRows = scopeOf(el)
      .setRows as any;
    setRows(
      Array.from({ length: 5 }, (_, id) => ({
        id,
        label: id === 2 ? "Changed" : `Row ${id}`,
      })),
    );
    await settle();

    const after = Array.from(el.querySelectorAll("li"));
    expect(after[2].textContent).toBe("Changed");
    for (let i = 0; i < after.length; i++) expect(after[i]).toBe(before[i]);
  });

  it("bootstraps boundary rows with only a dynamic key", async () => {
    const { el } = await mount(
      `
      <!-- import Child from "@/components/Child.html" -->
      <section class="page">
        <script>
          const rows = Array.from({ length: 4 }, (_, id) => ({ id }));
        </script>
        <div>
          <template pp-for="row in rows">
            <x-child key="{row.id}" label="Literal"></x-child>
          </template>
        </div>
      </section>`,
      {
        "src/components/Child.html": `<article>
          <script>const label = pp.props.label;</script>
          <span>{label}</span>
        </article>`,
      },
    );

    const children = Array.from(el.querySelectorAll("x-child"));
    expect(children).toHaveLength(4);
    expect(children.map((child) => child.textContent?.trim())).toEqual([
      "Literal",
      "Literal",
      "Literal",
      "Literal",
    ]);
    children.forEach((child) => {
      expect(
        instanceNamed(boundaryIdOf(child)!),
      ).toBeDefined();
    });
  });

  it("preserves exact primitive props on boundary rows", async () => {
    (globalThis as any).__ppDirectPropExecuted = 0;
    const { el } = await mount(
      `
      <!-- import Child from "@/components/Child.html" -->
      <section class="page">
        <script>
          const [rows, setRows] = pp.state(
            Array.from({ length: 4 }, (_, id) => ({
              id,
              count: id,
              enabled: false,
              missing: null,
              blank: "",
              payload: "{globalThis.__ppDirectPropExecuted = 1}",
            }))
          );
        </script>
        <div>
          <template pp-for="row in rows">
            <x-child
              key="{row.id}"
              count="{row.count}"
              enabled="{row.enabled}"
              missing="{row.missing}"
              blank="{row.blank}"
              payload="{row.payload}"
            ></x-child>
          </template>
        </div>
      </section>`,
      {
        "src/components/Child.html": `<article>
          <script>const count = pp.props.count;</script>
          <span>{count}</span>
        </article>`,
      },
    );

    const first = el.querySelector("x-child") as HTMLElement;
    const firstId = boundaryIdOf(first)!;
    const firstComponent = instanceNamed(firstId) as any;

    expect(firstComponent.props).toMatchObject({
      count: 0,
      enabled: false,
      missing: null,
      blank: "",
      payload: "{globalThis.__ppDirectPropExecuted = 1}",
    });
    expect((globalThis as any).__ppDirectPropExecuted).toBe(0);

    const before = Array.from(el.querySelectorAll("x-child"));
    const scope = scopeOf(el);
    scope.setRows([
      {
        id: 0,
        count: 9,
        enabled: true,
        missing: undefined,
        blank: "",
        payload: "{globalThis.__ppDirectPropExecuted = 1}",
      },
      ...Array.from({ length: 3 }, (_, offset) => ({
        id: offset + 1,
        count: offset + 1,
        enabled: false,
        missing: null,
        blank: "",
        payload: "{globalThis.__ppDirectPropExecuted = 1}",
      })),
    ]);
    await settle();

    const after = Array.from(el.querySelectorAll("x-child"));
    expect(after[0]).toBe(before[0]);
    expect(firstComponent.props).toMatchObject({
      count: 9,
      enabled: true,
      blank: "",
      payload: "{globalThis.__ppDirectPropExecuted = 1}",
    });
    expect(firstComponent.props.missing).toBeUndefined();
    expect((globalThis as any).__ppDirectPropExecuted).toBe(0);

    scope.setRows([
      {
        id: "0",
        count: 9,
        enabled: true,
        missing: undefined,
        blank: "",
        payload: "{globalThis.__ppDirectPropExecuted = 1}",
      },
      ...Array.from({ length: 3 }, (_, offset) => ({
        id: offset + 1,
        count: offset + 1,
        enabled: false,
        missing: null,
        blank: "",
        payload: "{globalThis.__ppDirectPropExecuted = 1}",
      })),
    ]);
    await settle();

    expect(el.querySelector("x-child")).toBe(first);
    // The key changed type and still reads the same: the row is kept, and a
    // key is never a prop.
    expect("key" in firstComponent.props).toBe(false);
    expect(keyOf(first)).toBe("0");
  });

  it("keeps function props on boundary rows", async () => {
    const { el } = await mount(
      `
      <!-- import Child from "@/components/Child.html" -->
      <section class="page">
        <script>
          const rows = Array.from({ length: 4 }, (_, id) => ({
            id,
            action: () => id + 10,
          }));
        </script>
        <div>
          <template pp-for="row in rows">
            <x-child key="{row.id}" action="{row.action}"></x-child>
          </template>
        </div>
      </section>`,
      {
        "src/components/Child.html": `<article>
          <script>
            const action = pp.props.action;
            const result = action();
          </script>
          <span>{typeof action}:{result}</span>
        </article>`,
      },
    );

    expect(
      Array.from(el.querySelectorAll("article span"), (span) => span.textContent),
    ).toEqual(["function:10", "function:11", "function:12", "function:13"]);
  });

  it("renders table-context rows without parser foster-parenting", async () => {
    const { el } = await mount(
      `
      <section class="page">
        <script>
          const rows = Array.from({ length: 4 }, (_, id) => ({ id, label: "R" + id }));
        </script>
        <table><tbody>
          <template pp-for="row in rows">
            <tr key="{row.id}"><td>{row.label}</td></tr>
          </template>
        </tbody></table>
      </section>`,
    );

    const rows = Array.from(el.querySelectorAll("tbody > tr"));
    expect(rows).toHaveLength(4);
    expect(rows.map((row) => row.textContent)).toEqual(["R0", "R1", "R2", "R3"]);
  });

  it("patches text and attribute values in place across many commits", async () => {
    const { el } = await mount(
      `
      <div class="page">
        <script>
          const [rows, setRows] = pp.state(
            Array.from({ length: 6 }, (_, id) => ({ id, label: "Row " + id + ":0", muted: false }))
          );
        </script>
        <ul>
          <template pp-for="row in rows">
            <li key="{row.id}" data-row-id="{row.id}" hidden="{row.muted}">{row.label}</li>
          </template>
        </ul>
      </div>`,
    );

    const setRows = scopeOf(el).setRows as any;
    let rows = Array.from({ length: 6 }, (_, id) => ({
      id,
      label: `Row ${id}:0`,
      muted: false,
    }));

    // Warm the cache, then snapshot node identity.
    setRows(rows.slice());
    await settle();
    const nodes = Array.from(el.querySelectorAll("li"));

    for (let commit = 1; commit <= 5; commit++) {
      const target = commit % 6;
      rows = rows.map((row) =>
        row.id === target
          ? { ...row, label: `Row ${row.id}:${commit}`, muted: commit % 2 === 1 }
          : row,
      );
      setRows(rows);
      await settle();
    }

    const after = Array.from(el.querySelectorAll("li"));
    expect(after.length).toBe(6);
    for (let i = 0; i < 6; i++) {
      expect(after[i]).toBe(nodes[i]);
    }
    expect(after[5].textContent).toBe("Row 5:5");
    expect(after[5].hasAttribute("hidden")).toBe(true);
    expect(after[4].textContent).toBe("Row 4:4");
    expect(after[4].hasAttribute("hidden")).toBe(false);
    expect(after[0].textContent).toBe("Row 0:0");
    expect(el.querySelectorAll("[pp-keep], [pp-keep-run]").length).toBe(0);
  });

  it("updates every row when all values change", async () => {
    const { el } = await mount(
      `
      <div class="page">
        <script>
          const [rows, setRows] = pp.state(
            Array.from({ length: 8 }, (_, id) => ({ id, label: "Row " + id + ":0" }))
          );
        </script>
        <ul>
          <template pp-for="row in rows">
            <li key="{row.id}">{row.label}</li>
          </template>
        </ul>
      </div>`,
    );

    const setRows = scopeOf(el).setRows as any;
    let rows = Array.from({ length: 8 }, (_, id) => ({ id, label: `Row ${id}:0` }));

    setRows(rows.slice());
    await settle();
    const nodes = Array.from(el.querySelectorAll("li"));

    for (let commit = 1; commit <= 3; commit++) {
      rows = rows.map((row) => ({ ...row, label: `Row ${row.id}:${commit}` }));
      setRows(rows);
      await settle();
    }

    const after = Array.from(el.querySelectorAll("li"));
    expect(after.map((li) => li.textContent)).toEqual(
      rows.map((row) => `Row ${row.id}:3`),
    );
    for (let i = 0; i < 8; i++) expect(after[i]).toBe(nodes[i]);
  });

  it("reconciles a reorder correctly after patched renders", async () => {
    const { el } = await mount(
      `
      <div class="page">
        <script>
          const [rows, setRows] = pp.state([
            { id: "a", label: "Alpha" },
            { id: "b", label: "Beta" },
            { id: "c", label: "Gamma" },
          ]);
        </script>
        <ul>
          <template pp-for="row in rows">
            <li key="{row.id}">{row.label}</li>
          </template>
        </ul>
      </div>`,
    );

    const setRows = scopeOf(el).setRows as any;
    const base = [
      { id: "a", label: "Alpha" },
      { id: "b", label: "Beta" },
      { id: "c", label: "Gamma" },
    ];

    // Patch a value first, so entries for patched rows are poisoned.
    setRows(base.map((r) => (r.id === "b" ? { ...r, label: "Beta 2" } : r)));
    await settle();
    const beta = rowByKey(el, "li", "b") as HTMLLIElement;
    expect(beta.textContent).toBe("Beta 2");

    // Revert the value in the same render as a reorder: the poisoned entry
    // must force a full re-emission for that row rather than trusting a
    // stale string.
    setRows([base[2], base[1], base[0]]);
    await settle();

    expect(
      Array.from(el.querySelectorAll("li"), (li) => li.textContent),
    ).toEqual(["Gamma", "Beta", "Alpha"]);
    expect(rowByKey(el, "li", "b")).toBe(beta);
  });

  it("handles inserts and removals after patched renders", async () => {
    const { el } = await mount(
      `
      <div class="page">
        <script>
          const [rows, setRows] = pp.state([
            { id: 1, label: "One" },
            { id: 2, label: "Two" },
            { id: 3, label: "Three" },
          ]);
        </script>
        <ul>
          <template pp-for="row in rows">
            <li key="{row.id}">{row.label}</li>
          </template>
        </ul>
      </div>`,
    );

    const setRows = scopeOf(el).setRows as any;

    setRows([
      { id: 1, label: "One!" },
      { id: 2, label: "Two" },
      { id: 3, label: "Three" },
    ]);
    await settle();
    expect(rowByKey(el, "li", "1")?.textContent).toBe("One!");

    setRows([
      { id: 1, label: "One!" },
      { id: 9, label: "Nine" },
      { id: 3, label: "Three" },
    ]);
    await settle();

    expect(
      Array.from(el.querySelectorAll("li"), (li) => li.textContent),
    ).toEqual(["One!", "Nine", "Three"]);
  });

  it("keeps per-row handlers working on patched rows", async () => {
    const { el } = await mount(
      `
      <div class="page">
        <script>
          const [rows, setRows] = pp.state([
            { id: 1, label: "One" },
            { id: 2, label: "Two" },
          ]);
          const picked = { ids: [] };
          function pick(row) { picked.ids.push(row.label); }
        </script>
        <ul>
          <template pp-for="row in rows">
            <li key="{row.id}"><button onclick="pick(row)">{row.label}</button></li>
          </template>
        </ul>
      </div>`,
    );

    const setRows = scopeOf(el).setRows as any;

    setRows([
      { id: 1, label: "One" },
      { id: 2, label: "Two" },
    ]);
    await settle();

    // Change row 2's label; its handler must observe the fresh row object.
    setRows([
      { id: 1, label: "One" },
      { id: 2, label: "Two v2" },
    ]);
    await settle();

    const buttons = Array.from(el.querySelectorAll("button"));
    expect(buttons[1].textContent).toBe("Two v2");
    buttons[1].click();
    buttons[0].click();

    expect(scopeOf(el).picked.ids).toEqual([
      "Two v2",
      "One",
    ]);
  });

  it("refreshes only the changed child of a boundary-row loop", async () => {
    const { el } = await mount(
      `
      <!-- import Child from "@/components/Child.html" -->
      <section class="page">
        <script>
          const [rows, setRows] = pp.state(
            Array.from({ length: 4 }, (_, id) => ({ id, label: "Child " + id + ":0" }))
          );
        </script>
        <div>
          <template pp-for="row in rows">
            <x-child key="{row.id}" label="{row.label}"></x-child>
          </template>
        </div>
      </section>`,
      {
        "src/components/Child.html": `<article>
          <script>const label = pp.props.label;</script>
          <span>{label}</span>
        </article>`,
      },
    );
    expect(el.querySelectorAll("article script")).toHaveLength(0);

    const setRows = scopeOf(el).setRows as any;
    let rows = Array.from({ length: 4 }, (_, id) => ({
      id,
      label: `Child ${id}:0`,
    }));

    setRows(rows.slice());
    await settle();
    const hosts = Array.from(el.querySelectorAll("x-child"));
    const articles = Array.from(el.querySelectorAll("article"));

    for (let commit = 1; commit <= 4; commit++) {
      const target = commit % 4;
      rows = rows.map((row) =>
        row.id === target ? { ...row, label: `Child ${row.id}:${commit}` } : row,
      );
      setRows(rows);
      await settle();
    }

    const after = Array.from(el.querySelectorAll("article"));
    const spans = Array.from(el.querySelectorAll("article span"), (s) => s.textContent);
    expect(spans).toEqual([
      "Child 0:4",
      "Child 1:1",
      "Child 2:2",
      "Child 3:3",
    ]);
    for (let i = 0; i < 4; i++) expect(after[i]).toBe(articles[i]);
    const hostsAfter = Array.from(el.querySelectorAll("x-child"));
    expect(hostsAfter).toHaveLength(4);
    for (let i = 0; i < 4; i++) expect(hostsAfter[i]).toBe(hosts[i]);
  });

  it("destroys child components when boundary rows are removed via placeholders", async () => {
    const { el } = await mount(
      `
      <!-- import Child from "@/components/Child.html" -->
      <section class="page">
        <script>
          const [count, setCount] = pp.state(3);
          const rows = Array.from({ length: count }, (_, id) => ({ id, label: "C" + id }));
        </script>
        <div>
          <template pp-for="row in rows">
            <x-child key="{row.id}" label="{row.label}"></x-child>
          </template>
        </div>
      </section>`,
      {
        "src/components/Child.html": `<article>
          <script>const label = pp.props.label;</script>
          <span>{label}</span>
        </article>`,
      },
    );

    const setCount = scopeOf(el)
      .setCount as any;

    // Quiet render so rows become placeholder-backed.
    setCount(3);
    await settle();
    expect(el.querySelectorAll("article").length).toBe(3);
    const removedId = boundaryIdOf(Array.from(el.querySelectorAll("x-child"))[2])!;
    expect(instanceNamed(removedId)).toBeDefined();

    setCount(2);
    await settle();

    expect(el.querySelectorAll("article").length).toBe(2);
    // The removed row's component instance must have been destroyed.
    expect(instanceNamed(removedId)).toBeUndefined();

    setCount(3);
    await settle();
    expect(el.querySelectorAll("article").length).toBe(3);
    expect(
      Array.from(el.querySelectorAll("article span"), (s) => s.textContent),
    ).toEqual(["C0", "C1", "C2"]);
  });

  it("falls back to a full render when a patched row disappears from the DOM", async () => {
    const { el } = await mount(
      `
      <div class="page">
        <script>
          const [rows, setRows] = pp.state([
            { id: 1, label: "One" },
            { id: 2, label: "Two" },
          ]);
        </script>
        <ul>
          <template pp-for="row in rows">
            <li key="{row.id}">{row.label}</li>
          </template>
        </ul>
      </div>`,
    );

    const setRows = scopeOf(el).setRows as any;

    setRows([
      { id: 1, label: "One" },
      { id: 2, label: "Two" },
    ]);
    await settle();

    // Rip a live row out from under the runtime.
    rowByKey(el, "li", "2")!.remove();

    setRows([
      { id: 1, label: "One" },
      { id: 2, label: "Two v2" },
    ]);
    await settle();

    // The list holds its rows, so the one taken out is put back, updated.
    expect(
      Array.from(el.querySelectorAll("li"), (li) => li.textContent),
    ).toEqual(["One", "Two v2"]);
    expect(app.console).toEqual([]);
  });

  it("takes off an attribute whose value is nullish, and a boolean attribute whose value is false", async () => {
    const { el } = await mount(
      `
      <div class="page">
        <script>
          const [rows, setRows] = pp.state([
            { id: 1, title: "t", flag: true },
          ]);
        </script>
        <ul>
          <template pp-for="row in rows">
            <li key="{row.id}" data-title="{row.title}" hidden="{row.flag}">{row.title}</li>
          </template>
        </ul>
      </div>`,
    );

    const setRows = scopeOf(el).setRows as any;
    const li = () => el.querySelector("li")!;

    setRows([{ id: 1, title: "t", flag: true }]);
    await settle();
    expect(li().hasAttribute("hidden")).toBe(true);

    setRows([{ id: 1, title: null, flag: false }]);
    await settle();
    // No value is no attribute, as in React; a false boolean removes the
    // boolean attribute.
    expect(li().hasAttribute("data-title")).toBe(false);
    expect(li().hasAttribute("hidden")).toBe(false);
    expect(li().textContent).toBe("");

    setRows([{ id: 1, title: 0, flag: "yes" }]);
    await settle();
    expect(li().getAttribute("data-title")).toBe("0");
    expect(li().getAttribute("hidden")).toBe("yes");
    expect(li().textContent).toBe("0");
  });
});
