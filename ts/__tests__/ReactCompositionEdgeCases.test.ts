import { afterEach, describe, expect, it, vi } from "vitest";

import { Component } from "../Component.js";
import { boundaryIdOf, closestBoundary } from "../ComponentBoundary.js";

import { $, click, createAppHarness, settle } from "./fixtures/app-harness.js";
import { instanceNamed, scopeNamed } from "./fixtures/components.js";

const compactText = (value: string | null | undefined) =>
  (value ?? "").replace(/\s+/g, " ").trim();

const app = createAppHarness();

/** The id the runtime minted for the component `el` is, or is written by. */
const idOf = (el: Element) => boundaryIdOf(closestBoundary(el)!)!;

/** The instance of the component that wrote `el`. */
const instanceOf = (el: Element) =>
  instanceNamed(idOf(el)) as Component;

describe("React-style composition edge cases", () => {
  afterEach(() => {
    app.teardown();
    vi.restoreAllMocks();
  });

  it("resolves top-level function and const callbacks in component props", async () => {
    const propCalls: boolean[] = [];
    (window as any).__componentPropCalls = propCalls;

    app.mount({
      "src/components/ComponentPropChild.html": `<div>
        <script>
          const { onOpenChange, onClose } = pp.props;
        </script>

        <button id="invoke-open-prop" onclick="onOpenChange(true)">Open</button>
        <button id="invoke-close-prop" onclick="onClose(false)">Close</button>
      </div>`,
      "src/app/index.html": `<!-- import ComponentPropChild from "@/components/ComponentPropChild.html" -->
        <div class="host">
          <script>
            const [open, setOpen] = pp.state(false);

            function handleOpenChange(next) {
              window.__componentPropCalls.push(next);
              setOpen(next);
            }

            const closeDialog = (next) => {
              window.__componentPropCalls.push(next);
              setOpen(next);
            };
          </script>

          <p id="component-prop-state">{open ? "open" : "closed"}</p>

          <x-component-prop-child
            on-open-change="{handleOpenChange}"
            on-close="{closeDialog}"
          ></x-component-prop-child>
        </div>`,
    });
    await settle();

    const component = instanceOf($(".host"));

    await click("#invoke-open-prop");
    expect(document.getElementById("component-prop-state")?.textContent).toBe(
      "open",
    );

    await click("#invoke-close-prop");
    expect(document.getElementById("component-prop-state")?.textContent).toBe(
      "closed",
    );
    expect(propCalls).toEqual([true, false]);

    component.destroy();
    delete (window as any).__componentPropCalls;
  });

  it("runs a page's script in page scope for the children it passes when the page root is a composition component", async () => {
    // A page whose authored root is another component's tag: the page's own
    // <script> stands beside the tag, and the children the tag passes read it.
    // The script is the page's, so the page runs it and compiles the children's
    // bindings against its own state, while the child keeps its independent
    // same-named state.
    app.mount({
      "src/components/SlotscriptChild.html": `<div class="slotscript-child">
        <slot />
        <p id="comp-var">My Var: { myVar }</p>
        <button id="comp-set" onclick="setMyVar('Component Updated')">Set component</button>
        <script>
          const [myVar, setMyVar] = pp.state("Component Initial Value");
        </script>
      </div>`,
      "src/app/index.html": `<!-- import SlotscriptChild from "@/components/SlotscriptChild.html" -->
        <x-slotscript-child>
          <p id="page-var">Page My Var: { myVar }</p>
          <button id="page-set" onclick="setPage()">Set page</button>
        </x-slotscript-child>
        <script>
          const [myVar, setMyVar] = pp.state("Page Initial Value");

          function setPage() {
            const next = { label: "Page Updated" };
            setMyVar(next.label);
          }
        </script>`,
    });
    await settle();

    const childBoundary = $("x-slotscript-child");
    const component = instanceOf(childBoundary.parentElement!);

    const pageVar = () => document.getElementById("page-var");
    const compVar = () => document.getElementById("comp-var");

    expect(app.console.filter((line) => line.startsWith("error: "))).toEqual([]);
    expect(compactText(pageVar()?.textContent)).toBe(
      "Page My Var: Page Initial Value",
    );
    expect(compactText(compVar()?.textContent)).toBe(
      "My Var: Component Initial Value",
    );

    // The page's script belongs to the page, not to the children's DOM: no
    // copy of it may leak into the child's rendered subtree, where its braces
    // ({ label: ... } above) would be compiled as expressions of the page's
    // scope.
    expect(childBoundary.querySelectorAll("script")).toHaveLength(0);

    // The two states share a name but not identity: updating one must not
    // move the other, exactly like two useState calls in different components.
    await click("#page-set");

    expect(compactText(pageVar()?.textContent)).toBe(
      "Page My Var: Page Updated",
    );
    expect(compactText(compVar()?.textContent)).toBe(
      "My Var: Component Initial Value",
    );

    await click("#comp-set");

    expect(compactText(pageVar()?.textContent)).toBe(
      "Page My Var: Page Updated",
    );
    expect(compactText(compVar()?.textContent)).toBe(
      "My Var: Component Updated",
    );
    expect(app.console.filter((line) => line.startsWith("error: "))).toEqual([]);

    component.destroy();
  });

  it("runs a layout's script in layout scope for the children it passes when the layout root is a composition component", async () => {
    // Same shape as the page case, but the writer is a layout: the layout must
    // still claim the script beside its root tag, for the children it passes.
    app.mount({
      "src/components/LayoutShell.html": `<div class="layout-shell">
        <slot />
        <p id="shell-static">Shell</p>
      </div>`,
      "src/app/layout.html": `<!-- import LayoutShell from "@/components/LayoutShell.html" -->
        <x-layout-shell>
          <p id="layout-var">Layout: { theme }</p>
          <slot />
        </x-layout-shell>
        <script>
          const [theme, setTheme] = pp.state("light");
        </script>`,
      "src/app/index.html": `<main class="page">page</main>`,
    });
    await settle();

    const shellBoundary = $("x-layout-shell");
    const layoutId = idOf(shellBoundary.parentElement!);
    const component = instanceNamed(layoutId) as Component;

    expect(app.console.filter((line) => line.startsWith("error: "))).toEqual([]);
    expect(compactText(document.getElementById("layout-var")?.textContent)).toBe(
      "Layout: light",
    );
    expect(compactText($("#shell-static").textContent)).toBe("Shell");
    expect(compactText($(".page").textContent)).toBe("page");
    expect(scopeNamed(layoutId)?.theme).toBe("light");

    component.destroy();
  });
});
