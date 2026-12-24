import { afterEach, describe, expect, it } from "vitest";

import { boundaryIdOf, closestBoundary } from "../ComponentBoundary.js";

import { $, click, createAppHarness, settle } from "./fixtures/app-harness.js";
import { scopeNamed } from "./fixtures/components.js";

const compactText = (value: string | null | undefined) =>
  value?.replace(/\s+/g, " ").trim();

/** The id of the component `el` is, or is rendered by. */
const componentIdOf = (el: Element) => boundaryIdOf(closestBoundary(el)!)!;
/** The scope of the component `el` is, or is rendered by. */
const scopeOf = (el: Element) => scopeNamed(componentIdOf(el))!;

const app = createAppHarness();

afterEach(() => app.teardown());

describe("Component keyed and unkeyed list morphing", () => {
  it("preserves focus on the same keyed input when items are inserted ahead of it", async () => {
    app.mount({
      "src/app/index.html": `
      <div class="keyed-focus-list">
        <script>
          const [items, setItems] = pp.state([
            { id: "alpha", label: "Alpha" },
            { id: "beta", label: "Beta" },
          ]);

          function prependItem() {
            setItems((prev) => [
              { id: "new", label: "New" },
              ...prev,
            ]);
          }
        </script>

        <button id="prepend-item" onclick="prependItem()">Prepend</button>
        <div id="keyed-focus-output">
          <template pp-for="item in items">
            <label key="{item.id}" data-id="{item.id}">
              <span>{item.label}</span>
              <input value="{item.label}">
            </label>
          </template>
        </div>
      </div>`,
    });
    await settle();

    const initialRows = Array.from(
      document.querySelectorAll("#keyed-focus-output [data-id]"),
    ) as HTMLElement[];
    const betaRow = initialRows[1];
    const betaInput = betaRow.querySelector("input") as HTMLInputElement;

    betaInput.focus();
    betaInput.setSelectionRange(2, 2);

    await click("#prepend-item");

    const rowsAfterInsert = Array.from(
      document.querySelectorAll("#keyed-focus-output [data-id]"),
    ) as HTMLElement[];
    const betaRowAfterInsert = rowsAfterInsert.find(
      (row) => row.getAttribute("data-id") === "beta",
    ) as HTMLElement;
    const betaInputAfterInsert = betaRowAfterInsert.querySelector("input") as HTMLInputElement;

    expect(rowsAfterInsert.map((row) => row.getAttribute("data-id"))).toEqual([
      "new",
      "alpha",
      "beta",
    ]);
    expect(betaRowAfterInsert).toBe(betaRow);
    expect(document.activeElement).toBe(betaInputAfterInsert);
    expect(betaInputAfterInsert).toBe(betaInput);
    expect(betaInputAfterInsert.selectionStart).toBe(2);
    expect(betaInputAfterInsert.selectionEnd).toBe(2);
  });

  it("preserves unaffected keyed node identity when sibling items are removed", async () => {
    app.mount({
      "src/app/index.html": `
      <div class="keyed-removal-list">
        <script>
          const [items, setItems] = pp.state([
            { id: "alpha", label: "Alpha" },
            { id: "beta", label: "Beta" },
            { id: "gamma", label: "Gamma" },
          ]);

          function removeBeta() {
            setItems((prev) => prev.filter((item) => item.id !== "beta"));
          }
        </script>

        <button id="remove-beta" onclick="removeBeta()">Remove Beta</button>
        <div id="keyed-removal-output">
          <template pp-for="item in items">
            <article key="{item.id}" data-id="{item.id}">
              <span class="label">{item.label}</span>
            </article>
          </template>
        </div>
      </div>`,
    });
    await settle();

    const output = $<HTMLDivElement>("#keyed-removal-output");
    const initialRows = Array.from(output.children) as HTMLElement[];
    const alphaRow = initialRows[0];
    const gammaRow = initialRows[2];

    expect(initialRows.map((row) => row.getAttribute("data-id"))).toEqual([
      "alpha",
      "beta",
      "gamma",
    ]);

    await click("#remove-beta");

    const rowsAfterRemoval = Array.from(output.children) as HTMLElement[];

    expect(rowsAfterRemoval.map((row) => row.getAttribute("data-id"))).toEqual([
      "alpha",
      "gamma",
    ]);
    expect(rowsAfterRemoval[0]).toBe(alphaRow);
    expect(rowsAfterRemoval[1]).toBe(gammaRow);
    expect(rowsAfterRemoval[0].querySelector(".label")?.textContent).toBe(
      "Alpha",
    );
    expect(rowsAfterRemoval[1].querySelector(".label")?.textContent).toBe(
      "Gamma",
    );
  });

  it("morphs unkeyed children positionally instead of preserving item identity", async () => {
    app.mount({
      "src/app/index.html": `
      <div class="unkeyed-list">
        <script>
          const [items, setItems] = pp.state([
            { id: "alpha", label: "Alpha" },
            { id: "beta", label: "Beta" },
          ]);

          function swapItems() {
            setItems(([first, second]) => [second, first]);
          }
        </script>

        <button id="swap-unkeyed-items" onclick="swapItems()">Swap</button>
        <div id="unkeyed-list-output">
          <template pp-for="item in items">
            <section data-id="{item.id}">
              <span class="label">{item.label}</span>
            </section>
          </template>
        </div>
      </div>`,
    });
    await settle();

    const output = $<HTMLDivElement>("#unkeyed-list-output");
    const initialRows = Array.from(output.children) as HTMLElement[];

    expect(initialRows.map((row) => row.getAttribute("data-id"))).toEqual([
      "alpha",
      "beta",
    ]);

    await click("#swap-unkeyed-items");

    const rowsAfterSwap = Array.from(output.children) as HTMLElement[];

    expect(rowsAfterSwap.map((row) => row.getAttribute("data-id"))).toEqual([
      "beta",
      "alpha",
    ]);
    expect(rowsAfterSwap[0]).toBe(initialRows[0]);
    expect(rowsAfterSwap[1]).toBe(initialRows[1]);
    expect(rowsAfterSwap[0].querySelector(".label")?.textContent).toBe("Beta");
    expect(rowsAfterSwap[1].querySelector(".label")?.textContent).toBe("Alpha");
  });

  it("warns when direct keyed siblings contain duplicate key values", async () => {
    // The duplicate check lives in the keyed morph pass, which a byte-identical
    // re-render legitimately skips (an unchanged subtree is left in place, not
    // re-walked). Duplicates can only corrupt a morph that actually processes
    // the list, so the warning is pinned on a render whose rows changed.
    app.mount({
      "src/app/index.html": `
      <div class="duplicate-key-list">
        <script>
          const [version, setVersion] = pp.state(0);
          const items = [
            { id: "dup", label: "First v" + version },
            { id: "dup", label: "Second v" + version },
          ];
        </script>

        <div id="duplicate-key-output">
          <template pp-for="item in items">
            <section key="{item.id}" data-id="{item.id}">
              <span>{item.label}</span>
            </section>
          </template>
        </div>
      </div>`,
    });
    await settle();

    const root = $(".duplicate-key-list");
    scopeOf(root).setVersion(1);
    await settle();

    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining("Duplicate key values detected: dup"),
      { component: componentIdOf(root) },
    );
  });
});

