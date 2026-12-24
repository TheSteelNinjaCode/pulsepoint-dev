import { afterEach, describe, expect, it, vi } from "vitest";

import { Component } from "../Component.js";
import { boundaryIdOf, closestBoundary, isBoundaryElement } from "../ComponentBoundary.js";

import { $, $$, createAppHarness, settle } from "./fixtures/app-harness.js";
import { scopeNamed } from "./fixtures/components.js";

// Converted from Component.test.ts (the tests that started at lines 2413-3922):
// children a tag passes and the scope they read, components in tables and
// loops, and what a render may and may not do to a form control its user is
// typing in. Every page here is written as an app writes it. Markup reads only
// the scope of the file it is written in: what a component's children need
// from the page reaches them as props.

const app = createAppHarness();

const flushMicrotasks = async () => {
  await Promise.resolve();
};

const flushDeferredNativeInputRender = async () => {
  vi.advanceTimersByTime(90);
  vi.advanceTimersByTime(16);
  vi.runOnlyPendingTimers();
  await flushMicrotasks();
};

const compactText = (value: string | null | undefined) =>
  value?.replace(/\s+/g, " ").trim();

/** The id the runtime minted for the component `el` is, or is inside. */
const idOf = (el: Element) => boundaryIdOf(closestBoundary(el)!)!;

/** The scope of the component `el` is, or is inside. */
const scopeOf = (el: Element) => scopeNamed(idOf(el));

const errors = () => app.console.filter((line) => line.startsWith("error: "));

const byId = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.getElementById(id) as T;

/**
 * Mounts a one-file page under fake timers, as the tests that watch a
 * deferred input render need: nothing but microtasks may pass by itself.
 */
const mountPageWithFakeTimers = (page: string) => {
  vi.useFakeTimers();
  app.mount({ "src/app/index.html": page });
};

afterEach(() => {
  vi.useRealTimers();
  Component.resetPerfStats();
  Component.setPerfEnabled(false);
  app.teardown();
});

