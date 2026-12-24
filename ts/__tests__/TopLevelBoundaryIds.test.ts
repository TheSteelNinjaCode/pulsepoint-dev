import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { $, createAppHarness } from "./fixtures/app-harness.js";
import { boundaryIdOf } from "../ComponentBoundary.js";
import { TemplateCompiler } from "../TemplateCompiler.js";
import { instanceNamed } from "./fixtures/components.js";

const app = createAppHarness();

const flush = async () => {
  for (let i = 0; i < 6; i++) await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
};

/** The component mounted on `el`. */
const instanceOf = (el: Element) =>
  instanceNamed(boundaryIdOf(el)!) as unknown as { destroy(): void };

const dialogComponent = (children: string) => `
  <div class="contents">
    <dialog pp-ref="{dialog}" aria-label="Rename">
      <div class="p-4">${children}</div>
    </dialog>
    <script>
      const dialog = pp.ref(null);
    </script>
  </div>`;

describe("a component whose root holds its own ref'd dialog", () => {
  beforeEach(() => {
    TemplateCompiler.clearCache();
  });

  afterEach(() => app.teardown());

  for (const [name, own, passed] of [
    ["static children", `<p id="kid">hello</p>`, ``],
    ["children the page owns", `<slot />`, `<p id="kid">{label}</p>`],
  ] as const) {
    it(`keeps the element, with ${name}`, async () => {
      app.mount({
        "src/components/RenameDialog.html": dialogComponent(own),
        "src/app/index.html": `<!-- import RenameDialog from "@/components/RenameDialog.html" -->
        <main>
          <button id="bump" onclick="setLabel(label + '!')">bump</button>
          <x-rename-dialog>${passed}</x-rename-dialog>
          <script>const [label, setLabel] = pp.state("hello");</script>
        </main>`,
      });
      const component = instanceOf($("pulse-route-0"));
      await flush();

      expect(document.querySelectorAll("dialog")).toHaveLength(1);
      expect(document.getElementById("kid")?.textContent).toBe("hello");

      (document.getElementById("bump") as HTMLButtonElement).click();
      await flush();
      expect(document.querySelectorAll("dialog")).toHaveLength(1);
      component.destroy();
    });
  }

  it("keeps the element of a component nested in a scripted parent", async () => {
    // The dialog component is placed by another component,
    // takes its props from it, and owns its root's events.
    app.mount({
      "src/components/HelpDialog.html": `
        <div class="contents">
          <dialog pp-ref="{dialog}" aria-label="Help" onclose="closed()">
            <button id="x" onclick="dialog.current?.close()">x</button>
            <div class="p-4"><table><tbody><tr><td id="kid">g d</td></tr></tbody></table></div>
          </dialog>
          <script>
            const dialog = pp.ref(null);
            function closed() { pp.props.onClose?.(); }
          </script>
        </div>`,
      "src/components/Palette.html": `<!-- import HelpDialog from "./HelpDialog.html" -->
      <div class="contents">
        <button id="open" onclick="setOpen(true)">open</button>
        <x-help-dialog shown="{open}" on-close="{close}"></x-help-dialog>
        <script>
          const [open, setOpen] = pp.state(false);
          const close = pp.memo(() => () => setOpen(false), []);
        </script>
      </div>`,
      "src/app/index.html": `<!-- import Palette from "@/components/Palette.html" -->
        <main><x-palette></x-palette></main>`,
    });
    const component = instanceOf($("x-palette"));
    await flush();

    expect(document.querySelectorAll("dialog")).toHaveLength(1);
    expect(document.getElementById("kid")?.textContent).toBe("g d");

    (document.getElementById("open") as HTMLButtonElement).click();
    await flush();
    expect(document.querySelectorAll("dialog")).toHaveLength(1);
    component.destroy();
  });

  it("keeps both elements for two instances of one component", async () => {
    app.mount({
      "src/components/LabelDialog.html": `
        <div class="contents">
          <dialog pp-ref="{dialog}" aria-label="{pp.props.label}">
            <p class="kid">{pp.props.label}</p>
          </dialog>
          <script>
            const dialog = pp.ref(null);
          </script>
        </div>`,
      "src/components/Palette.html": `<!-- import LabelDialog from "./LabelDialog.html" -->
      <div class="contents">
        <button id="open" onclick="setOpen(true)">open</button>
        <x-label-dialog label="Palette" shown="{open}"></x-label-dialog>
        <x-label-dialog label="Help" shown="{help}"></x-label-dialog>
        <script>
          const [open, setOpen] = pp.state(false);
          const [help, setHelp] = pp.state(false);
        </script>
      </div>`,
      "src/app/index.html": `<!-- import Palette from "@/components/Palette.html" -->
        <main><x-palette></x-palette></main>`,
    });
    const component = instanceOf($("x-palette"));
    await flush();

    expect(document.querySelectorAll("dialog")).toHaveLength(2);
    expect([...document.querySelectorAll(".kid")].map((e) => e.textContent)).toEqual([
      "Palette",
      "Help",
    ]);
    (document.getElementById("open") as HTMLButtonElement).click();
    await flush();
    expect(document.querySelectorAll("dialog")).toHaveLength(2);
    component.destroy();
  });

  it("mounts a layout holding a component with a dialog and a page with its own state, as separate instances", async () => {
    // A root layout's chrome holds a component with a dialog; the page it
    // places at its `<slot />` is a component of its own, with its own state.
    app.mount({
      "src/components/HelpDialog.html": `
        <div class="contents">
          <dialog pp-ref="{dialog}"><p id="kid">help</p></dialog>
          <script>
            const dialog = pp.ref(null);
          </script>
        </div>`,
      "src/app/layout.html": `<!-- import HelpDialog from "@/components/HelpDialog.html" -->
        <div class="layout">
          <header><x-help-dialog></x-help-dialog></header>
          <main><slot /></main>
        </div>`,
      "src/app/index.html": `
        <div class="contents">
          <button id="bump" onclick="setCount(count + 1)">{count}</button>
          <script>const [count, setCount] = pp.state(0);</script>
        </div>`,
    });
    await flush();

    expect(document.querySelectorAll("dialog")).toHaveLength(1);
    expect(document.getElementById("kid")?.textContent).toBe("help");

    // The layout and the page are two instances, the page inside the layout.
    const layout = $("pulse-route-0");
    const page = $("pulse-route-1");
    expect(boundaryIdOf(layout)).toBeTruthy();
    expect(boundaryIdOf(page)).toBeTruthy();
    expect(boundaryIdOf(page)).not.toBe(boundaryIdOf(layout));
    expect(instanceNamed(boundaryIdOf(page)!)).not.toBe(
      instanceNamed(boundaryIdOf(layout)!),
    );
    expect(layout.contains(page)).toBe(true);
    expect(layout.contains($("header"))).toBe(true);
    expect(page.contains($("header"))).toBe(false);
    expect(page.contains($("#bump"))).toBe(true);

    (document.getElementById("bump") as HTMLButtonElement).click();
    await flush();
    expect(document.getElementById("bump")?.textContent).toBe("1");
    expect(document.querySelectorAll("dialog")).toHaveLength(1);
    expect(app.console).toEqual([]);
  });
});
