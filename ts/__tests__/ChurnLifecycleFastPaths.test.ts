import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { boundaryIdOf } from "../ComponentBoundary.js";
import { TemplateCompiler } from "../TemplateCompiler.js";

import { $, $$, createAppHarness, settle } from "./fixtures/app-harness.js";
import { instanceNamed, scopeNamed } from "./fixtures/components.js";

const app = createAppHarness();

// Whether a script can observe only `pp.props` is proven from its source:
// by the runtime where the page holds it, and by the server for a script it
// compiled (`propsOnly` in the client registry). Both modes take the
// hookless path.
const sourceApp = app;

const flushMicrotasks = async () => {
  await Promise.resolve();
  await Promise.resolve();
};

const idOf = (el: Element) => boundaryIdOf(el)!;
const instanceOf = (el: Element) => instanceNamed(idOf(el)) as any;
const scopeOf = (el: Element) => scopeNamed(idOf(el))!;

/**
 * Pass-5 churn lifecycle fast paths:
 *  - a compile-proven props-only (or scriptless) component never constructs a
 *    HooksSystem, while its registry bookkeeping stays observable (a truthy
 *    state entry is the nested bootstrap's "already mounted" test),
 *  - direct-built boundary rows share one child derivation (serialization +
 *    probe results) across siblings and churn cycles,
 *  - structurally identical instances share the blueprint's scope-key shape,
 *  - an empty-source morph clears a keyed container without the keyed
 *    bookkeeping walks,
 *  - and none of it changes lifecycle semantics: errors still reach ancestor
 *    boundaries, prior hook state at an id is never clobbered, destroy stays
 *    idempotent, and churned children remount with fresh lifecycle.
 */