describe("children a tag passes and the scope they read", () => {
  it("resolves the children of a file's own root tag against the file's scope", async () => {
    app.mount({
      "src/components/Frame.html": `<div class="frame"><slot /></div>`,
      "src/app/index.html": `<!-- import Frame from "@/components/Frame.html" -->
        <x-frame>
          <script>
            const [label, setLabel] = pp.state("ready");

            function toggleLabel() {
              setLabel((prev) => (prev === "ready" ? "active" : "ready"));
            }
          </script>

          <button id="self-owned-trigger" type="button" onclick="toggleLabel()">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              class="size-4"
            >
              <circle cx="11" cy="11" r="8"></circle>
              <path d="m21 21-4.3-4.3"></path>
            </svg>
            <span id="self-owned-label">{label}</span>
          </button>
        </x-frame>`,
    });
    await settle();

    const root = $(".frame");
    const trigger = byId<HTMLButtonElement>("self-owned-trigger");
    const label = byId<HTMLSpanElement>("self-owned-label");

    expect(root.querySelector("template")).toBeNull();
    expect(root.querySelector("svg")).not.toBeNull();
    expect(compactText(label.textContent)).toBe("ready");

    trigger.click();
    await settle();

    expect(compactText(label.textContent)).toBe("active");
    expect(app.console).toEqual([]);
  });

  it("runs a composition component's state script, written among the children of its root tag", async () => {
    // Regression: a composition component whose authored root is another
    // component tag (e.g. `<x-card>`) writes its state <script> inside that
    // root, among the children the tag passes — behind the component the tag
    // names, and after a nested tag. The script is the file's, not a child:
    // when it did not run, every binding of the file resolved against
    // undefined state ("showPassword is not defined").
    app.mount({
      "src/components/Card.html": `<div data-slot="card"><slot /></div>`,
      "src/components/CardContent.html": `<div data-slot="card-content"><slot /></div>`,
      "src/components/PasswordCard.html": `<!-- import Card from "@/components/Card.html" -->
        <!-- import CardContent from "@/components/CardContent.html" -->
        <x-card>
          <x-card-content>
            <input
              id="composition-password"
              type="{showPassword ? 'text' : 'password'}"
            />
            <button
              id="composition-toggle"
              type="button"
              onclick="setShowPassword(!showPassword)"
            >
              toggle
            </button>
          </x-card-content>

          <script>
            const [showPassword, setShowPassword] = pp.state(false);
          </script>
        </x-card>`,
      "src/app/index.html": `<!-- import PasswordCard from "@/components/PasswordCard.html" -->
        <main><x-password-card></x-password-card></main>`,
    });
    await settle();

    const owner = $("x-password-card");
    const input = byId<HTMLInputElement>("composition-password");
    const toggle = byId<HTMLButtonElement>("composition-toggle");

    // The component ran its own script, so its bindings resolve in its scope
    // instead of throwing during the render cycle.
    expect(errors()).toEqual([]);
    expect(scopeOf(owner)?.showPassword).toBe(false);
    expect(input.getAttribute("type")).toBe("password");

    // The component owns the state, so its setter (also authored in that
    // script) drives its bindings across the nested components.
    toggle.click();
    await settle();

    expect(errors()).toEqual([]);
    expect(scopeOf(owner)?.showPassword).toBe(true);
    expect(input.getAttribute("type")).toBe("text");
  });

  it("counts only a component's own scripts: a component it uses and typed scripts are not its own", async () => {
    app.mount({
      "src/components/InnerOwnBlock.html": `<section>
          <p>{label}</p>
          <script>const label = "inner";</script>
        </section>`,
      "src/app/index.html": `<!-- import InnerOwnBlock from "@/components/InnerOwnBlock.html" -->
        <div id="outer-one-script">
          <script type="application/json">{"a": 1}</script>
          <x-inner-own-block></x-inner-own-block>
          <p>{count}</p>
          <script>const [count] = pp.state(1);</script>
        </div>`,
    });
    await settle();

    expect(errors()).toEqual([]);
    expect(scopeOf(byId("outer-one-script"))?.count).toBe(1);
  });

  it("rerenders page-owned text-only children inside a component root button", async () => {
    app.mount({
      "src/components/Button.html": `<button type="button" onclick="pp.props.onPress()"><slot /></button>`,
      "src/app/index.html": `<!-- import Button from "@/components/Button.html" -->
        <div id="page">
          <script>
            const [showInactive, setShowInactive] = pp.state(false);

            function toggleStatusFilter() {
              setShowInactive((prev) => !prev);
            }
          </script>

          <x-button on-press="{toggleStatusFilter}">
            {showInactive ? "Showing all drivers" : "Showing active only"}
          </x-button>
        </div>`,
    });
    await settle();

    const page = byId("page");
    const toggle = $<HTMLButtonElement>("x-button > button");

    expect(compactText(toggle.textContent)).toBe("Showing active only");

    toggle.click();
    await settle();

    expect(scopeOf(page)?.showInactive).toBe(true);
    expect(compactText(toggle.textContent)).toBe("Showing all drivers");

    toggle.click();
    await settle();

    expect(scopeOf(page)?.showInactive).toBe(false);
    expect(compactText(toggle.textContent)).toBe("Showing active only");
  });

  it("resolves page-owned text children against the page component inside layouts", async () => {
    app.mount({
      "src/components/Button.html": `<button type="button" onclick="pp.props.onPress()"><slot /></button>`,
      "src/app/layout.html": `<div id="layout">
          <script>
            const [isSidebarOpen, setIsSidebarOpen] = pp.state(false);
          </script>
          <slot />
        </div>`,
      "src/app/index.html": `<!-- import Button from "@/components/Button.html" -->
        <div id="page">
          <script>
            const [showInactive, setShowInactive] = pp.state(false);

            function toggleStatusFilter() {
              setShowInactive((prev) => !prev);
            }
          </script>

          <x-button on-press="{toggleStatusFilter}">
            {showInactive ? "Showing all drivers" : "Showing active only"}
          </x-button>

          <div id="mirror-state">
            {showInactive ? "mirror all" : "mirror active"}
          </div>
        </div>`,
    });
    await settle();

    const page = byId("page");
    const toggle = $<HTMLButtonElement>("x-button > button");
    const mirror = byId<HTMLDivElement>("mirror-state");

    // The page is a component of its own inside the layout's.
    expect(idOf(page)).not.toBe(idOf(byId("layout")));
    expect(compactText(toggle.textContent)).toBe("Showing active only");
    expect(compactText(mirror.textContent)).toBe("mirror active");

    toggle.click();
    await settle();

    expect(scopeOf(page)?.showInactive).toBe(true);
    expect(compactText(mirror.textContent)).toBe("mirror all");
    expect(compactText(toggle.textContent)).toBe("Showing all drivers");

    toggle.click();
    await settle();

    expect(scopeOf(page)?.showInactive).toBe(false);
    expect(compactText(mirror.textContent)).toBe("mirror active");
    expect(compactText(toggle.textContent)).toBe("Showing active only");
  });

  // function Page() { return <DialogContent isEditing={isEditing} saveLabel={saveButtonLabel} onToggle={toggleEditing} /> }
  // function DialogContent(props) { return <Button><span hidden={!props.isEditing}>…</span><span>{props.saveLabel}</span></Button> }
  it("gives a component's button content the page's state through props, not through an ancestor's scope", async () => {
    app.mount({
      "src/components/Button.html": `<button type="button"><slot /></button>`,
      "src/components/DialogContent.html": `<!-- import Button from "@/components/Button.html" -->
        <div class="dialog-content">
          <script>
            const portalRef = pp.ref(null);
          </script>

          <x-button>
            <span id="editing-flag" hidden="{!pp.props.isEditing}">Editing</span>
            <span id="save-label" onclick="pp.props.onToggle()">{pp.props.saveLabel}</span>
          </x-button>
        </div>`,
      "src/app/index.html": `<!-- import DialogContent from "@/components/DialogContent.html" -->
        <div id="driver-dialog">
          <script>
            const [isEditing, setIsEditing] = pp.state(false);
            const [isBusy, setIsBusy] = pp.state(false);

            function toggleEditing() {
              setIsEditing((prev) => !prev);
            }

            function toggleBusy() {
              setIsBusy((prev) => !prev);
            }

            const saveButtonLabel = isBusy ? "Saving..." : isEditing ? "Update driver" : "Create driver";
          </script>

          <button id="busy-toggle" onclick="toggleBusy()">Toggle busy</button>

          <x-dialog-content
            is-editing="{isEditing}"
            save-label="{saveButtonLabel}"
            on-toggle="{toggleEditing}"
          ></x-dialog-content>
        </div>`,
    });
    await settle();

    const page = byId("driver-dialog");
    const saveLabel = () => document.getElementById("save-label") as HTMLSpanElement | null;
    const editingFlag = () => document.getElementById("editing-flag") as HTMLSpanElement | null;

    expect(compactText(saveLabel()?.textContent)).toBe("Create driver");
    expect(editingFlag()?.hasAttribute("hidden")).toBe(true);

    saveLabel()?.click();
    await settle();

    expect(scopeOf(page)?.isEditing).toBe(true);
    expect(compactText(saveLabel()?.textContent)).toBe("Update driver");
    expect(editingFlag()?.hasAttribute("hidden")).toBe(false);

    byId<HTMLButtonElement>("busy-toggle").click();
    await settle();

    expect(scopeOf(page)?.isBusy).toBe(true);
    expect(compactText(saveLabel()?.textContent)).toBe("Saving...");
    expect(app.console).toEqual([]);
  });

  it("does not let children a component writes read a name only an ancestor declares", async () => {
    app.mount({
      "src/components/Button.html": `<button type="button"><slot /></button>`,
      "src/components/DialogContent.html": `<!-- import Button from "@/components/Button.html" -->
        <div class="dialog-content">
          <script>
            const own = "dialog";
          </script>

          <x-button><span id="probe">{typeof secret}:{own}</span></x-button>
        </div>`,
      "src/app/index.html": `<!-- import DialogContent from "@/components/DialogContent.html" -->
        <div id="page">
          <script>
            const [secret, setSecret] = pp.state("page");
          </script>

          <span id="page-probe">{typeof secret}</span>
          <button id="change" onclick="setSecret('changed')">c</button>
          <x-dialog-content></x-dialog-content>
        </div>`,
    });
    await settle();

    expect(byId("page-probe").textContent).toBe("string");
    expect(byId("probe").textContent).toBe("undefined:dialog");

    byId<HTMLButtonElement>("change").click();
    await settle();

    expect(scopeOf(byId("page"))?.secret).toBe("changed");
    expect(byId("probe").textContent).toBe("undefined:dialog");
    expect(app.console).toEqual([]);
  });
});

