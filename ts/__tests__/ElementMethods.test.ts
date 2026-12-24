import { afterEach, describe, expect, it } from "vitest";

import { click, createAppHarness, settle, text } from "./fixtures/app-harness.js";

// What a component hands `pp.imperativeHandle` is callable on its element
// too, so plain JavaScript drives it as it would a native element's method:
// `document.querySelector("x-modal").open()`.

const app = createAppHarness();

afterEach(() => app.teardown());

const MODAL = `<div class="modal">
  <script>
    const [shown, setShown] = pp.state(false);
    const dialogRef = pp.props.dialogRef ?? null;
    pp.imperativeHandle(dialogRef, () => ({
      open: () => setShown(true),
      close: () => setShown(false),
      isOpen: () => shown,
      focus: () => "mine",
    }), [shown]);
  </script>
  <p class="state">{shown ? "open" : "closed"}</p>
</div>`;

type Modal = HTMLElement & { open(): void; close(): void; isOpen(): boolean };

describe("an imperative handle on the element", () => {
  it("is callable on the component's element, and reads the newest render", async () => {
    app.mount({
      "src/components/Modal.html": MODAL,
      "src/app/index.html": `<!-- import Modal from "@/components/Modal.html" -->
        <main><x-modal></x-modal></main>`,
    });
    await settle();

    const modal = document.querySelector("x-modal") as Modal;
    expect(text(".state")).toBe("closed");
    modal.open();
    await settle();
    expect(text(".state")).toBe("open");
    expect(modal.isOpen()).toBe(true);
    modal.close();
    await settle();
    expect(text(".state")).toBe("closed");
    expect(modal.isOpen()).toBe(false);
  });

  it("is the same handle a parent's ref reaches", async () => {
    app.mount({
      "src/components/Modal.html": MODAL,
      "src/app/index.html": `<!-- import Modal from "@/components/Modal.html" -->
        <main>
          <script>
            const dialogRef = pp.ref(null);
            function openIt() { dialogRef.current.open(); }
          </script>
          <x-modal dialog-ref="{dialogRef}"></x-modal>
          <button id="open" onclick="openIt()">open</button>
        </main>`,
    });
    await settle();

    click("#open");
    await settle();
    const modal = document.querySelector("x-modal") as Modal;
    expect(text(".state")).toBe("open");
    expect(modal.isOpen()).toBe(true);
  });

  it("refuses a name the element already has, once, and keeps the element's own", async () => {
    app.mount({
      "src/components/Modal.html": MODAL,
      "src/app/index.html": `<!-- import Modal from "@/components/Modal.html" -->
        <main><x-modal></x-modal></main>`,
    });
    await settle();

    const modal = document.querySelector("x-modal") as Modal;
    expect(modal.focus).toBe(HTMLElement.prototype.focus);
    modal.open();
    await settle();
    const refusals = app.console.filter((line) => line.includes(`cannot put "focus"`));
    expect(refusals).toHaveLength(1);
    expect(refusals[0]).toContain("[PP-ERROR] Component <x-modal>");
  });

  it("goes from the element with the component", async () => {
    app.mount({
      "src/components/Modal.html": MODAL,
      "src/app/index.html": `<!-- import Modal from "@/components/Modal.html" -->
        <main>
          <script>const [rows, setRows] = pp.state([1]);</script>
          <template pp-for="row in rows"><x-modal key="{row}"></x-modal></template>
          <button id="drop" onclick="setRows([])">drop</button>
        </main>`,
    });
    await settle();

    const modal = document.querySelector("x-modal") as Modal;
    expect(typeof modal.open).toBe("function");
    click("#drop");
    await settle();
    expect(document.querySelector("x-modal")).toBeNull();
    expect("open" in modal).toBe(false);
  });
});