describe("Component controlled form controls", () => {
  it("preserves focused checkboxes without attempting cursor restoration", async () => {
    app.mount({
      "src/app/index.html": `
      <div class="checkbox-focus">
        <script>
          const [checked, setChecked] = pp.state(false);
        </script>

        <input
          id="checkbox-focus-input"
          type="checkbox"
          checked="{checked}"
          onchange="setChecked(event.target.checked)"
        >
      </div>`,
    });
    await settle();

    const checkbox = $<HTMLInputElement>("#checkbox-focus-input");

    checkbox.focus();
    checkbox.checked = true;
    checkbox.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();

    expect(document.activeElement).toBe(checkbox);
    expect(checkbox.checked).toBe(true);
    expect(console.warn).not.toHaveBeenCalled();
  });

  it("syncs controlled checkbox state when toggled back to false", async () => {
    app.mount({
      "src/app/index.html": `
      <div class="checkbox-controlled">
        <script>
          const [checked, setChecked] = pp.state(true);

          function resetChecked() {
            setChecked(false);
          }
        </script>

        <input
          id="checkbox-controlled-input"
          type="checkbox"
          checked="{checked}"
          onchange="setChecked(event.target.checked)"
        >
        <button id="checkbox-controlled-reset" onclick="resetChecked()">Reset</button>
      </div>`,
    });
    await settle();

    const checkbox = $<HTMLInputElement>("#checkbox-controlled-input");

    expect(checkbox.checked).toBe(true);

    await click("#checkbox-controlled-reset");

    expect(checkbox.checked).toBe(false);
  });

  it("passes false checked props through nested components while editing a row", async () => {
    app.mount({
      "src/components/CategoryNameInput.html": `
        <input
          id="category-name-input"
          name="{pp.props.name}"
          value="{pp.props.value}"
          oninput="pp.props.onInput?.(event)"
        >`,
      // The toggle is a span: a button cannot hold a button.
      "src/components/CategoryActiveSwitch.html": `
        <button id="category-active-switch" type="button" role="switch">
          <script>
            const checked = pp.props.checked === true;
            const onCheckedChange = pp.props.onCheckedChange;

            function toggle() {
              if (typeof onCheckedChange === "function") {
                onCheckedChange(!checked);
              }
            }
          </script>

          <span id="category-active-switch-state">{checked ? "active" : "inactive"}</span>
          <span id="category-active-switch-toggle" role="button" onclick="toggle()">
            Toggle
          </span>
        </button>`,
      "src/components/CategoryActiveCheckbox.html": `
        <button id="category-active-checkbox" type="button" role="checkbox">
          <script>
            const checked = pp.props.checked === true;
          </script>

          <span id="category-active-checkbox-state">{checked ? "active" : "inactive"}</span>
        </button>`,
      "src/app/index.html": `<!-- import CategoryNameInput from "@/components/CategoryNameInput.html" -->
      <!-- import CategoryActiveSwitch from "@/components/CategoryActiveSwitch.html" -->
      <!-- import CategoryActiveCheckbox from "@/components/CategoryActiveCheckbox.html" -->
      <div class="row-edit-dialog-host">
        <script>
          const rows = [
            { id: "active", name: "Active row", isActive: true },
            { id: "inactive", name: "Inactive row", isActive: false },
          ];
          const [formState, setFormState] = pp.state({
            id: "",
            name: "",
            isActive: true,
          });

          function openEditDialog(row) {
            setFormState({
              id: row.id,
              name: row.name,
              isActive: row.isActive,
            });
          }

          function setFormStatus(isActive) {
            setFormState((currentValue) => ({
              ...currentValue,
              isActive: Boolean(isActive),
            }));
          }
        </script>

        <button id="edit-inactive-row" onclick="openEditDialog(rows[1])">
          Edit inactive row
        </button>

        <x-category-name-input
          name="name"
          value="{formState.name}"
          on-input="{(event) => setFormState((currentValue) => ({ ...currentValue, name: event.target.value }))}"
        ></x-category-name-input>

        <x-category-active-switch
          checked="{formState.isActive}"
          on-checked-change="{setFormStatus}"
        ></x-category-active-switch>

        <x-category-active-checkbox
          checked="{formState.isActive}"
        ></x-category-active-checkbox>

        <span id="category-form-preview">
          {formState.name}:{formState.isActive ? "active" : "inactive"}
        </span>
      </div>`,
    });
    await settle();

    const input = () => $<HTMLInputElement>("#category-name-input");
    const switchState = () => $<HTMLSpanElement>("#category-active-switch-state");
    const checkboxState = () => $<HTMLSpanElement>("#category-active-checkbox-state");
    const preview = () => $<HTMLSpanElement>("#category-form-preview");
    const switchScope = () => scopeOf($("x-category-active-switch"));
    const checkboxScope = () => scopeOf($("x-category-active-checkbox"));

    await click("#edit-inactive-row");

    expect(scopeOf($(".row-edit-dialog-host")).formState.name).toBe("Inactive row");
    expect(scopeNamed(boundaryIdOf($("x-category-name-input"))!)).toBeTruthy();
    expect(input().value).toBe("Inactive row");
    expect($("x-category-active-switch").hasAttribute("checked")).toBe(false);
    expect($("#category-active-switch").hasAttribute("checked")).toBe(false);
    expect(switchScope().checked).toBe(false);
    expect(switchState().textContent).toBe("inactive");
    expect(checkboxScope().checked).toBe(false);
    expect(checkboxState().textContent).toBe("inactive");
    expect(compactText(preview().textContent)).toBe("Inactive row:inactive");

    input().value = "Renamed row";
    input().dispatchEvent(new Event("input", { bubbles: true }));
    await settle();

    expect(compactText(preview().textContent)).toBe("Renamed row:inactive");

    switchScope().toggle();
    await settle();

    expect(switchScope().checked).toBe(true);
    expect(checkboxScope().checked).toBe(true);
    expect(checkboxState().textContent).toBe("active");
    expect(compactText(preview().textContent)).toBe("Renamed row:active");
  });

  it("renders children's form-control bindings with the component that owns the live DOM", async () => {
    app.mount({
      "src/components/OwnedFormSurface.html": `<div class="owned-form-surface"><slot /></div>`,
      "src/components/OwnedFormNameInput.html": `<input id="owned-form-name" value="{pp.props.value}">`,
      "src/app/index.html": `<!-- import OwnedFormSurface from "@/components/OwnedFormSurface.html" -->
      <!-- import OwnedFormNameInput from "@/components/OwnedFormNameInput.html" -->
      <div class="owned-form-owner">
        <script>
          const [formState, setFormState] = pp.state({
            name: "",
            kind: "draft",
            isActive: true,
            hiddenValue: "",
          });

          function editInactive() {
            setFormState({
              name: "Inactive row",
              kind: "archived",
              isActive: false,
              hiddenValue: "inactive-id",
            });
          }
        </script>

        <button id="owned-form-edit" onclick="editInactive()">Edit</button>

        <x-owned-form-surface>
          <x-owned-form-name-input value="{formState.name}"></x-owned-form-name-input>
          <input
            id="owned-form-hidden"
            type="hidden"
            value="{formState.hiddenValue}"
          >
          <select id="owned-form-kind" value="{formState.kind}">
            <option value="draft">Draft</option>
            <option value="archived">Archived</option>
          </select>
          <input
            id="owned-form-active"
            type="checkbox"
            checked="{formState.isActive}"
          >
        </x-owned-form-surface>
      </div>`,
    });
    await settle();

    await click("#owned-form-edit");

    const nameInput = $<HTMLInputElement>("#owned-form-name");
    const activeInput = $<HTMLInputElement>("#owned-form-active");
    const hiddenInput = $<HTMLInputElement>("#owned-form-hidden");
    const kindSelect = $<HTMLSelectElement>("#owned-form-kind");

    expect(nameInput.value).toBe("Inactive row");
    expect(hiddenInput.value).toBe("inactive-id");
    expect(kindSelect.value).toBe("archived");
    expect(activeInput.checked).toBe(false);
  });

  it("reasserts controlled checkbox state after unrelated rerenders", async () => {
    app.mount({
      "src/app/index.html": `
      <div class="checkbox-controlled-drift">
        <script>
          const [checked] = pp.state(false);
          const [tick, setTick] = pp.state(0);
        </script>

        <input id="checkbox-controlled-drift-input" type="checkbox" checked="{checked}">
        <button id="checkbox-controlled-drift-rerender" onclick="setTick(tick + 1)">Rerender</button>
        <span id="checkbox-controlled-drift-tick">{tick}</span>
      </div>`,
    });
    await settle();

    const checkbox = $<HTMLInputElement>("#checkbox-controlled-drift-input");

    expect(checkbox.checked).toBe(false);

    checkbox.checked = true;
    await click("#checkbox-controlled-drift-rerender");

    expect($("#checkbox-controlled-drift-tick").textContent).toBe("1");
    expect(checkbox.checked).toBe(false);
  });

  it("syncs controlled single select values after user changes", async () => {
    app.mount({
      "src/app/index.html": `
      <div class="select-controlled">
        <script>
          const [selectedFruit, setSelectedFruit] = pp.state("pear");

          function resetFruit() {
            setSelectedFruit("apple");
          }
        </script>

        <select id="fruit-select" value="{selectedFruit}" onchange="setSelectedFruit(event.target.value)">
          <option value="apple">Apple</option>
          <option value="pear">Pear</option>
          <option value="mango">Mango</option>
        </select>
        <button id="fruit-select-reset" onclick="resetFruit()">Reset</button>
      </div>`,
    });
    await settle();

    const select = $<HTMLSelectElement>("#fruit-select");

    expect(select.value).toBe("pear");

    select.value = "mango";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();

    expect(select.value).toBe("mango");

    await click("#fruit-select-reset");

    expect(select.value).toBe("apple");
  });

  it("syncs controlled radio groups by checked property", async () => {
    app.mount({
      "src/app/index.html": `
      <div class="radio-controlled">
        <script>
          const [size, setSize] = pp.state("m");

          function resetSize() {
            setSize("s");
          }
        </script>

        <label>
          <input
            id="size-small"
            type="radio"
            name="size"
            value="s"
            checked="{size === 's'}"
            onchange="setSize(event.target.value)"
          >
          Small
        </label>
        <label>
          <input
            id="size-medium"
            type="radio"
            name="size"
            value="m"
            checked="{size === 'm'}"
            onchange="setSize(event.target.value)"
          >
          Medium
        </label>
        <button id="radio-size-reset" onclick="resetSize()">Reset</button>
      </div>`,
    });
    await settle();

    const small = $<HTMLInputElement>("#size-small");
    const medium = $<HTMLInputElement>("#size-medium");

    expect(small.checked).toBe(false);
    expect(medium.checked).toBe(true);

    small.checked = true;
    small.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();

    expect(small.checked).toBe(true);
    expect(medium.checked).toBe(false);

    await click("#radio-size-reset");

    expect(small.checked).toBe(true);
    expect(medium.checked).toBe(false);
  });

  it("reasserts controlled radio state after unrelated rerenders", async () => {
    app.mount({
      "src/app/index.html": `
      <div class="radio-controlled-drift">
        <script>
          const [size] = pp.state("m");
          const [tick, setTick] = pp.state(0);
        </script>

        <input id="radio-drift-small" type="radio" name="radio-drift-size" value="s" checked="{size === 's'}">
        <input id="radio-drift-medium" type="radio" name="radio-drift-size" value="m" checked="{size === 'm'}">
        <button id="radio-drift-rerender" onclick="setTick(tick + 1)">Rerender</button>
        <span id="radio-drift-tick">{tick}</span>
      </div>`,
    });
    await settle();

    const small = $<HTMLInputElement>("#radio-drift-small");
    const medium = $<HTMLInputElement>("#radio-drift-medium");

    expect(small.checked).toBe(false);
    expect(medium.checked).toBe(true);

    small.checked = true;
    await click("#radio-drift-rerender");

    expect($("#radio-drift-tick").textContent).toBe("1");
    expect(small.checked).toBe(false);
    expect(medium.checked).toBe(true);
  });

  it("syncs controlled multi-select values from arrays", async () => {
    app.mount({
      "src/app/index.html": `
      <div class="multiselect-controlled">
        <script>
          const [selectedTags, setSelectedTags] = pp.state(["beta", "gamma"]);

          function updateTags(values) {
            setSelectedTags(values);
          }

          function resetTags() {
            setSelectedTags(["alpha"]);
          }
        </script>

        <select
          id="tag-select"
          multiple
          value="{selectedTags}"
          onchange="updateTags(Array.from(event.target.selectedOptions).map((option) => option.value))"
        >
          <option value="alpha">Alpha</option>
          <option value="beta">Beta</option>
          <option value="gamma">Gamma</option>
        </select>
        <button id="tag-select-reset" onclick="resetTags()">Reset</button>
      </div>`,
    });
    await settle();

    const select = $<HTMLSelectElement>("#tag-select");

    expect(Array.from(select.selectedOptions).map((option) => option.value)).toEqual([
      "beta",
      "gamma",
    ]);

    Array.from(select.options).forEach((option) => {
      option.selected = option.value === "alpha" || option.value === "gamma";
    });
    select.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();

    expect(Array.from(select.selectedOptions).map((option) => option.value)).toEqual([
      "alpha",
      "gamma",
    ]);

    await click("#tag-select-reset");

    expect(Array.from(select.selectedOptions).map((option) => option.value)).toEqual([
      "alpha",
    ]);
  });
});