describe("two scripts in one file", () => {
  const sourceApp = createAppHarness({ compiled: false });
  const sourceErrors = () => sourceApp.console.filter((line) => line.startsWith("error: "));

  afterEach(() => sourceApp.teardown());

  it("reports a second own script in one component instead of dropping it silently", async () => {
    // Two scripts in one file: walking in document order, the one deeper in
    // the markup comes first, so it would run as the component's script and
    // the one at the root never would — its state gone, every handler reading
    // it undefined. The runtime names that shape.
    //
    // Source mode only: compiled, the report names the scripts by their
    // registry key instead, and the script that never ran stays in the page as
    // the server wrote it (<script pp-script pp-data>), which the harness's
    // teardown check refuses.
    sourceApp.mount({
      "src/app/index.html": `<div id="app-shell">
        <button id="shell-menu" onclick="setOpen(true)">menu</button>
        <main>
          <div><p>{rows.length}</p></div>
          <script>const [rows] = pp.state([]);</script>
        </main>
        <script>const [open, setOpen] = pp.state(false);</script>
      </div>`,
    });
    await settle();

    const reports = sourceErrors().filter((message) => message.includes("more than one <script>"));
    expect(reports).toHaveLength(1);
    expect(reports[0]).toContain("Component <pulse-route-0> (src/app/index.html)");
    expect(reports[0]).toContain("inside <main>");
    // The second is at the root of the file, which is the root of the component.
    expect(reports[0]).toContain("and an inline script inside <div>");
  });
});

