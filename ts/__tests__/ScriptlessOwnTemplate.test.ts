import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { boundaryIdOf } from "../ComponentBoundary.js";

import { $, $$, createAppHarness } from "./fixtures/app-harness.js";
import { scopeNamed } from "./fixtures/components.js";

const flush = async () => {
  await Promise.resolve();
};

const app = createAppHarness();

/** The scope of the component mounted on `el`. */
const scopeOf = (el: Element) => scopeNamed(boundaryIdOf(el)!);

/**
 * Who compiles a scriptless component's markup? The component, always: what
 * is below its root is its own template, whatever else it holds, and the
 * component around it compiles none of it. What that component has for it
 * arrives as props.
 *
 * `helper` below stands in for any app-level global a template may call. The
 * runtime knows nothing about which helpers exist -- that is the point.
 */
describe("a scriptless component's own template", () => {
  beforeEach(() => {
    delete (globalThis as any).__pwned;
    Object.defineProperty(globalThis, "helper", {
      configurable: true,
      value: (...values: string[]) => values.filter(Boolean).join(" "),
    });
  });

  afterEach(() => {
    try {
      app.teardown();
    } finally {
      delete (globalThis as any).__pwned;
      delete (globalThis as any).helper;
    }
  });

  it("compiles its own bindings beside children it was passed", async () => {
    // The composition shape: a component whose root is another component's tag
    // authors its <script> between that tag, so the script arrives INSIDE the
    // child as children it was passed. The child's own markup is then beside
    // something its parent wrote -- and the child is still the only thing
    // that can compile its own markup.
    app.mount({
      "src/components/Leaf.html": `
        <div class="group">
          <div id="below-root" class='{helper("a", "b")}'></div>
          <slot />
        </div>`,
      "src/components/CompositionOwner.html": `<!-- import Leaf from "@/components/Leaf.html" -->
        <x-leaf><script>const currentPath = "/x";</script></x-leaf>`,
      "src/app/index.html": `<!-- import CompositionOwner from "@/components/CompositionOwner.html" -->
        <div>
          <script>const providerOwned = 1;</script>
          <x-composition-owner></x-composition-owner>
        </div>`,
    });
    await flush();

    expect(document.getElementById("below-root")?.getAttribute("class")).toBe(
      "a b",
    );
  });

  it("compiles its own bindings above a component with a script", async () => {
    app.mount({
      "src/components/Grandchild.html": `<div><script>const own = 1;</script></div>`,
      "src/components/Leaf.html": `<!-- import Grandchild from "@/components/Grandchild.html" -->
        <div class="group">
          <div id="below-root2" class='{helper("c", "d")}'></div>
          <x-grandchild></x-grandchild>
        </div>`,
      "src/app/index.html": `<!-- import Leaf from "@/components/Leaf.html" -->
        <div>
          <script>const providerOwned = 1;</script>
          <x-leaf></x-leaf>
        </div>`,
    });
    await flush();

    expect(document.getElementById("below-root2")?.getAttribute("class")).toBe(
      "c d",
    );
  });

  it("compiles its own bindings with neither", async () => {
    app.mount({
      "src/components/Leaf.html": `
        <div class="group">
          <div id="below-root3" class='{helper("e", "f")}'></div>
        </div>`,
      "src/app/index.html": `<!-- import Leaf from "@/components/Leaf.html" -->
        <div>
          <script>const providerOwned = 1;</script>
          <x-leaf></x-leaf>
        </div>`,
    });
    await flush();

    expect(document.getElementById("below-root3")?.getAttribute("class")).toBe(
      "e f",
    );
  });

  it("does not compile a brace-carrying value a loop passed it", async () => {
    app.mount({
      "src/components/Child.html": `<button class="row">{pp.props.name}</button>`,
      "src/app/index.html": `<!-- import Child from "@/components/Child.html" -->
        <section>
          <script>
            const rows = [{ id: "a", name: "{(globalThis.__pwned = 1, 'X')}" }];
          </script>
          <div id="out">
            <template pp-for="row in rows">
              <x-child key="{row.id}" name="{row.name}"></x-child>
            </template>
          </div>
        </section>`,
    });
    await flush();

    expect((globalThis as any).__pwned).toBeUndefined();
    expect(document.querySelector("#out .row")?.textContent?.trim()).toBe(
      "{(globalThis.__pwned = 1, 'X')}",
    );
  });

  it("reads a loop's row from the props the loop passed it", async () => {
    app.mount({
      "src/components/Child.html": `<button class="ac">{pp.props.name}</button>`,
      "src/app/index.html": `<!-- import Child from "@/components/Child.html" -->
        <section>
          <script>
            const rows = [{ id: "a", name: "alpha" }, { id: "b", name: "beta" }];
          </script>
          <div id="out2">
            <template pp-for="row in rows">
              <x-child key="{row.id}" name="{row.name}"></x-child>
            </template>
          </div>
        </section>`,
    });
    await flush();

    expect(app.console.filter((line) => line.startsWith("error: "))).toEqual([]);
    expect(
      Array.from(document.querySelectorAll("#out2 .ac")).map((el) =>
        el.textContent?.trim(),
      ),
    ).toEqual(["alpha", "beta"]);
  });
});

