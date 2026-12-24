import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { boundaryIdOf, isBoundaryElement, keyOf } from "../ComponentBoundary.js";
import { TemplateCompiler } from "../TemplateCompiler.js";

import { $, createAppHarness, type AppFiles } from "./fixtures/app-harness.js";
import { instanceNamed, scopeNamed } from "./fixtures/components.js";
import { destroyMounted, forgetNames } from "../ComponentTree.js";

const flushMicrotasks = async () => {
  await Promise.resolve();
  await Promise.resolve();
};

const app = createAppHarness();

/**
 * Components as loop rows:
 *  - rows of one shape get stable, distinct child ids that do not collide
 *    across loops, parents, or churn cycles, and do not shift the positional
 *    numbering of other elements of the same component,
 *  - props keep typed values, nullish values, reserved-word names,
 *    valueless attributes, kebab-to-camel naming, and static values,
 *  - a stringless mount is followed correctly by value-identical renders,
 *    props changes and forced repaints, and object values keep the string
 *    lane.
 */
describe("fused child mount", () => {
  beforeEach(() => {
    destroyMounted();
    forgetNames();
    TemplateCompiler.clearCache();
    document.body.innerHTML = "";
  });

  afterEach(() => app.teardown());

  /** Mounts the app; `el` is the page's element, `component` its instance. */
  const mount = async (files: AppFiles) => {
    app.mount(files);
    await flushMicrotasks();
    const el = $("pulse-route-0");
    const component = instanceNamed(boundaryIdOf(el)!)!;
    return { el, component };
  };

  /** The component elements below `root`, in document order. */
  const childEls = (root: Element): HTMLElement[] =>
    (Array.from(root.querySelectorAll("*")) as HTMLElement[]).filter((child) =>
      isBoundaryElement(child),
    );

  const childIds = (root: Element): string[] =>
    childEls(root).map((child) => boundaryIdOf(child)!);

  const pageScope = () => scopeNamed(boundaryIdOf($("pulse-route-0"))!)!;

  // A row that shows the label it was passed.
  const LABEL_ROW = `<article>
      <script>const label = pp.props.label;</script>
      <span>{label}</span>
    </article>`;

  it("mints stable, distinct ids for two loops sharing one child component", async () => {
    const { el } = await mount({
      "src/components/TwinChild.html": LABEL_ROW,
      "src/app/index.html": `<!-- import TwinChild from "@/components/TwinChild.html" -->
        <section>
          <script>
            const [rows, setRows] = pp.state([1, 2, 3]);
          </script>
          <div class="a">
            <template pp-for="id in rows">
              <x-twin-child key="{id}" label="{'a' + id}"></x-twin-child>
            </template>
          </div>
          <div class="b">
            <template pp-for="id in rows">
              <x-twin-child key="{id}" label="{'b' + id}"></x-twin-child>
            </template>
          </div>
        </section>`,
    });

    const ids = childIds(el);
    expect(ids).toHaveLength(6);
    expect(new Set(ids).size).toBe(6);

    const labels = ids.map(
      (id) => (instanceNamed(id) as any).props.label,
    );
    expect(labels).toEqual(["a1", "a2", "a3", "b1", "b2", "b3"]);
    expect(el.textContent?.replace(/\s+/g, "")).toBe("a1a2a3b1b2b3");
  });

  it("mints distinct ids for the same shape under two parent instances", async () => {
    const fleetParent = (label: string) => `<!-- import FleetChild from "@/components/FleetChild.html" -->
      <section>
        <script>const [rows] = pp.state([1, 2, 3]);</script>
        <div>
          <template pp-for="id in rows">
            <x-fleet-child key="{id}" label="{${label}}"></x-fleet-child>
          </template>
        </div>
      </section>`;
    await mount({
      "src/components/FleetChild.html": LABEL_ROW,
      "src/components/FleetParentA.html": fleetParent("id"),
      "src/components/FleetParentB.html": fleetParent("id * 10"),
      "src/app/index.html": `<!-- import FleetParentA from "@/components/FleetParentA.html" -->
        <!-- import FleetParentB from "@/components/FleetParentB.html" -->
        <main><x-fleet-parent-a></x-fleet-parent-a><x-fleet-parent-b></x-fleet-parent-b></main>`,
    });

    const rootA = $("x-fleet-parent-a");
    const rootB = $("x-fleet-parent-b");

    const ids = [...childIds(rootA), ...childIds(rootB)];
    expect(ids).toHaveLength(6);
    expect(new Set(ids).size).toBe(6);
    expect(
      ids.map((id) => (instanceNamed(id) as any).props.label),
    ).toEqual([1, 2, 3, 10, 20, 30]);
  });

  it("keeps a static element of the same component working beside loop rows", async () => {
    const { el } = await mount({
      "src/components/MixedChild.html": LABEL_ROW,
      "src/app/index.html": `<!-- import MixedChild from "@/components/MixedChild.html" -->
        <section>
          <script>const [rows] = pp.state([1, 2, 3]);</script>
          <div>
            <template pp-for="id in rows">
              <x-mixed-child key="{id}" label="{id}"></x-mixed-child>
            </template>
          </div>
          <x-mixed-child label="static"></x-mixed-child>
        </section>`,
    });

    const ids = childIds(el);
    expect(ids).toHaveLength(4);
    expect(new Set(ids).size).toBe(4);
    expect(
      ids.map((id) => (instanceNamed(id) as any).props.label),
    ).toEqual([1, 2, 3, "static"]);
    expect(el.textContent?.replace(/\s+/g, "")).toBe("123static");
  });

  it("mounts new components with new ids across churn cycles", async () => {
    const { el } = await mount({
      "src/components/StableIdChild.html": LABEL_ROW,
      "src/app/index.html": `<!-- import StableIdChild from "@/components/StableIdChild.html" -->
        <section>
          <script>
            const [open, setOpen] = pp.state(true);
            const rows = open ? [7, 8, 9] : [];
          </script>
          <div>
            <template pp-for="id in rows">
              <x-stable-id-child key="{id}" label="{id}"></x-stable-id-child>
            </template>
          </div>
        </section>`,
    });

    const firstIds = childIds(el);
    expect(firstIds).toHaveLength(3);

    (pageScope().setOpen as (v: boolean) => void)(false);
    await flushMicrotasks();
    expect(el.querySelectorAll("article")).toHaveLength(0);
    firstIds.forEach((id) => {
      expect(instanceNamed(id)).toBeUndefined();
    });

    (pageScope().setOpen as (v: boolean) => void)(true);
    await flushMicrotasks();
    // Each element mounts a new component, under an id of its own.
    expect(childIds(el)).toHaveLength(3);
    expect(childIds(el).some((one) => firstIds.includes(one))).toBe(false);
    expect(el.textContent?.replace(/\s+/g, "")).toBe("789");
  });

  it("keeps typed values, statics, and drops on boundary rows", async () => {
    const { el, component } = await mount({
      "src/components/SchemaChild.html": `<article>
          <script>const count = pp.props.count;</script>
          <span>{count}</span>
        </article>`,
      "src/app/index.html": `<!-- import SchemaChild from "@/components/SchemaChild.html" -->
        <section>
          <script>
            const [rows, setRows] = pp.state([
              { id: 1, count: 0, flag: false, note: "has {brace}", gone: null },
              { id: 2, count: 5, flag: true, note: "", gone: "kept" },
              { id: 3, count: -1, flag: false, note: "plain", gone: null },
            ]);
          </script>
          <div>
            <template pp-for="row in rows">
              <x-schema-child key="{row.id}"
                count="{row.count}" flag="{row.flag}" note="{row.note}"
                gone="{row.gone}" user-name="{'u' + row.id}"
                data-role="card" class="ignored" bare disabled></x-schema-child>
            </template>
          </div>
        </section>`,
    });

    const children = Array.from(el.querySelectorAll("x-schema-child"));
    expect(children).toHaveLength(3);

    const instances = children.map(
      (child) =>
        instanceNamed(boundaryIdOf(child)!) as any,
    );

    // Exact types survive on every sibling — the first (schema recorder) and
    // the rest (schema consumers) alike.
    // A key names the row to the renderer and is not a prop, as in React.
    expect(instances.map((c) => "key" in c.props)).toEqual([false, false, false]);
    expect(children.map((child) => keyOf(child))).toEqual(["1", "2", "3"]);
    expect(instances.map((c) => c.props.count)).toEqual([0, 5, -1]);
    expect(instances.map((c) => c.props.flag)).toEqual([false, true, false]);
    expect(instances.map((c) => c.props.note)).toEqual([
      "has {brace}",
      "",
      "plain",
    ]);
    // A prop is the component's: the element carries none, whatever its value.
    expect(instances.map((c) => c.props.gone)).toEqual([null, "kept", null]);
    expect(children.map((c) => c.getAttributeNames().filter((name) => name !== "key"))).toEqual([[], [], []]);
    // kebab-case naming, shared statics, valueless attributes, reserved words.
    expect(instances.map((c) => c.props.userName)).toEqual(["u1", "u2", "u3"]);
    expect(instances.map((c) => c.props.dataRole)).toEqual([
      "card",
      "card",
      "card",
    ]);
    // A valueless attribute on a tag is `true`, as in JSX, whatever its name.
    expect(instances.map((c) => c.props.disabled)).toEqual([true, true, true]);
    expect(instances.map((c) => c.props.bare)).toEqual([true, true, true]);
    // A reserved word is a legal key of `pp.props`.
    expect(instances.map((c) => c.props.class)).toEqual(["ignored", "ignored", "ignored"]);
    // One shared children string across the shape.
    expect(instances[1].props.children).toBe(instances[0].props.children);
    expect(instances[2].props.children).toBe(instances[0].props.children);

    // A value-identical parent render recomputes props through the full walk;
    // schema-built mount props must be shallow-equal so no child re-renders.
    const renderCounts = instances.map((c) => c.renderCount);
    const scope = pageScope();
    (scope.setRows as (v: any[]) => void)([
      { id: 1, count: 0, flag: false, note: "has {brace}", gone: null },
      { id: 2, count: 5, flag: true, note: "", gone: "kept" },
      { id: 3, count: -1, flag: false, note: "plain", gone: null },
    ]);
    await flushMicrotasks();
    expect(instances.map((c) => c.renderCount)).toEqual(renderCounts);
    void component;
  });

  it("survives a value-identical render after a mount", async () => {
    // A render whose every planned value is the one the mount wrote leaves
    // the body as it is, and the next change is written as nodes too.
    const { el, component } = await mount({
      "src/app/index.html": `
        <section>
          <script>
            const [tick, setTick] = pp.state(0);
            const label = "steady";
          </script>
          <span>{label}</span>
        </section>`,
    });

    expect(el.querySelector("span")?.textContent).toBe("steady");
    expect((component as any).bodyCommitted).toBe(true);

    (pageScope().setTick as (v: number) => void)(1);
    await flushMicrotasks();
    expect(el.querySelector("span")?.textContent).toBe("steady");
    expect((component as any).bodyPlanDisabled).toBe(false);

    // A later real change still commits through the plan.
    (pageScope().setTick as (v: number) => void)(2);
    await flushMicrotasks();
    expect(el.querySelector("span")?.textContent).toBe("steady");
    expect((component as any).bodyPlanDisabled).toBe(false);
  });

  it("renders a props change immediately after a stringless mount", async () => {
    const { el } = await mount({
      "src/components/StringlessPropsChild.html": LABEL_ROW,
      "src/app/index.html": `<!-- import StringlessPropsChild from "@/components/StringlessPropsChild.html" -->
        <section>
          <script>
            const [rows, setRows] = pp.state([
              { id: 1, label: "first" },
              { id: 2, label: "second" },
              { id: 3, label: "third" },
            ]);
          </script>
          <div>
            <template pp-for="row in rows">
              <x-stringless-props-child key="{row.id}" label="{row.label}"></x-stringless-props-child>
            </template>
          </div>
        </section>`,
    });

    expect(el.textContent?.replace(/\s+/g, "")).toBe("firstsecondthird");

    (pageScope().setRows as (v: any[]) => void)([
      { id: 1, label: "first" },
      { id: 2, label: "CHANGED" },
      { id: 3, label: "third" },
    ]);
    await flushMicrotasks();
    expect(el.textContent?.replace(/\s+/g, "")).toBe("firstCHANGEDthird");
  });

  it("writes an array mount value as nodes, with JSX-child semantics", async () => {
    // An array is its entries in order, as the string pipeline renders it:
    // the plan writes it itself, and the mount stays stringless.
    const { el, component } = await mount({
      "src/app/index.html": `
        <section>
          <script>const parts = ["a", "b", "c"];</script>
          <span>{parts}</span>
        </section>`,
    });

    expect(el.querySelector("span")?.textContent).toBe("abc");
    expect((component as any).bodyCommitted).toBe(true);
  });

  it("repaints through the plan after forceUpdate on a stringless mount", async () => {
    const { el, component } = await mount({
      "src/app/index.html": `
        <section>
          <script>
            const [n, setN] = pp.state(1);
          </script>
          <output>{n}</output>
        </section>`,
    });

    expect(el.querySelector("output")?.textContent).toBe("1");

    (component as any).forceUpdate();
    await flushMicrotasks();
    expect(el.querySelector("output")?.textContent).toBe("1");

    (pageScope().setN as (v: number) => void)(7);
    await flushMicrotasks();
    expect(el.querySelector("output")?.textContent).toBe("7");
    expect((component as any).bodyPlanDisabled).toBe(false);
  });
});