describe("components written in loop rows and tables", () => {
  it("mounts one tag written in a loop as an independent instance per row", async () => {
    app.mount({
      "src/components/ActionButton.html": `<button type="button" title="{pp.props.title}" onclick="pp.props.onPress()"><slot /></button>`,
      "src/components/ActionIcon.html": `<svg data-driver="{pp.props.driver}">
          <path></path>
        </svg>`,
      "src/app/index.html": `<!-- import ActionButton from "@/components/ActionButton.html" -->
        <!-- import ActionIcon from "@/components/ActionIcon.html" -->
        <div>
          <script>
            const [drivers, setDrivers] = pp.state([
              { id: "ana", name: "Ana" },
              { id: "carlos", name: "Carlos" },
            ]);
            const [selectedDriverId, setSelectedDriverId] = pp.state("");

            function selectDriver(driverId) {
              setSelectedDriverId(driverId);
            }
          </script>

          <div id="selected-driver">{selectedDriverId || "none"}</div>
          <table>
            <tbody id="driver-rows">
              <template pp-for="driver in drivers">
                <tr key="{driver.id}">
                  <td>{driver.name}</td>
                  <td>
                    <x-action-button title="{driver.name}" on-press="{() => selectDriver(driver.id)}">
                      <x-action-icon driver="{driver.id}"></x-action-icon>
                    </x-action-button>
                  </td>
                </tr>
              </template>
            </tbody>
          </table>
        </div>`,
    });
    await settle();

    const buttons = $$<HTMLButtonElement>("#driver-rows button");
    const icons = Array.from(document.querySelectorAll("#driver-rows button svg")) as SVGElement[];
    const selectedDriver = byId<HTMLDivElement>("selected-driver");

    expect(buttons).toHaveLength(2);
    expect(new Set(buttons.map((button) => idOf(button))).size).toBe(2);
    expect(buttons.every((button) => button.querySelector("template") === null)).toBe(true);
    expect(icons.map((icon) => icon.getAttribute("data-driver"))).toEqual([
      "ana",
      "carlos",
    ]);
    expect(new Set(icons.map((icon) => idOf(icon))).size).toBe(2);
    // An icon is a component of its own, not part of the button's.
    expect(icons.every((icon, index) => idOf(icon) !== idOf(buttons[index]))).toBe(true);

    buttons[1].click();
    await settle();

    expect(compactText(selectedDriver.textContent)).toBe("carlos");

    buttons[0].click();
    await settle();

    expect(compactText(selectedDriver.textContent)).toBe("ana");
    expect(buttons.every((button) => button.querySelector("template") === null)).toBe(true);
  });

  it("keeps raw arrow-function loop handlers working on nested component buttons", async () => {
    app.mount({
      "src/components/RemoveButton.html": `<button type="button" onclick="pp.props.onRemove()"><slot /></button>`,
      "src/app/index.html": `<!-- import RemoveButton from "@/components/RemoveButton.html" -->
        <div>
          <script>
            const [users, setUsers] = pp.state([
              { name: "Alice" },
              { name: "Bob" },
              { name: "Charlie" },
            ]);
          </script>

          <ul id="users-list">
            <template pp-for="u in users">
              <li key="{u.name}">
                <span>{u.name}</span>
                <x-remove-button on-remove="{() => setUsers(users.filter(user => user !== u))}">
                  Remove
                </x-remove-button>
              </li>
            </template>
          </ul>
        </div>`,
    });
    await settle();

    const buttons = $$<HTMLButtonElement>("#users-list button");

    buttons[1].click();
    await settle();

    const names = $$("#users-list li span").map((node) => compactText(node.textContent));

    expect(names).toEqual(["Alice", "Charlie"]);
  });

  const tableParts = {
    "src/components/TableShell.html": `<div><table class="shell-table"><slot /></table></div>`,
    "src/components/TableHeader.html": `<thead><slot /></thead>`,
    "src/components/TableBody.html": `<tbody><slot /></tbody>`,
    "src/components/TableRow.html": `<tr><slot /></tr>`,
    "src/components/TableHead.html": `<th><slot /></th>`,
    "src/components/TableCell.html": `<td><slot /></td>`,
  };
  const tableImports = `<!-- import { TableShell, TableHeader, TableBody, TableRow, TableHead, TableCell } from "@/components" -->`;

  it("preserves nested table component children when passed children resolve inside table sections", async () => {
    app.mount({
      ...tableParts,
      "src/app/index.html": `${tableImports}
        <div>
          <script>
            const [altLabel, setAltLabel] = pp.state(false);
            const [drivers] = pp.state([
              { id: "ana", name: "Ana", status: "Active" },
            ]);

            function toggleLabels() {
              setAltLabel((prev) => !prev);
            }
          </script>

          <button id="toggle-labels" onclick="toggleLabels()">Toggle labels</button>

          <x-table-shell>
            <x-table-header>
              <x-table-row>
                <x-table-head>Driver</x-table-head>
                <x-table-head>{altLabel ? "State" : "Status"}</x-table-head>
              </x-table-row>
            </x-table-header>

            <x-table-body>
              <template pp-for="driver in drivers">
                <x-table-row key="{driver.id}">
                  <x-table-cell>{driver.name}</x-table-cell>
                  <x-table-cell>{driver.status}</x-table-cell>
                </x-table-row>
              </template>
            </x-table-body>
          </x-table-shell>
        </div>`,
    });
    await settle();

    const toggle = byId<HTMLButtonElement>("toggle-labels");
    const table = $<HTMLTableElement>("table.shell-table");

    const getHeaderLabels = () =>
      Array.from(table.querySelectorAll("thead th")).map((cell) =>
        compactText(cell.textContent),
      );

    const getBodyRows = () =>
      Array.from(table.querySelectorAll("tbody tr")).map((row) =>
        Array.from(row.querySelectorAll("td")).map((cell) =>
          compactText(cell.textContent),
        ),
      );

    expect(Array.from(table.children).map((child) => child.tagName)).toEqual([
      "THEAD",
      "TBODY",
    ]);
    expect(getHeaderLabels()).toEqual(["Driver", "Status"]);
    expect(getBodyRows()).toEqual([["Ana", "Active"]]);
    expect(table.tHead?.rows).toHaveLength(1);
    expect(table.tBodies).toHaveLength(1);
    expect(table.tBodies[0]?.rows).toHaveLength(1);

    toggle.click();
    await settle();

    expect(Array.from(table.children).map((child) => child.tagName)).toEqual([
      "THEAD",
      "TBODY",
    ]);
    expect(getHeaderLabels()).toEqual(["Driver", "State"]);
    expect(getBodyRows()).toEqual([["Ana", "Active"]]);
    expect(table.tHead?.rows).toHaveLength(1);
    expect(table.tBodies).toHaveLength(1);
    expect(table.tBodies[0]?.rows).toHaveLength(1);
    expect(app.console).toEqual([]);
  });

  it("keeps repeated nested table components unique across more than two looped rows", async () => {
    app.mount({
      ...tableParts,
      "src/app/index.html": `${tableImports}
        <div>
          <script>
            const [drivers] = pp.state([
              { id: "ana", name: "Ana", status: "Active" },
              { id: "ben", name: "Ben", status: "Away" },
              { id: "cai", name: "Cai", status: "Busy" },
              { id: "dia", name: "Dia", status: "Offline" },
            ]);
          </script>

          <x-table-shell>
            <x-table-body>
              <template pp-for="driver in drivers">
                <x-table-row>
                  <x-table-cell>{driver.name}</x-table-cell>
                  <x-table-cell>{driver.status}</x-table-cell>
                </x-table-row>
              </template>
            </x-table-body>
          </x-table-shell>
        </div>`,
    });
    await settle();

    const table = $<HTMLTableElement>("table.shell-table");

    const rows = Array.from(table.querySelectorAll("tbody tr")).map((row) =>
      Array.from(row.querySelectorAll("td")).map((cell) =>
        compactText(cell.textContent),
      ),
    );

    expect(rows).toEqual([
      ["Ana", "Active"],
      ["Ben", "Away"],
      ["Cai", "Busy"],
      ["Dia", "Offline"],
    ]);

    expect(table.querySelectorAll("template")).toHaveLength(0);

    const nestedBoundaryIds = Array.from(table.querySelectorAll("*"))
      .filter((element) => isBoundaryElement(element))
      .map((element) => boundaryIdOf(element));

    // One body, four rows, eight cells.
    expect(nestedBoundaryIds).toHaveLength(13);
    expect(new Set(nestedBoundaryIds).size).toBe(nestedBoundaryIds.length);
  });

  it("keeps the page's event handlers interactive inside table section components", async () => {
    app.mount({
      ...tableParts,
      "src/app/index.html": `${tableImports}
        <div>
          <script>
            const [selectedDriverId, setSelectedDriverId] = pp.state("none");
            const [drivers] = pp.state([{ id: "ana", name: "Ana" }]);

            function selectDriver(driverId) {
              setSelectedDriverId(driverId);
            }
          </script>

          <div id="selected-driver">{selectedDriverId}</div>

          <x-table-shell>
            <x-table-body>
              <template pp-for="driver in drivers">
                <x-table-row key="{driver.id}">
                  <td>{driver.name}</td>
                  <td>
                    <button
                      class="select-driver"
                      type="button"
                      onclick="selectDriver(driver.id)"
                    >
                      Select
                    </button>
                  </td>
                </x-table-row>
              </template>
            </x-table-body>
          </x-table-shell>
        </div>`,
    });
    await settle();

    const table = $<HTMLTableElement>("table.shell-table");
    const button = $<HTMLButtonElement>("table.shell-table tbody .select-driver");
    const selectedDriver = byId<HTMLDivElement>("selected-driver");

    expect(Array.from(table.children).map((child) => child.tagName)).toEqual([
      "TBODY",
    ]);
    expect(table.tBodies).toHaveLength(1);
    expect(table.tBodies[0]?.rows).toHaveLength(1);

    button.click();
    await settle();

    expect(compactText(selectedDriver.textContent)).toBe("ana");
  });
});