/**
 * A rendered value is DATA; PulsePoint reads `{...}` in markup as CODE.
 */
describe("brace-carrying values stay data", () => {
  beforeEach(() => {
    delete (globalThis as any).__pwned;
  });

  afterEach(() => {
    try {
      app.teardown();
    } finally {
      delete (globalThis as any).__pwned;
    }
  });

  it("keeps a brace-carrying value inert in plain text and shows it verbatim", async () => {
    app.mount({
      "src/app/index.html": `
        <div>
          <script>const label = "{(globalThis.__pwned = 1, 'X')}";</script>
          <p id="label">{label}</p>
        </div>`,
    });
    await flush();

    expect((globalThis as any).__pwned).toBeUndefined();
    expect(document.getElementById("label")?.textContent).toBe(
      "{(globalThis.__pwned = 1, 'X')}",
    );
  });

  /**
   * The parent evaluates `{row.cls}` in its own scope and hands the RESULT to
   * the component, which writes it on its root. When that result itself
   * contains braces it is data, not a second expression: the component's
   * root carries it as an inert literal instead of re-evaluating it.
   */
  it("keeps a value a parent passed for a component's root attribute inert", async () => {
    app.mount({
      "src/components/AttrChild.html": `<button class="{pp.props.class}">row</button>`,
      "src/app/index.html": `<!-- import AttrChild from "@/components/AttrChild.html" -->
        <section>
          <script>
            const rows = [{ id: "a", cls: "{(globalThis.__pwned = 1, 'X')}" }];
          </script>
          <div id="out3">
            <template pp-for="row in rows">
              <x-attr-child class="{row.cls}" key="{row.id}"></x-attr-child>
            </template>
          </div>
        </section>`,
    });
    await flush();

    expect((globalThis as any).__pwned).toBeUndefined();
    expect(document.querySelector("#out3 button")?.getAttribute("class")).toBe(
      "{(globalThis.__pwned = 1, 'X')}",
    );
  });

  it("keeps a MIXED value passed for a component's root attribute inert", async () => {
    // `class="row {row.cls}"` is the parent's exactly like the single-binding
    // form: the parent concatenates the segments and passes the result.
    app.mount({
      "src/components/MixedChild.html": `<button class="{pp.props.class}">row</button>`,
      "src/app/index.html": `<!-- import MixedChild from "@/components/MixedChild.html" -->
        <section>
          <script>
            const rows = [{ id: "a", cls: "{(globalThis.__pwned = 1, 'X')}" }];
          </script>
          <div id="outm">
            <template pp-for="row in rows">
              <x-mixed-child class="row {row.cls}" key="{row.id}"></x-mixed-child>
            </template>
          </div>
        </section>`,
    });
    await flush();
    await flush();

    expect((globalThis as any).__pwned).toBeUndefined();
    expect(document.querySelector("#outm button")?.getAttribute("class")).toBe(
      "row {(globalThis.__pwned = 1, 'X')}",
    );
  });

  it("still resolves a mixed prop that comes to plain text", async () => {
    // The ordinary case must be unaffected: no braces in the result, no marker,
    // and the child sees the concatenated string as its prop.
    app.mount({
      "src/components/MixedLeaf.html": `
        <div>
          <script>
            const tone = pp.props.tone;
          </script>
          <em class="tone">{tone}</em>
        </div>`,
      "src/app/index.html": `<!-- import MixedLeaf from "@/components/MixedLeaf.html" -->
        <section>
          <script>
            const rows = [{ id: "a", size: "lg" }];
          </script>
          <div id="outm2">
            <template pp-for="row in rows">
              <x-mixed-leaf tone="btn {row.size}" key="{row.id}"></x-mixed-leaf>
            </template>
          </div>
        </section>`,
    });
    await flush();
    await flush();

    const leaf = $("#outm2 x-mixed-leaf");
    expect(scopeOf(leaf)?.pp?.props.tone).toBe("btn lg");
    expect(
      leaf.getAttributeNames().filter((n) => n.startsWith("pp-literal-")),
    ).toEqual([]);
    expect(document.querySelector("#outm2 .tone")?.textContent?.trim()).toBe(
      "btn lg",
    );
  });

  it("carries no literal marker and keeps distinct per-row values across a re-render", async () => {
    app.mount({
      "src/components/AttrChild.html": `<button class="{pp.props.class}">row</button>`,
      "src/app/index.html": `<!-- import AttrChild from "@/components/AttrChild.html" -->
        <section>
          <script>
            const [version, setVersion] = pp.state(0);
            const rows = [
              { id: "a", cls: "{braced-a} v" + version },
              { id: "b", cls: "plain-b v" + version },
            ];
          </script>
          <div id="out4">
            <template pp-for="row in rows">
              <x-attr-child class="{row.cls}" key="{row.id}"></x-attr-child>
            </template>
          </div>
        </section>`,
    });
    await flush();
    await flush();

    const classesOf = () =>
      Array.from(document.querySelectorAll("#out4 button")).map((el) =>
        el.getAttribute("class"),
      );

    expect(classesOf()).toEqual(["{braced-a} v0", "plain-b v0"]);

    // A marker is the runtime's plumbing between its own stages; committed
    // DOM must not carry it.
    for (const el of $$("#out4 button, #out4 x-attr-child")) {
      expect(
        el.getAttributeNames().filter((n) => n.startsWith("pp-literal-")),
      ).toEqual([]);
    }

    scopeOf($("pulse-route-0"))!.setVersion(1);
    await flush();
    await flush();
    await flush();

    // The braced value is still data after the re-render, and both rows track
    // the new value.
    expect(classesOf()).toEqual(["{braced-a} v1", "plain-b v1"]);
  });

  it("delivers a brace-carrying value to the child as a literal string prop", async () => {
    app.mount({
      "src/components/AttrLeaf.html": `
        <div>
          <script>
            const tip = pp.props.tip;
          </script>
          <em class="tip">{tip}</em>
        </div>`,
      "src/app/index.html": `<!-- import AttrLeaf from "@/components/AttrLeaf.html" -->
        <section>
          <script>
            const rows = [{ id: "a", tip: "{not.code}" }];
          </script>
          <div id="out5">
            <template pp-for="row in rows">
              <x-attr-leaf tip="{row.tip}" key="{row.id}"></x-attr-leaf>
            </template>
          </div>
        </section>`,
    });
    await flush();
    await flush();

    expect(
      document.querySelector("#out5 .tip")?.textContent?.trim(),
    ).toBe("{not.code}");
    // And never as a stray marker prop.
    const leafScope = scopeOf($("#out5 x-attr-leaf"));
    expect(leafScope?.pp?.props.tip).toBe("{not.code}");
    expect(
      Object.keys(leafScope?.pp?.props ?? {}).some((k) =>
        k.startsWith("ppLiteral"),
      ),
    ).toBe(false);
  });
});