describe("churn lifecycle fast paths", () => {
  beforeEach(() => {
    TemplateCompiler.clearCache();
  });

  afterEach(() => {
    app.teardown();
  });

  /** Mounts `page` as the route's page, with the components it imports. */
  const mount = async (
    page: string,
    components: Record<string, string> = {},
    harness = app,
  ) => {
    harness.mount({ ...components, "src/app/index.html": page });
    await settle();
    return { el: $("pulse-route-0") };
  };

  const LEAF = `<article>
    <script>const label = pp.props.label;</script>
    <span>{label}</span>
  </article>`;

  it("mounts a props-only leaf without constructing a HooksSystem", async () => {
    await mount(
      `<!-- import Leaf from "@/components/Leaf.html" -->
      <main><x-leaf label="Leaf"></x-leaf></main>`,
      { "src/components/Leaf.html": LEAF },
      sourceApp,
    );
    const el = $("x-leaf");
    const id = idOf(el);
    const component = instanceOf(el);

    expect(el.textContent?.trim()).toBe("Leaf");
    expect((component as any).hooksSystem).toBeNull();

    // Destroy is idempotent and never allocates the system just to tear down.
    component.destroy();
    component.destroy();
    expect((component as any).hooksSystem).toBeNull();
    expect(instanceNamed(id)).toBeUndefined();
    expect(component.destroyed).toBe(true);
  });

  it("still constructs the HooksSystem for scripts that use hooks", async () => {
    await mount(
      `<!-- import Hookful from "@/components/Hookful.html" -->
      <main><x-hookful></x-hookful></main>`,
      {
        "src/components/Hookful.html": `<section>
          <script>const [n, setN] = pp.state(1);</script>
          <output>{n}</output>
        </section>`,
      },
    );
    const el = $("x-hookful");
    const component = instanceOf(el);

    expect((component as any).hooksSystem).not.toBeNull();
    expect(el.querySelector("output")?.textContent).toBe("1");

    const scope = scopeOf(el);
    (scope.setN as (v: number) => void)(5);
    await flushMicrotasks();
    expect(el.querySelector("output")?.textContent).toBe("5");
    expect((component as any).hooksSystem.getHooks()).toHaveLength(1);
  });

  it("delivers a props-only child render error to the ancestor boundary", async () => {
    const { el } = await mount(
      `<!-- import Crashing from "@/components/Crashing.html" -->
      <section>
        <script>
          const [error, reset] = pp.errorBoundary();
          const failing = error === null;
        </script>
        <p class="status">{error === null ? "ok" : "caught"}</p>
        <div hidden="{!failing}">
          <x-crashing label="x"></x-crashing>
        </div>
      </section>`,
      {
        "src/components/Crashing.html": `<article>
          <script>const label = pp.props.missing.nested;</script>
          <span>{label}</span>
        </article>`,
      },
    );
    await flushMicrotasks();

    // The child is props-only (its script observes only pp.props), so it has
    // no HooksSystem of its own; its render throw must still walk up and latch
    // the parent's boundary.
    expect(el.querySelector(".status")?.textContent).toBe("caught");
  });

  it("reuses one child derivation across direct-built churn cycles", async () => {
    const { el } = await mount(
      `<!-- import ChurnChild from "@/components/ChurnChild.html" -->
      <section>
        <script>
          const [open, setOpen] = pp.state(true);
          const rows = open ? Array.from({ length: 5 }, (_, id) => id) : [];
        </script>
        <div>
          <template pp-for="id in rows">
            <x-churn-child key="{id}" label="{id}"></x-churn-child>
          </template>
        </div>
      </section>`,
      {
        "src/components/ChurnChild.html": `<article>
          <script>const label = pp.props.label;</script>
          <span>Child {label}</span>
        </article>`,
      },
    );

    const scope = () => scopeOf(el);

    const firstCycleIds = $$("x-churn-child").map(idOf);
    expect(firstCycleIds).toHaveLength(5);

    (scope().setOpen as (v: boolean) => void)(false);
    await flushMicrotasks();
    expect(el.querySelectorAll("article")).toHaveLength(0);
    firstCycleIds.forEach((id) => {
      expect(instanceNamed(id)).toBeUndefined();
    });

    (scope().setOpen as (v: boolean) => void)(true);
    await flushMicrotasks();

    const children = $$("x-churn-child");
    expect(children).toHaveLength(5);
    expect(children.map((child) => child.textContent?.trim())).toEqual([
      "Child 0",
      "Child 1",
      "Child 2",
      "Child 3",
      "Child 4",
    ]);

    // The derivation handoff is one-shot and leaves no expando behind.
    const symbols = Object.getOwnPropertySymbols(children[0]);
    expect(
      symbols.filter((s) => s.description === "pp.boundaryChildDerivation"),
    ).toHaveLength(0);

    // Shared derivation must not blur instance identity: distinct components,
    // correct per-row props, and one shared children string.
    const components = children.map((child) => instanceOf(child));
    expect(new Set(components).size).toBe(5);
    expect(components.map((c) => c.props.label)).toEqual([0, 1, 2, 3, 4]);
    expect(components[1].props.children).toBe(components[0].props.children);
  });

  it("renders correct values for later instances via the blueprint scope shape", async () => {
    await mount(
      `<!-- import Leaf from "@/components/Leaf.html" -->
      <main>
        <x-leaf label="Alpha"></x-leaf>
        <x-leaf label="Beta"></x-leaf>
      </main>`,
      { "src/components/Leaf.html": LEAF },
    );

    const [elA, elB] = $$("x-leaf");
    const componentA = instanceOf(elA);
    const componentB = instanceOf(elB);
    await flushMicrotasks();

    expect(elA.textContent?.trim()).toBe("Alpha");
    expect(elB.textContent?.trim()).toBe("Beta");

    // Both instances share the blueprint, and the first render published the
    // scope shape the second consumed.
    expect(componentA).not.toBe(componentB);
    expect(componentA.pipelineBlueprint).toBe(componentB.pipelineBlueprint);
    expect(componentA.pipelineBlueprint.scopeShape).not.toBeNull();
    expect(componentA.pipelineBlueprint.scopeShape.sortedKeys).toEqual([
      "label",
      "pp",
    ]);
  });

  it("keeps per-instance scope derivation when capture helpers are installed", async () => {
    await mount(
      `<!-- import Capture from "@/components/Capture.html" -->
      <main><x-capture></x-capture></main>`,
      {
        "src/components/Capture.html": `<section>
          <script>const label = "captured";</script>
          <span pp-ref="target">{label}</span>
        </section>`,
      },
    );
    const el = $("x-capture");
    const component = instanceOf(el);

    expect(el.querySelector("span")?.textContent).toBe("captured");
    // Ref captures add engine helpers to the committed scope, so the shape is
    // not the script's return object and must not be published for sharing.
    expect((component as any).pipelineBlueprint?.scopeShape ?? null).toBeNull();
  });

  it("clears a keyed container through the empty-source fast path and remounts cleanly", async () => {
    const { el } = await mount(
      `
      <section>
        <script>
          const [items, setItems] = pp.state([1, 2, 3, 4]);
        </script>
        <ul>
          <template pp-for="item in items">
            <li key="{item}" data-id="{item}">Row {item}</li>
          </template>
        </ul>
      </section>`,
    );

    const list = el.querySelector("ul") as HTMLElement & {
      __ppLoopKeyIndex?: Map<string, Element>;
    };
    expect(el.querySelectorAll("li")).toHaveLength(4);

    const scope = scopeOf(el);
    (scope.setItems as (v: number[]) => void)([]);
    await flushMicrotasks();
    expect(el.querySelectorAll("li")).toHaveLength(0);
    expect(list.__ppLoopKeyIndex).toBeUndefined();

    (scope.setItems as (v: number[]) => void)([4, 3, 9]);
    await flushMicrotasks();
    const rows = Array.from(el.querySelectorAll("li"));
    expect(rows.map((row) => row.textContent?.trim())).toEqual([
      "Row 4",
      "Row 3",
      "Row 9",
    ]);
    expect(rows.map((row) => row.getAttribute("data-id"))).toEqual([
      "4",
      "3",
      "9",
    ]);
  });

  it("keeps churned children on fresh lifecycle state across remounts", async () => {
    const { el } = await mount(
      `<!-- import StatefulChild from "@/components/StatefulChild.html" -->
      <section>
        <script>
          const [open, setOpen] = pp.state(true);
          const rows = open ? [0, 1, 2] : [];
        </script>
        <div>
          <template pp-for="id in rows">
            <x-stateful-child key="{id}" label="{id}"></x-stateful-child>
          </template>
        </div>
      </section>`,
      {
        "src/components/StatefulChild.html": `<article>
          <script>
            const label = pp.props.label;
            const [count, setCount] = pp.state(0);
          </script>
          <button onclick="setCount(count + 1)">{label}:{count}</button>
        </article>`,
      },
    );

    const firstButton = () => el.querySelector("button") as HTMLButtonElement;
    firstButton().click();
    await flushMicrotasks();
    expect(firstButton().textContent).toBe("0:1");

    const scope = () => scopeOf(el);
    (scope().setOpen as (v: boolean) => void)(false);
    await flushMicrotasks();
    expect(el.querySelectorAll("article")).toHaveLength(0);

    (scope().setOpen as (v: boolean) => void)(true);
    await flushMicrotasks();
    expect(el.querySelectorAll("article")).toHaveLength(3);
    // Unmounting removed the hook state; the remounted child starts fresh.
    expect(firstButton().textContent).toBe("0:0");
    firstButton().click();
    await flushMicrotasks();
    expect(firstButton().textContent).toBe("0:1");
  });
});