describe("events across components", () => {
  it("allows events to bubble from a nested component's handler to the handler on its parent's root", async () => {
    const parentSpy = vi.fn();
    const childSpy = vi.fn();

    (globalThis as any).__parentBoundarySpy = parentSpy;
    (globalThis as any).__childBoundarySpy = childSpy;

    try {
      app.mount({
        "src/components/Child.html": `<div>
            <script>
              function handleChild() {
                globalThis.__childBoundarySpy();
              }
            </script>
            <button id="child-button" onclick="handleChild()">Click</button>
          </div>`,
        "src/components/Parent.html": `<!-- import Child from "@/components/Child.html" -->
          <div onclick="handleParent()">
            <script>
              function handleParent() {
                globalThis.__parentBoundarySpy();
              }
            </script>
            <x-child></x-child>
          </div>`,
        "src/app/index.html": `<!-- import Parent from "@/components/Parent.html" -->
          <main><x-parent></x-parent></main>`,
      });
      await settle();

      const button = byId<HTMLButtonElement>("child-button");

      button.click();
      await settle();

      expect(childSpy).toHaveBeenCalledTimes(1);
      expect(parentSpy).toHaveBeenCalledTimes(1);
      expect(childSpy.mock.invocationCallOrder[0]).toBeLessThan(
        parentSpy.mock.invocationCallOrder[0],
      );
    } finally {
      delete (globalThis as any).__parentBoundarySpy;
      delete (globalThis as any).__childBoundarySpy;
    }
  });
});

describe("form controls across rerenders", () => {
  it("preserves focused input and selection across rerenders", async () => {
    app.mount({
      "src/app/index.html": `<div>
        <script>
          const [value, setValue] = pp.state("ab");
          function appendChar() {
            setValue((prev) => prev + "c");
          }
        </script>
        <input id="focus-input" value="{value}">
        <button id="append" onclick="appendChar()">Append</button>
      </div>`,
    });

    const input = byId<HTMLInputElement>("focus-input");
    const button = byId<HTMLButtonElement>("append");

    input.focus();
    input.setSelectionRange(1, 1);

    button.click();
    await flushMicrotasks();

    expect(document.activeElement).toBe(input);
    expect(input.value).toBe("abc");
    expect(input.selectionStart).toBe(1);
    expect(input.selectionEnd).toBe(1);
  });

  it("syncs controlled textarea values after the user edits them", async () => {
    app.mount({
      "src/app/index.html": `<div>
        <script>
          const [note, setNote] = pp.state("desc 34");

          function clearNote() {
            setNote("");
          }
        </script>
        <textarea id="note" oninput="setNote(event.target.value)">{note}</textarea>
        <button id="clear-note" onclick="clearNote()">Clear</button>
      </div>`,
    });

    const textarea = byId<HTMLTextAreaElement>("note");
    const clearButton = byId<HTMLButtonElement>("clear-note");

    expect(textarea.value).toBe("desc 34");

    textarea.value = "typed value";
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
    await flushMicrotasks();

    expect(textarea.value).toBe("typed value");

    clearButton.click();
    await flushMicrotasks();

    expect(textarea.value).toBe("");
    expect(textarea.defaultValue).toBe("");
  });

  it("writes a bound textarea's value, and leaves its default (what a reset returns to) alone", async () => {
    app.mount({
      "src/app/index.html": `<div>
        <script>
          const [draft, setDraft] = pp.state("desc 34");

          function clearDraft() {
            setDraft("");
          }
        </script>
        <textarea id="draft" value="{draft}" oninput="setDraft(event.target.value)"></textarea>
        <button id="clear-draft" onclick="clearDraft()">Clear</button>
      </div>`,
    });

    const textarea = byId<HTMLTextAreaElement>("draft");
    const clearButton = byId<HTMLButtonElement>("clear-draft");

    expect(textarea.value).toBe("desc 34");
    expect(textarea.defaultValue).toBe("");

    textarea.value = "typed value";
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
    await flushMicrotasks();

    expect(textarea.value).toBe("typed value");
    expect(textarea.defaultValue).toBe("");

    clearButton.click();
    await flushMicrotasks();

    expect(textarea.value).toBe("");
    expect(textarea.defaultValue).toBe("");
  });

  it("keeps what a user typed into an uncontrolled textarea across rerenders", async () => {
    app.mount({
      "src/app/index.html": `<div>
        <script>
          const [tick, setTick] = pp.state(0);

          function bump() {
            setTick((prev) => prev + 1);
          }
        </script>
        <textarea id="notes"></textarea>
        <input id="typed" oninput="bump()" />
        <span id="tick">{tick}</span>
      </div>`,
    });

    const textarea = byId<HTMLTextAreaElement>("notes");
    const input = byId<HTMLInputElement>("typed");

    // The textarea is bound to nothing. Its value is the user's, and a render
    // driven by unrelated state has no business replacing it with the empty
    // content the template carries.
    textarea.value = "a draft nobody bound";
    input.value = "x";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await flushMicrotasks();

    expect(document.getElementById("tick")?.textContent).toBe("1");
    expect(textarea.value).toBe("a draft nobody bound");
    // The same rule an uncontrolled input already got for free.
    expect(input.value).toBe("x");

    input.value = "xy";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await flushMicrotasks();

    expect(document.getElementById("tick")?.textContent).toBe("2");
    expect(textarea.value).toBe("a draft nobody bound");
  });

  it("keeps a textarea's authored default across rerenders that do not touch it", async () => {
    app.mount({
      "src/app/index.html": `<div>
        <script>
          const [tick, setTick] = pp.state(0);

          function bump() {
            setTick((prev) => prev + 1);
          }
        </script>
        <textarea id="seeded">seeded copy</textarea>
        <button id="bump" onclick="bump()">Bump</button>
        <span id="default-tick">{tick}</span>
      </div>`,
    });

    const textarea = byId<HTMLTextAreaElement>("seeded");

    expect(textarea.value).toBe("seeded copy");

    // Static children are a default, not a controlled value: editing over one
    // and rerendering must not restore it.
    textarea.value = "edited over the default";
    byId<HTMLButtonElement>("bump").click();
    await flushMicrotasks();

    expect(document.getElementById("default-tick")?.textContent).toBe("1");
    expect(textarea.value).toBe("edited over the default");
  });

});