describe("Component effect-managed surface attributes", () => {
  it("preserves effect-managed dialog surface attrs during self rerenders", async () => {
    app.mount({
      "src/app/index.html": `
      <div class="dialog-surface-host">
        <div
          id="dialog-portal-root"
          pp-ref="portalRoot"
          data-slot="dialog-portal"
          data-state="closed"
          data-open="false"
          hidden
          aria-hidden="true"
        >
          <div
            id="dialog-overlay"
            data-slot="dialog-overlay"
            data-state="closed"
            aria-hidden="true"
          ></div>
          <div
            id="dialog-content"
            data-slot="dialog-content"
            data-state="closed"
            aria-hidden="true"
          >
            <button id="copy-trigger" type="button" onclick="copySnippet()">{copyStatus}</button>
          </div>
        </div>

        <script>
          const [copyStatus, setCopyStatus] = pp.state("Copy");
          const portalRoot = pp.ref(null);

          function copySnippet() {
            setCopyStatus("Copied");
          }

          pp.layoutEffect(() => {
            const root = portalRoot.current;
            const overlay = document.getElementById("dialog-overlay");
            const content = document.getElementById("dialog-content");

            if (!root || !overlay || !content) {
              return;
            }

            root.hidden = false;
            root.setAttribute("data-state", "open");
            root.setAttribute("data-open", "true");
            root.setAttribute("aria-hidden", "false");
            root.style.pointerEvents = "auto";
            root.removeAttribute("inert");

            overlay.setAttribute("data-state", "open");
            overlay.setAttribute("aria-hidden", "false");
            overlay.style.pointerEvents = "auto";
            overlay.removeAttribute("inert");

            content.setAttribute("data-state", "open");
            content.setAttribute("aria-hidden", "false");
            content.style.pointerEvents = "auto";
            content.removeAttribute("inert");
          }, []);
        </script>
      </div>`,
    });

    const root = $<HTMLDivElement>("#dialog-portal-root");
    const overlay = $<HTMLDivElement>("#dialog-overlay");
    const content = $<HTMLDivElement>("#dialog-content");
    const copyTrigger = $<HTMLButtonElement>("#copy-trigger");

    await settle();

    expect(root.getAttribute("data-state")).toBe("open");
    expect(root.getAttribute("data-open")).toBe("true");
    expect(root.getAttribute("aria-hidden")).toBe("false");
    expect(root.hidden).toBe(false);
    expect(overlay.getAttribute("data-state")).toBe("open");
    expect(overlay.getAttribute("aria-hidden")).toBe("false");
    expect(content.getAttribute("data-state")).toBe("open");
    expect(content.getAttribute("aria-hidden")).toBe("false");

    await click("#copy-trigger");

    expect(copyTrigger.textContent).toBe("Copied");
    expect(root.getAttribute("data-state")).toBe("open");
    expect(root.getAttribute("data-open")).toBe("true");
    expect(root.getAttribute("aria-hidden")).toBe("false");
    expect(root.hidden).toBe(false);
    expect(overlay.getAttribute("data-state")).toBe("open");
    expect(overlay.getAttribute("aria-hidden")).toBe("false");
    expect(content.getAttribute("data-state")).toBe("open");
    expect(content.getAttribute("aria-hidden")).toBe("false");
  });
});
