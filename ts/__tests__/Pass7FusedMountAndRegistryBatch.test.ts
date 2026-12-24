import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { boundaryIdOf, closestBoundary } from "../ComponentBoundary.js";
import { TemplateCompiler } from "../TemplateCompiler.js";

import { $, createAppHarness, settle, type AppFiles } from "./fixtures/app-harness.js";
import { instanceNamed, scopeNamed } from "./fixtures/components.js";

/**
 * Pass-7 churn trims:
 *  - a destroy sweep leaves no registry entry behind for the rows it removed,
 *  - the fresh-identity fast path threads the mint's probe results through
 *    the mount (skipping re-probes) without ever firing for a reclaimed or
 *    externally seeded id,
 *  - a row whose planned value cannot be written directly renders through the
 *    string pipeline, and script errors still reach ancestor boundaries,
 *  - a nested component's form-default materialization still runs when the
 *    parent holds captured form state (the per-child call is gated per pass now).
 */
describe("pass-7 fused mount and registry batching", () => {
  const app = createAppHarness();

  beforeEach(() => {
    TemplateCompiler.clearCache();
  });

  afterEach(() => app.teardown());

  /** Mounts the page; `el` is the page's root, `id` the id minted for the page. */
  const mount = async (files: AppFiles) => {
    app.mount(files);
    await settle();
    const el = $(".page");
    return { el, id: boundaryIdOf(closestBoundary(el)!)! };
  };

  /** The ids minted for the rows, in document order. */
  const childIds = (root: Element): string[] =>
    Array.from(root.querySelectorAll("x-row")).map((child) => boundaryIdOf(child)!);

  /** A page that loops `<x-row label="{id}">` over `rows`, around `script`. */
  const host = (script: string, before = "") => `<!-- import Row from "@/components/Row.html" -->
    <section class="page">
      <script>${script}</script>
      ${before}
      <div>
        <template pp-for="id in rows">
          <x-row key="{id}" label="{id}"></x-row>
        </template>
      </div>
    </section>`;

  const CHURN: AppFiles = {
    "src/components/Row.html": `<article>
      <script>const label = pp.props.label;</script>
      <span>Child {label}</span>
    </article>`,
    "src/app/index.html": host(`
      const [open, setOpen] = pp.state(true);
      const rows = open ? [1, 2, 3, 4, 5] : [];
    `),
  };

  it("writes a row whose planned value is an array as nodes", async () => {
    const { el } = await mount({
      "src/components/Row.html": `<article>
        <script>
          const label = pp.props.label;
          const shown = label > 1 ? ["x", label] : "solo";
        </script>
        <span>{shown}</span>
      </article>`,
      "src/app/index.html": host(`const [rows] = pp.state([1, 2, 3]);`),
    });

    // Every row commits stringlessly: the plan writes an array as its
    // entries in order, JSX-child semantics.
    expect(el.textContent?.replace(/\s+/g, "")).toBe("solox2x3");

    const instances = childIds(el).map(
      (id) => instanceNamed(id) as any,
    );
    expect(instances).toHaveLength(3);
    expect(instances.map((c) => c.bodyCommitted)).toEqual([true, true, true]);
    expect(instances.map((c) => c.props.label)).toEqual([1, 2, 3]);
  });

  it("never renders an object shaped like the compiler's raw-HTML value as markup", async () => {
    // Only the compiler can make a raw-HTML value. An object a page builds or
    // receives as data is an invalid child whatever its keys: rows 2 and 3
    // render nothing where the object stood, with an error.
    const { el } = await mount({
      "src/components/Row.html": `<article>
        <script>
          const label = pp.props.label;
          const chunk = label > 1
            ? { __ppRawHtml: "<em class='raw'>injected " + label + "</em>" }
            : "plain";
        </script>
        <div>{chunk}</div>
      </article>`,
      "src/app/index.html": host(`const [rows] = pp.state([1, 2, 3]);`),
    });

    expect(el.querySelectorAll("article")).toHaveLength(3);
    expect(el.querySelectorAll("em.raw").length).toBe(0);
    expect(el.innerHTML).not.toContain("injected");
    expect(el.textContent?.replace(/\s+/g, "")).toBe("plain");
    expect(
      app.console.some(
        (line) => line.startsWith("error: ") && line.includes("Invalid template child"),
      ),
    ).toBe(true);
  });

  it("delivers a fused child's script error to the ancestor boundary", async () => {
    const { el } = await mount({
      "src/components/Row.html": `<article>
        <script>
          const label = pp.props.label;
          if (label > 1) { pp.props.missing.deep; }
        </script>
        <span>{label}</span>
      </article>`,
      "src/app/index.html": host(
        `
        const [error, reset] = pp.errorBoundary();
        const rows = error === null ? [1, 2, 3] : [];
      `,
        `<p class="status">{error === null ? "ok" : "caught"}</p>`,
      ),
    });
    await settle();

    // Row 1 mounted cleanly (and recorded the shape); row 2 threw inside the
    // fused lane, and the error walked up to the host's boundary.
    expect(el.querySelector(".status")?.textContent).toBe("caught");
  });

  it("leaves every registry entry empty after the batched churn sweep", async () => {
    const { el, id } = await mount(CHURN);
    const firstIds = childIds(el);
    expect(firstIds).toHaveLength(5);
    expect(instanceNamed(id).children.size).toBeGreaterThan(0);

    const scope = () => scopeNamed(id)!;
    (scope().setOpen as (v: boolean) => void)(false);
    await settle();

    expect(el.querySelectorAll("article")).toHaveLength(0);
    firstIds.forEach((id) => {
      expect(instanceNamed(id)).toBeUndefined();
      expect(scopeNamed(id)).toBeUndefined();
    });
    expect(instanceNamed(id).children.size).toBe(0);
  });

  it("materializes a nested component's controlled value when the parent holds form captures", async () => {
    const { el, id } = await mount({
      "src/components/FormInput.html": `<input class="nested" value="{pp.props.value}">`,
      "src/app/index.html": `<!-- import FormInput from "@/components/FormInput.html" -->
        <section class="page">
          <script>const [v, setV] = pp.state("seeded");</script>
          <input class="own" value="{v}">
          <x-form-input value="{v}"></x-form-input>
        </section>`,
    });

    const input = el.querySelector("input.nested") as HTMLInputElement;
    const own = el.querySelector("input.own") as HTMLInputElement;
    expect(input.value).toBe("seeded");
    expect(own.value).toBe("seeded");

    const scope = scopeNamed(id)!;
    (scope.setV as (v: string) => void)("changed");
    await settle();
    expect(el.querySelector("input.nested")).toBe(input);
    expect(input.value).toBe("changed");
    expect(own.value).toBe("changed");
  });

  it("materializes a nested component's controlled select value from the parent's prop", async () => {
    const { el, id } = await mount({
      "src/components/FruitSelect.html": `<select value="{pp.props.value}">
        <option value="apple">Apple</option>
        <option value="pear">Pear</option>
        <option value="plum">Plum</option>
      </select>`,
      "src/app/index.html": `<!-- import FruitSelect from "@/components/FruitSelect.html" -->
        <section class="page">
          <script>const [fruit, setFruit] = pp.state("pear");</script>
          <x-fruit-select value="{fruit}"></x-fruit-select>
        </section>`,
    });

    const select = el.querySelector("select") as HTMLSelectElement;
    expect(select.value).toBe("pear");

    const scope = scopeNamed(id)!;
    (scope.setFruit as (v: string) => void)("plum");
    await settle();
    expect(el.querySelector("select")).toBe(select);
    expect(select.value).toBe("plum");
  });

  it("keeps a nested component select's value when its options are their own components", async () => {
    const { el, id } = await mount({
      "src/components/AppleOption.html": `<option value="apple">Apple</option>`,
      "src/components/PearOption.html": `<option value="pear">Pear</option>`,
      "src/components/FruitSelect.html": `<!-- import AppleOption from "./AppleOption.html" -->
        <!-- import PearOption from "./PearOption.html" -->
        <select value="{pp.props.value}">
          <x-apple-option></x-apple-option>
          <x-pear-option></x-pear-option>
        </select>`,
      "src/app/index.html": `<!-- import FruitSelect from "@/components/FruitSelect.html" -->
        <section class="page">
          <script>const [fruit, setFruit] = pp.state("pear");</script>
          <x-fruit-select value="{fruit}"></x-fruit-select>
        </section>`,
    });

    const select = el.querySelector("select") as HTMLSelectElement;
    expect(Array.from(select.options).map((option) => option.value)).toEqual(["apple", "pear"]);
    expect(Array.from(select.options).every((option) => boundaryIdOf(option))).toBe(true);
    expect(select.value).toBe("pear");

    const scope = scopeNamed(id)!;
    (scope.setFruit as (v: string) => void)("apple");
    await settle();
    expect(el.querySelector("select")).toBe(select);
    expect(select.value).toBe("apple");
    expect(app.console).toEqual([]);
  });
});