describe("a focused control in a large page", () => {
  const rows = Array.from({ length: 250 }, (_, index) => index);

  it("does not overwrite an active controlled textarea during large rerenders", async () => {
    mountPageWithFakeTimers(`<div>
        <script>
          const rows = ${JSON.stringify(rows)};
          const [note, setNote] = pp.state("hello");
          const [tick, setTick] = pp.state(0);

          function updateNote(event) {
            setNote(event.target.value);
            setTick((prev) => prev + 1);
          }
        </script>
        <section>
          <textarea id="stable-note" oninput="updateNote(event)">{note}</textarea>
          <div id="large-boundary">
            <template pp-for="row in rows">
              <p key="{row}" data-row="{row}">{tick}:{row}:{note}</p>
            </template>
          </div>
        </section>
      </div>`);

    const textarea = byId<HTMLTextAreaElement>("stable-note");
    const valueDescriptor = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      "value",
    );
    const runtimeValueWrites: string[] = [];

    if (!valueDescriptor?.get || !valueDescriptor.set) {
      throw new Error("Expected textarea value descriptor");
    }

    const originalValueDescriptor = valueDescriptor;

    Object.defineProperty(HTMLTextAreaElement.prototype, "value", {
      configurable: true,
      enumerable: originalValueDescriptor.enumerable,
      get: originalValueDescriptor.get,
      set(this: HTMLTextAreaElement, value: string) {
        if (this === textarea) {
          runtimeValueWrites.push(String(value));
        }
        originalValueDescriptor.set!.call(this, value);
      },
    });

    try {
      textarea.focus();
      textarea.setSelectionRange(3, 3);

      textarea.value = "helXlo";
      textarea.setSelectionRange(4, 4);
      runtimeValueWrites.length = 0;

      textarea.dispatchEvent(new Event("input", { bubbles: true }));

      expect(textarea.value).toBe("helXlo");
      expect(textarea.selectionStart).toBe(4);
      expect(textarea.selectionEnd).toBe(4);

      await flushMicrotasks();

      expect(runtimeValueWrites).toEqual([]);
      expect(
        document.querySelector("[data-row='249']")?.textContent,
      ).toBe("0:249:hello");

      await flushDeferredNativeInputRender();

      expect(textarea.value).toBe("helXlo");
      expect(textarea.defaultValue).toBe("helXlo");
      expect(textarea.selectionStart).toBe(4);
      expect(textarea.selectionEnd).toBe(4);
      expect(runtimeValueWrites).toEqual([]);
      expect(
        document.querySelector("[data-row='249']")?.textContent,
      ).toBe("1:249:helXlo");
    } finally {
      Object.defineProperty(
        HTMLTextAreaElement.prototype,
        "value",
        originalValueDescriptor,
      );
    }
  });

  it("lets active controlled text inputs paint before rerendering a large formState page", async () => {
    mountPageWithFakeTimers(`<div>
        <script>
          const rows = ${JSON.stringify(rows)};
          const [formState, setFormState] = pp.state({
            id: "category-1",
            name: "Ada",
            isActive: true,
          });
          const [tick, setTick] = pp.state(0);

          function handleFieldInput(fieldName, event) {
            setFormState((currentValue) => ({
              ...currentValue,
              [fieldName]: event.target.value || "",
            }));
            setTick((prev) => prev + 1);
          }
        </script>
        <section>
          <input
            id="stable-name"
            name="name"
            value="{formState.name}"
            oninput="handleFieldInput('name', event)"
          >
          <div id="large-formstate-boundary">
            <template pp-for="row in rows">
              <p key="{row}" data-form-row="{row}">
                {tick}:{row}:{formState.name}:{formState.isActive ? "active" : "inactive"}
              </p>
            </template>
          </div>
        </section>
      </div>`);

    const input = byId<HTMLInputElement>("stable-name");
    const valueSetterSpy = vi.spyOn(input, "value", "set");

    try {
      input.focus();
      input.setSelectionRange(3, 3);

      input.value = "Ada Lovelace";
      input.setSelectionRange(12, 12);
      valueSetterSpy.mockClear();

      input.dispatchEvent(new Event("input", { bubbles: true }));

      expect(input.value).toBe("Ada Lovelace");
      expect(input.selectionStart).toBe(12);
      expect(input.selectionEnd).toBe(12);

      await flushMicrotasks();

      expect(input.value).toBe("Ada Lovelace");
      expect(valueSetterSpy).not.toHaveBeenCalled();
      expect(
        document.querySelector("[data-form-row='249']")?.textContent?.trim(),
      ).toBe("0:249:Ada:active");

      await flushDeferredNativeInputRender();

      expect(input.value).toBe("Ada Lovelace");
      expect(input.selectionStart).toBe(12);
      expect(input.selectionEnd).toBe(12);
      expect(valueSetterSpy).not.toHaveBeenCalled();
      expect(
        document.querySelector("[data-form-row='249']")?.textContent?.trim(),
      ).toBe("1:249:Ada Lovelace:active");
    } finally {
      valueSetterSpy.mockRestore();
    }
  });

  it("coalesces rapid active input edits before rerendering a large formState page", async () => {
    mountPageWithFakeTimers(`<div id="rapid-page">
        <script>
          const rows = ${JSON.stringify(rows)};
          const [formState, setFormState] = pp.state({
            ck: "",
            beneficiary: "Ada",
          });
          const [tick, setTick] = pp.state(0);

          function handleFieldInput(fieldName, event) {
            setFormState((currentValue) => ({
              ...currentValue,
              [fieldName]: event.target.value || "",
            }));
            setTick((prev) => prev + 1);
          }
        </script>
        <section>
          <input
            id="rapid-ck"
            data-slot="input"
            name="ck"
            value="{formState.ck}"
            oninput="handleFieldInput('ck', event)"
          >
          <div>
            <template pp-for="row in rows">
              <span key="{row}" data-rapid-row="{row}">{tick}:{row}:{formState.ck}:{formState.beneficiary}</span>
            </template>
          </div>
        </section>
      </div>`);

    const pageId = idOf(byId("rapid-page"));
    const input = byId<HTMLInputElement>("rapid-ck");
    const valueSetterSpy = vi.spyOn(input, "value", "set");
    const rowText = () =>
      document.querySelector("[data-rapid-row='249']")?.textContent?.trim();
    const renderCount = () =>
      Component.getPerfStats()[pageId]?.renderCount ?? 0;

    const typeWithoutFrame = (value: string) => {
      input.value = value;
      input.setSelectionRange(value.length, value.length);
      valueSetterSpy.mockClear();
      input.dispatchEvent(new Event("input", { bubbles: true }));
    };

    Component.setPerfEnabled(true);
    Component.resetPerfStats();

    try {
      input.focus();
      const baselineRenders = renderCount();

      // Several keystrokes land within the same frame: the focused input paints
      // each character natively, but the runtime coalesces all of them into a
      // single render instead of one render per keystroke.
      typeWithoutFrame("C");
      typeWithoutFrame("CK");
      typeWithoutFrame("CK-");
      await flushMicrotasks();

      // Render is deferred to the next frame, so the derived rows still
      // show the previous committed value and the focused value is untouched.
      expect(input.value).toBe("CK-");
      expect(rowText()).toBe("0:249::Ada");
      expect(valueSetterSpy).not.toHaveBeenCalled();
      expect(renderCount()).toBe(baselineRenders);

      // One frame commits the latest value live (no 90ms idle freeze) and the
      // three coalesced edits produce exactly one render.
      await flushDeferredNativeInputRender();

      expect(input.value).toBe("CK-");
      expect(input.selectionStart).toBe(3);
      expect(input.selectionEnd).toBe(3);
      expect(rowText()).toBe("3:249:CK-:Ada");
      expect(renderCount()).toBe(baselineRenders + 1);
      expect(valueSetterSpy).not.toHaveBeenCalled();

      // Continued typing keeps updating the derived rows live, frame by
      // frame, instead of staying frozen until typing pauses.
      const rendersBeforeContinued = renderCount();
      typeWithoutFrame("CK-1");
      await flushDeferredNativeInputRender();

      expect(input.value).toBe("CK-1");
      expect(rowText()).toBe("4:249:CK-1:Ada");
      expect(renderCount()).toBe(rendersBeforeContinued + 1);
      expect(valueSetterSpy).not.toHaveBeenCalled();
    } finally {
      valueSetterSpy.mockRestore();
    }
  });

  it("flushes deferred input edits before a discrete event reads state", async () => {
    mountPageWithFakeTimers(`<div>
        <script>
          const rows = ${JSON.stringify(rows)};
          const [draft, setDraft] = pp.state({ title: "" });
          const submitted = pp.ref([]);
          window.__ppSubmitted = submitted;

          function setField(name, value) {
            setDraft((current) => ({ ...current, [name]: value }));
          }

          function save(event) {
            event.preventDefault();
            submitted.current.push(draft.title);
          }
        </script>
        <form id="discrete-form" onsubmit="save(event)">
          <input
            id="discrete-title"
            name="title"
            value="{draft.title}"
            oninput="setField('title', event.target.value)"
          >
          <div>
            <template pp-for="row in rows">
              <span key="{row}">{row}:{draft.title}</span>
            </template>
          </div>
        </form>
      </div>`);

    const input = byId<HTMLInputElement>("discrete-title");
    const form = byId<HTMLFormElement>("discrete-form");

    try {
      input.focus();
      // The edit and the submit land in the same frame (autofill, a test
      // driver's fill + Enter): the input render is still deferred.
      input.value = "Launch";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));

      const submitted = (window as any).__ppSubmitted.current as string[];
      expect(submitted).toEqual(["Launch"]);
    } finally {
      delete (window as any).__ppSubmitted;
    }
  });

  it("keeps a control's own new value when its event follows a deferred edit", async () => {
    mountPageWithFakeTimers(`<div>
        <script>
          const rows = ${JSON.stringify(rows)};
          const [draft, setDraft] = pp.state({ title: "", published: false, status: "" });

          function setField(name, value) {
            setDraft((current) => ({ ...current, [name]: value }));
          }
        </script>
        <form>
          <input id="cai-title" value="{draft.title}" oninput="setField('title', event.target.value)">
          <input id="cai-published" type="checkbox" checked="{draft.published}"
                 onchange="setField('published', event.target.checked)">
          <select id="cai-status" value="{draft.status}" onchange="setField('status', event.target.value)">
            <option value="">Choose</option>
            <option value="LIVE">LIVE</option>
          </select>
          <output id="cai-state">{draft.title}|{String(draft.published)}|{draft.status}</output>
          <div>
            <template pp-for="row in rows">
              <span key="{row}">{row}</span>
            </template>
          </div>
        </form>
      </div>`);

    const title = byId<HTMLInputElement>("cai-title");
    const published = byId<HTMLInputElement>("cai-published");
    const status = byId<HTMLSelectElement>("cai-status");

    title.focus();
    title.value = "Launch";
    title.dispatchEvent(new Event("input", { bubbles: true }));
    // Same frame: the title render is still deferred when these controls change.
    published.click();
    status.value = "LIVE";
    status.dispatchEvent(new Event("change", { bubbles: true }));
    await flushDeferredNativeInputRender();

    expect(published.checked).toBe(true);
    expect(status.value).toBe("LIVE");
    expect(document.getElementById("cai-state")?.textContent).toBe("Launch|true|LIVE");
  });

  // function MaddexInput(props) { return <input {...} value={props.value} onInput={props.onInput} /> }
  // The input is a component of one element; the edit it hands up through its
  // callback prop renders the large page, and that render is deferred as it is
  // for an <input> the page writes itself.
  it("defers active Maddex-style input boundary rerenders in a large formState boundary", async () => {
    vi.useFakeTimers();
    app.mount({
      "src/components/MaddexInput.html": `<input
          id="{pp.props.id}"
          data-slot="input"
          name="{pp.props.name}"
          type="{pp.props.type ?? 'text'}"
          step="{pp.props.step}"
          value="{pp.props.value}"
          oninput="pp.props.onInput(event)"
        >`,
      "src/app/index.html": `<!-- import MaddexInput from "@/components/MaddexInput.html" -->
        <div>
          <script>
            const rows = ${JSON.stringify(rows)};
            const [formState, setFormState] = pp.state({
              ck: "CK-001",
              cash1110: "10.00",
              beneficiary: "Ada",
            });
            const [tick, setTick] = pp.state(0);

            function handleFieldInput(fieldName, event) {
              setFormState((currentValue) => ({
                ...currentValue,
                [fieldName]: event.target.value || "",
              }));
              setTick((prev) => prev + 1);
            }
          </script>
          <form>
            <x-maddex-input
              id="maddex-ck"
              name="ck"
              value="{formState.ck}"
              on-input="{(event) => handleFieldInput('ck', event)}"
            ></x-maddex-input>
            <x-maddex-input
              id="maddex-cash"
              name="cash1110"
              type="number"
              step="0.01"
              value="{formState.cash1110}"
              on-input="{(event) => handleFieldInput('cash1110', event)}"
            ></x-maddex-input>
            <div id="maddex-large-formstate-boundary">
              <template pp-for="row in rows">
                <p key="{row}" data-maddex-form-row="{row}">
                  {tick}:{row}:{formState.ck}:{formState.cash1110}:{formState.beneficiary}
                </p>
              </template>
            </div>
          </form>
        </div>`,
    });

    const textInput = byId<HTMLInputElement>("maddex-ck");
    const numberInput = byId<HTMLInputElement>("maddex-cash");
    // Each input is the one element of its own component, not the page's.
    expect(textInput.tagName).toBe("INPUT");
    expect(numberInput.tagName).toBe("INPUT");
    expect(idOf(textInput)).not.toBe(idOf(byId("maddex-large-formstate-boundary")));
    expect(idOf(textInput)).not.toBe(idOf(numberInput));

    const textSetterSpy = vi.spyOn(textInput, "value", "set");
    const numberSetterSpy = vi.spyOn(numberInput, "value", "set");

    try {
      textInput.focus();
      textInput.setSelectionRange(6, 6);
      textInput.value = "CK-001-A";
      textInput.setSelectionRange(8, 8);
      textSetterSpy.mockClear();

      textInput.dispatchEvent(new Event("input", { bubbles: true }));

      expect(textInput.value).toBe("CK-001-A");
      expect(textInput.selectionStart).toBe(8);
      expect(textInput.selectionEnd).toBe(8);

      await flushMicrotasks();

      expect(textInput.value).toBe("CK-001-A");
      expect(textSetterSpy).not.toHaveBeenCalled();
      expect(
        document.querySelector("[data-maddex-form-row='249']")?.textContent?.trim(),
      ).toBe("0:249:CK-001:10.00:Ada");

      await flushDeferredNativeInputRender();

      expect(textInput.value).toBe("CK-001-A");
      expect(textInput.selectionStart).toBe(8);
      expect(textInput.selectionEnd).toBe(8);
      expect(textSetterSpy).not.toHaveBeenCalled();
      expect(
        document.querySelector("[data-maddex-form-row='249']")?.textContent?.trim(),
      ).toBe("1:249:CK-001-A:10.00:Ada");

      numberInput.focus();
      numberInput.value = "125.50";
      numberSetterSpy.mockClear();

      numberInput.dispatchEvent(new Event("input", { bubbles: true }));

      expect(numberInput.value).toBe("125.50");

      await flushMicrotasks();

      expect(numberInput.value).toBe("125.50");
      expect(numberSetterSpy).not.toHaveBeenCalled();
      expect(
        document.querySelector("[data-maddex-form-row='249']")?.textContent?.trim(),
      ).toBe("1:249:CK-001-A:10.00:Ada");

      await flushDeferredNativeInputRender();

      expect(numberInput.value).toBe("125.50");
      expect(numberSetterSpy).not.toHaveBeenCalled();
      expect(
        document.querySelector("[data-maddex-form-row='249']")?.textContent?.trim(),
      ).toBe("2:249:CK-001-A:125.50:Ada");
    } finally {
      textSetterSpy.mockRestore();
      numberSetterSpy.mockRestore();
    }
  });
});
