import { afterEach, describe, expect, it } from "vitest";

import { Component } from "../Component.js";
import { boundaryIdOf, closestBoundary } from "../ComponentBoundary.js";
import { createScopeBundle } from "../utils.js";
import { $, $$, createAppHarness } from "./fixtures/app-harness.js";
import { instanceNamed, scopeNamed } from "./fixtures/components.js";

// Converted from the second slice of Component.test.ts: props and callbacks a
// tag passes, component identity, refs (on elements, on tags, on a component's
// own root) and children that read the scope of the file
// they are written in.

const app = createAppHarness();

const flushMicrotasks = async () => {
  await Promise.resolve();
};

const compactText = (value: string | null | undefined) =>
  value?.replace(/\s+/g, " ").trim();

/** The id the runtime minted for the component `el` is in. */
const componentIdAt = (el: Element) => boundaryIdOf(closestBoundary(el)!)!;

/** The component `el` is in (its own, when `el` is a component's element). */
const instanceAt = (el: Element) =>
  instanceNamed(componentIdAt(el)) as any;

const byId = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.getElementById(id) as T;

afterEach(() => {
  Component.resetPerfStats();
  Component.setPerfEnabled(false);
  app.teardown();
});

describe("props a tag passes to a component", () => {
  it("bootstraps nested component callback props through the parent scope on first mount", async () => {
    app.mount({
      "src/components/Child.html": `
        <div>
          <script>
            const { onSelect } = pp.props;

            function pick() {
              if (typeof onSelect === "function") {
                onSelect("picked");
              }
            }
          </script>
          <button id="pick" onclick="pick()">{typeof onSelect}</button>
        </div>`,
      "src/app/index.html": `<!-- import Child from "@/components/Child.html" -->
        <div>
          <script>
            const [selected, setSelected] = pp.state("idle");
          </script>
          <x-child on-select="{setSelected}"></x-child>
          <span id="selected">{selected}</span>
        </div>`,
    });

    const button = byId<HTMLButtonElement>("pick");

    expect(button.textContent).toBe("function");
    expect(byId("selected").textContent).toBe("idle");

    button.click();
    await flushMicrotasks();

    expect(byId("selected").textContent).toBe("picked");
  });

  it("preserves raw props for nested components of a parent that passes arrays and functions", async () => {
    app.mount({
      "src/components/TagChips.html": `
        <div role="group" aria-label="Filter by tag">
          <script>
            const {
              allTags = [],
              selected = "",
              setSelectedTag,
            } = pp.props;
          </script>
          <template pp-for="tag in allTags">
            <button
              key="{tag}"
              data-tag="{tag}"
              aria-pressed="{selected === tag ? 'true' : 'false'}"
              onclick="setSelectedTag(selected === tag ? '' : tag)"
            >
              {tag}
            </button>
          </template>
        </div>`,
      "src/app/index.html": `<!-- import TagChips from "@/components/TagChips.html" -->
        <div>
          <script>
            const tags = ["engineering", "design"];
            const [selectedTag, setSelectedTag] = pp.state("");
          </script>
          <x-tag-chips
            all-tags="{tags}"
            selected="{selectedTag}"
            set-selected-tag="{setSelectedTag}"
          ></x-tag-chips>
          <output id="selected-tag">{selectedTag}</output>
        </div>`,
    });

    const chips = $("x-tag-chips");
    const buttons = Array.from(chips.querySelectorAll("button")) as HTMLButtonElement[];

    expect(buttons.map((button) => button.dataset.tag)).toEqual([
      "engineering",
      "design",
    ]);
    // The values themselves arrive, not their text.
    expect(instanceAt(chips).props.allTags).toEqual(["engineering", "design"]);
    expect(typeof instanceAt(chips).props.setSelectedTag).toBe("function");
    expect(byId("selected-tag").textContent).toBe("");

    buttons[1]?.click();
    await flushMicrotasks();
    await flushMicrotasks();

    expect(byId("selected-tag").textContent).toBe("design");
    expect(buttons[1]?.getAttribute("aria-pressed")).toBe("true");
  });

  it("interpolates child component attributes with nested object expressions", () => {
    app.mount({
      "src/components/NestedAttrChild.html": `
        <div>
          <script>
            const dataLabel = pp.props.dataLabel;
          </script>
          <span>{dataLabel}</span>
        </div>`,
      "src/app/index.html": `<!-- import NestedAttrChild from "@/components/NestedAttrChild.html" -->
        <div>
          <script>
            const status = "active";
            function format(options) {
              return options.status.toUpperCase();
            }
          </script>
          <x-nested-attr-child
            data-label="Driver {format({ status })}"
            label="Driver {format({ status })}"
          ></x-nested-attr-child>
        </div>`,
    });

    const child = $("x-nested-attr-child");

    // A prop is the component's, evaluated, and stays off the element.
    expect(instanceAt(child).props.dataLabel).toBe("Driver ACTIVE");
    expect(instanceAt(child).props.label).toBe("Driver ACTIVE");
    expect(child.getAttributeNames()).toEqual([]);
    expect(child.textContent?.trim()).toBe("Driver ACTIVE");
  });

  it("preserves effect-managed checkbox root attrs when a sibling rerenders", async () => {
    // The component writes `aria-checked` and `data-state` on its own root
    // from `pp.props`, and a layout effect manages the same two attributes.
    app.mount({
      "src/components/Checkbox.html": `
        <button
          id="{pp.props.id}"
          data-slot="checkbox"
          aria-checked="{((pp.props.checked) ? 'true' : 'false')}"
          data-state="{((pp.props.checked) ? 'checked' : 'unchecked')}"
          pp-ref="{buttonRef}"
        >
          <script>
            const buttonRef = pp.ref(null);
            const checked = pp.props.checked === true;

            pp.layoutEffect(() => {
              const button = buttonRef.current;
              if (!(button instanceof HTMLButtonElement)) return;

              button.setAttribute("aria-checked", checked ? "true" : "false");
              button.setAttribute("data-state", checked ? "checked" : "unchecked");
            }, [checked]);
          </script>
          <span>{String(checked)}</span>
        </button>`,
      "src/app/index.html": `<!-- import Checkbox from "@/components/Checkbox.html" -->
        <div>
          <script>
            const [primaryChecked, setPrimaryChecked] = pp.state(false);
            const [secondaryChecked] = pp.state(true);
          </script>

          <button id="rerender-trigger" onclick="setPrimaryChecked(!primaryChecked)">
            Toggle primary checkbox
          </button>

          <x-checkbox
            id="primary-checkbox"
            checked="{primaryChecked}"
            on-checked-change="{setPrimaryChecked}"
          ></x-checkbox>

          <x-checkbox
            id="secondary-checkbox"
            checked="{secondaryChecked}"
          ></x-checkbox>
        </div>`,
    });

    const trigger = byId<HTMLButtonElement>("rerender-trigger");
    const secondary = byId<HTMLButtonElement>("secondary-checkbox");

    expect(secondary.getAttribute("aria-checked")).toBe("true");
    expect(secondary.getAttribute("data-state")).toBe("checked");

    trigger.click();
    await flushMicrotasks();
    await flushMicrotasks();

    expect(byId("primary-checkbox").getAttribute("aria-checked")).toBe("true");
    expect(secondary.getAttribute("aria-checked")).toBe("true");
    expect(secondary.getAttribute("data-state")).toBe("checked");
    expect(secondary.getAttribute("aria-checked")).not.toContain("pp.props.checked");
    expect(secondary.getAttribute("data-state")).not.toContain("pp.props.checked");
  });

  it("hands string-valued and object-valued bindings to the component alone", () => {
    app.mount({
      "src/components/Calendar.html": `<div class="calendar"></div>`,
      "src/app/index.html": `<!-- import Calendar from "@/components/Calendar.html" -->
        <div>
          <script>
            const selectedDate = "2026-04-18";
            const selectedRange = { from: "2026-04-12", to: "2026-04-17" };
            const isDisabled = false;
          </script>
          <x-calendar
            selected="{selectedDate}"
            disabled="{isDisabled}"
          ></x-calendar>
          <x-calendar
            selected="{selectedRange}"
          ></x-calendar>
        </div>`,
    });

    const [single, range] = $$("x-calendar");

    // A prop is the component's and nothing else: the element shows none.
    expect(single.getAttributeNames()).toEqual([]);
    expect(range.getAttributeNames()).toEqual([]);
    expect(instanceAt(single).props.selected).toBe("2026-04-18");
    expect(instanceAt(range).props.selected).toEqual({
      from: "2026-04-12",
      to: "2026-04-17",
    });
  });

  it("keeps boolean-valued ARIA attributes reactive on native and scriptless component buttons", async () => {
    app.mount({
      "src/components/ScriptlessToggle.html": `
        <button
          id="component-toggle"
          type="button"
          aria-pressed="{pp.props.ariaPressed}"
          onclick="pp.props.onToggle()"
        >
          Component toggle
        </button>`,
      "src/app/index.html": `<!-- import ScriptlessToggle from "@/components/ScriptlessToggle.html" -->
        <div>
          <script>
            const [active, setActive] = pp.state(false);
          </script>

          <button
            id="native-toggle"
            type="button"
            aria-pressed="{active}"
            onclick="setActive(!active)"
          >
            Native toggle
          </button>

          <x-scriptless-toggle
            aria-pressed="{active}"
            on-toggle="{() => setActive(!active)}"
          ></x-scriptless-toggle>

          <output id="active-value">{active ? 'true' : 'false'}</output>
        </div>`,
    });

    const nativeToggle = byId<HTMLButtonElement>("native-toggle");
    const componentToggle = byId<HTMLButtonElement>("component-toggle");

    expect(nativeToggle.getAttribute("aria-pressed")).toBe("false");
    expect(componentToggle.getAttribute("aria-pressed")).toBe("false");
    expect(byId("active-value").textContent?.trim()).toBe("false");

    componentToggle.click();
    await flushMicrotasks();

    expect(nativeToggle.getAttribute("aria-pressed")).toBe("true");
    expect(componentToggle.getAttribute("aria-pressed")).toBe("true");
    expect(byId("active-value").textContent?.trim()).toBe("true");

    nativeToggle.click();
    await flushMicrotasks();

    expect(nativeToggle.getAttribute("aria-pressed")).toBe("false");
    expect(componentToggle.getAttribute("aria-pressed")).toBe("false");
    expect(byId("active-value").textContent?.trim()).toBe("false");
  });

  it("binds root-level events on nested components", async () => {
    app.mount({
      "src/components/ChildButton.html": `<button onclick="pp.props.onPress()">Add Product</button>`,
      "src/app/index.html": `<!-- import ChildButton from "@/components/ChildButton.html" -->
        <div>
          <script>
            const [open, setOpen] = pp.state(false);

            function openModal() {
              setOpen(true);
            }
          </script>

          <x-child-button on-press="{openModal}"></x-child-button>
          <span id="state">{open ? 'open' : 'closed'}</span>
        </div>`,
    });

    const button = $<HTMLButtonElement>("x-child-button > button");
    const state = byId<HTMLSpanElement>("state");

    expect(state.textContent).toBe("closed");

    button.click();
    await flushMicrotasks();

    expect(state.textContent).toBe("open");
    expect(button.hasAttribute("onclick")).toBe(false);
  });

  it("keeps reserved-word names as props and passes event-named attributes as function props", async () => {
    (globalThis as any).__reservedPropsSnapshots = [];
    (globalThis as any).__reservedPropsCalls = [];

    app.mount({
      "src/components/ReservedPropsChild.html": `
        <div>
          <script>
            globalThis.__reservedPropsSnapshots.push({ ...pp.props });
            const safeTitle = pp.props.safeTitle;
            const dataLabel = pp.props.dataLabel;
            const ariaLabel = pp.props.ariaLabel;
            const hasClassProp = "class" in pp.props;
            const hasForProp = "for" in pp.props;
            const clickPropType = typeof pp.props.onclick;
            const inputPropType = typeof pp.props.oninput;
          </script>

          <span id="reserved-props-output">
            {safeTitle}:{dataLabel}:{ariaLabel}:{String(hasClassProp)}:{String(hasForProp)}:{clickPropType}:{inputPropType}
          </span>
        </div>`,
      "src/app/index.html": `<!-- import ReservedPropsChild from "@/components/ReservedPropsChild.html" -->
        <div>
          <script>
            const [label, setLabel] = pp.state("ready");
            const unsafeClass = "a-class-prop";
            const unsafeFor = "a-for-prop";
            const clickHandler = (from) => {
              globalThis.__reservedPropsCalls.push(from ?? "native");
              return "called";
            };

            function rename() {
              setLabel("updated");
            }
          </script>

          <button id="rename-reserved-props" onclick="rename()">Rename</button>

          <x-reserved-props-child
            class="{unsafeClass}"
            for="{unsafeFor}"
            onclick="{clickHandler}"
            oninput="{clickHandler}"
            data-label="{label}"
            aria-label="{label}"
            safe-title="{label}"
          ></x-reserved-props-child>
        </div>`,
    });

    const renameButton = byId<HTMLButtonElement>("rename-reserved-props");
    const host = () => $("x-reserved-props-child");
    const output = () => compactText(byId("reserved-props-output")?.textContent);
    const snapshots = () =>
      (globalThis as any).__reservedPropsSnapshots as Array<Record<string, any>>;
    const calls = () => (globalThis as any).__reservedPropsCalls as string[];

    // A prop is read as `pp.props.name`, where any name is a legal key:
    // `class` and `for` arrive like every other attribute of the tag.
    expect(output()).toBe("ready:ready:ready:true:true:function:function");
    expect(snapshots()[0]).toMatchObject({
      dataLabel: "ready",
      ariaLabel: "ready",
      safeTitle: "ready",
      class: "a-class-prop",
      for: "a-for-prop",
    });
    // On a tag everything is a prop: `onclick` and `oninput` are the functions
    // the page wrote, handed to the component, and no handler of the element.
    expect(snapshots()[0]?.onclick).toEqual(expect.any(Function));
    expect(snapshots()[0]?.oninput).toEqual(expect.any(Function));
    expect(host().hasAttribute("onclick")).toBe(false);
    expect(host().hasAttribute("oninput")).toBe(false);
    expect(host().onclick).toBeNull();
    expect(host().oninput).toBeNull();

    // The component does not use them, so neither a click nor an input on its
    // element (or inside it) calls the page's function.
    host().click();
    byId("reserved-props-output").click();
    host().dispatchEvent(new Event("input", { bubbles: true }));
    await flushMicrotasks();

    expect(calls()).toEqual([]);

    renameButton.click();
    await flushMicrotasks();

    expect(output()).toBe("updated:updated:updated:true:true:function:function");
    expect(snapshots()[1]).toMatchObject({
      dataLabel: "updated",
      ariaLabel: "updated",
      safeTitle: "updated",
      class: "a-class-prop",
      for: "a-for-prop",
    });
    expect(snapshots()[1]?.onclick).toEqual(expect.any(Function));
    expect(snapshots()[1]?.oninput).toEqual(expect.any(Function));
    expect(host().hasAttribute("onclick")).toBe(false);
    expect(host().hasAttribute("oninput")).toBe(false);
    expect(host().onclick).toBeNull();
    expect(host().oninput).toBeNull();
    expect(calls()).toEqual([]);

    // They are the page's function: the component calling its prop calls it.
    expect(snapshots()[1]?.onclick("from-prop")).toBe("called");
    expect(calls()).toEqual(["from-prop"]);

    delete (globalThis as any).__reservedPropsSnapshots;
    delete (globalThis as any).__reservedPropsCalls;
  });
});

describe("children read the scope of the file they are written in", () => {
  it("resolves a child component's props against the scope of the page that wrote it", async () => {
    app.mount({
      "src/components/OwnedHost.html": `
        <div>
          <slot />
          <script>
            const ready = true;
          </script>
        </div>`,
      "src/components/OwnedPopover.html": `
        <div>
          <script>
            const { open = false, onOpenChange = null } = pp.props;

            function toggle() {
              if (typeof onOpenChange === "function") {
                onOpenChange(!open);
              }
            }
          </script>

          <button id="owned-toggle" onclick="toggle()">{String(open)}</button>
        </div>`,
      "src/app/index.html": `<!-- import OwnedHost from "@/components/OwnedHost.html" -->
        <!-- import OwnedPopover from "@/components/OwnedPopover.html" -->
        <div>
          <script>
            const [openCustomer, setOpenCustomer] = pp.state(false);
          </script>

          <x-owned-host>
            <x-owned-popover
              open="{openCustomer}"
              on-open-change="{setOpenCustomer}"
            ></x-owned-popover>
          </x-owned-host>

          <span id="owner-open">{String(openCustomer)}</span>
        </div>`,
    });

    const popover = $("x-owned-host x-owned-popover");
    const popoverComponent = instanceAt(popover);
    const button = byId<HTMLButtonElement>("owned-toggle");

    expect(popover).toBeTruthy();
    expect(popoverComponent.props.open).toBe(false);
    expect(typeof popoverComponent.props.onOpenChange).toBe("function");
    expect(button.textContent).toBe("false");
    expect(byId("owner-open").textContent).toBe("false");

    expect(app.console.some((line) => line.includes("openCustomer"))).toBe(false);
    expect(app.console.some((line) => line.includes("setOpenCustomer"))).toBe(false);
  });

  it("resolves children passed to a component against the page scope", async () => {
    app.mount({
      "src/components/ShellButton.html": `
        <section disabled="{pp.props.disabled}" type="{pp.props.type}">
          <slot />
        </section>`,
      "src/app/index.html": `<!-- import ShellButton from "@/components/ShellButton.html" -->
        <div>
          <script>
            const [isBusy, setIsBusy] = pp.state(false);
            const [showInactive, setShowInactive] = pp.state(false);

            function toggleBusy() {
              setIsBusy((prev) => !prev);
            }

            function toggleInactive() {
              setShowInactive((prev) => !prev);
            }
          </script>

          <x-shell-button
            disabled="{isBusy}"
            type="button"
          >
            <button id="owned-toggle" onclick="toggleInactive()">
              {showInactive ? "Showing all drivers" : "Showing active only"}
            </button>
          </x-shell-button>

          <button id="busy-toggle" onclick="toggleBusy()">Toggle Busy</button>
        </div>`,
    });

    const shellRoot = $("x-shell-button > section");
    const busyToggle = byId<HTMLButtonElement>("busy-toggle");
    const pageId = componentIdAt(busyToggle);
    const ownedToggle = () =>
      document.getElementById("owned-toggle") as HTMLButtonElement | null;

    expect(compactText(ownedToggle()?.textContent)).toBe("Showing active only");
    expect(shellRoot.hasAttribute("disabled")).toBe(false);

    busyToggle.click();
    await flushMicrotasks();

    expect(shellRoot.hasAttribute("disabled")).toBe(true);

    ownedToggle()?.click();
    await flushMicrotasks();
    await flushMicrotasks();

    expect(scopeNamed(pageId)?.showInactive).toBe(true);
    expect(compactText(ownedToggle()?.textContent)).toBe("Showing all drivers");
  });

  it("keeps the event handlers of a component passed as a child scoped to that component", async () => {
    app.mount({
      "src/components/Shell.html": `<section><slot /></section>`,
      "src/components/ProjectedChild.html": `
        <div>
          <script>
            const [count, setCount] = pp.state(0);
          </script>

          <button id="projected-increment" onclick="setCount(count + 1)">
            {count}
          </button>
        </div>`,
      "src/app/index.html": `<!-- import Shell from "@/components/Shell.html" -->
        <!-- import ProjectedChild from "@/components/ProjectedChild.html" -->
        <div>
          <x-shell>
            <x-projected-child></x-projected-child>
          </x-shell>
        </div>`,
    });

    const button = byId<HTMLButtonElement>("projected-increment");

    expect(compactText(button.textContent)).toBe("0");

    button.click();
    await flushMicrotasks();

    expect(app.console.filter((line) => line.startsWith("error: "))).toEqual([]);
    expect(compactText(button.textContent)).toBe("1");
  });
});

describe("component identity", () => {
  it("keeps component identity static while parent-bound props refresh", async () => {
    app.mount({
      "src/components/StaticIdentityChild.html": `
        <div>
          <script>
            const identity = pp.props.dataIdentity;
            const [count, setCount] = pp.state(0);

            function increment() {
              setCount((value) => value + 1);
            }
          </script>

          <button id="static-identity-count" onclick="increment()">
            {identity}:{count}
          </button>
        </div>`,
      "src/app/index.html": `<!-- import StaticIdentityChild from "@/components/StaticIdentityChild.html" -->
        <div>
          <script>
            const [identity, setIdentity] = pp.state("alpha");

            function switchIdentityProp() {
              setIdentity((value) => value === "alpha" ? "beta" : "alpha");
            }
          </script>

          <button id="switch-static-identity-prop" onclick="switchIdentityProp()">
            Switch
          </button>

          <x-static-identity-child
            data-identity="{identity}"
          ></x-static-identity-child>
        </div>`,
    });

    const switchButton = byId<HTMLButtonElement>("switch-static-identity-prop");
    const countButton = byId<HTMLButtonElement>("static-identity-count");
    const child = $("x-static-identity-child");
    const childId = boundaryIdOf(child);
    const childInstance = instanceNamed(childId!);

    expect(countButton.textContent?.trim()).toBe("alpha:0");
    expect(childId).toBeTruthy();
    expect(childInstance).toBeTruthy();

    countButton.click();
    await flushMicrotasks();

    expect(countButton.textContent?.trim()).toBe("alpha:1");

    switchButton.click();
    await flushMicrotasks();

    expect($("x-static-identity-child")).toBe(child);
    expect(boundaryIdOf(child)).toBe(childId);
    expect(instanceNamed(childId!)).toBe(childInstance);
    expect(countButton.textContent?.trim()).toBe("beta:1");
  });

  it("isolates repeated uses of one component without duplicate warnings", async () => {
    app.mount({
      "src/components/DuplicateChild.html": `
        <div>
          <script>
            const label = pp.props.dataLabel;
            const [count, setCount] = pp.state(0);
          </script>
          <button class="duplicate-count" onclick="setCount(count + 1)">
            {label}:{count}
          </button>
        </div>`,
      "src/app/index.html": `<!-- import DuplicateChild from "@/components/DuplicateChild.html" -->
        <div>
          <x-duplicate-child data-label="first"></x-duplicate-child>
          <x-duplicate-child data-label="second"></x-duplicate-child>
        </div>`,
    });

    const [first, second] = $$<HTMLButtonElement>(".duplicate-count");
    const [firstChild, secondChild] = $$("x-duplicate-child");

    expect(app.console.some((line) => line.includes("Duplicate live"))).toBe(false);
    expect(boundaryIdOf(firstChild)).toBeTruthy();
    expect(boundaryIdOf(secondChild)).toBeTruthy();
    expect(boundaryIdOf(firstChild)).not.toBe(boundaryIdOf(secondChild));
    expect(instanceAt(firstChild)).not.toBe(instanceAt(secondChild));
    expect(first.textContent?.trim()).toBe("first:0");
    expect(second.textContent?.trim()).toBe("second:0");

    second.click();
    await flushMicrotasks();

    expect(first.textContent?.trim()).toBe("first:0");
    expect(second.textContent?.trim()).toBe("second:1");
  });

  it("scopes the ids of one component used in each row by keyed loop ancestry", async () => {
    app.mount({
      "src/components/DuplicateLoopChild.html": `
        <div>
          <span class="loop-child-label">child</span>
        </div>`,
      "src/app/index.html": `<!-- import DuplicateLoopChild from "@/components/DuplicateLoopChild.html" -->
        <div>
          <script>
            const [items, setItems] = pp.state([
              { id: 'alpha', label: 'Alpha' },
              { id: 'beta', label: 'Beta' },
            ]);

            function rerenderItems() {
              setItems((prev) => prev.map((item) => ({ ...item })));
            }
          </script>

          <button id="rerender-loop-ids" onclick="rerenderItems()">Rerender</button>

          <template pp-for="item in items">
            <div key="{item.id}">
              <x-duplicate-loop-child data-label="{item.label}"></x-duplicate-loop-child>
            </div>
          </template>
        </div>`,
    });

    const rerenderButton = byId<HTMLButtonElement>("rerender-loop-ids");
    const ids = () => $$(".loop-child-label").map((label) => componentIdAt(label));

    const firstPassIds = ids();
    const firstPassChildren = $$("x-duplicate-loop-child");

    expect(firstPassIds).toHaveLength(2);
    expect(firstPassIds.every(Boolean)).toBe(true);
    expect(new Set(firstPassIds).size).toBe(2);
    expect(firstPassChildren.map((child) => boundaryIdOf(child))).toEqual(firstPassIds);
    expect(app.console.some((line) => line.includes("Duplicate live"))).toBe(false);

    rerenderButton.click();
    await flushMicrotasks();

    expect(ids()).toEqual(firstPassIds);
    expect($$("x-duplicate-loop-child")).toEqual(firstPassChildren);
  });
});

describe("refs", () => {
  it("keeps transformed refs attached across rerenders that skip DOM diff", async () => {
    // The ref hook is intentionally cached on globalThis so it is registered only
    // on the first render, which trips the expected hook-order warning. The
    // assertions verify the ref stays attached across the rerender.
    (globalThis as any).__stableInputRef = null;

    try {
      app.mount({
        "src/app/index.html": `
          <div>
            <script>
              const [count, setCount] = pp.state(0);
              globalThis.__stableInputRef = globalThis.__stableInputRef || pp.ref(null);
              const inputRef = globalThis.__stableInputRef;

              function increment() {
                setCount((prev) => prev + 1);
              }
            </script>
            <button id="increment-stable-ref" onclick="increment()">Increment</button>
            <input id="stable-ref-input" pp-ref="{inputRef}" value="static">
          </div>`,
      });

      const button = byId<HTMLButtonElement>("increment-stable-ref");
      const input = byId<HTMLInputElement>("stable-ref-input");

      expect((globalThis as any).__stableInputRef.current).toBe(input);

      button.click();
      await flushMicrotasks();

      expect((globalThis as any).__stableInputRef.current).toBe(input);
    } finally {
      delete (globalThis as any).__stableInputRef;
    }
  });

  it("does not re-fire stable callback refs on unchanged rerenders", () => {
    const refCalls: Array<string | null> = [];

    (globalThis as any).__stableCallbackRefCalls = refCalls;
    (globalThis as any).__stableCallbackRefFn =
      (globalThis as any).__stableCallbackRefFn ||
      ((node: HTMLInputElement | null) => {
        (globalThis as any).__stableCallbackRefCalls.push(node ? node.id : null);
      });

    try {
      app.mount({
        "src/app/index.html": `
          <div>
            <script>
              const callbackRef = globalThis.__stableCallbackRefFn;
            </script>
            <input id="stable-callback-ref-input" pp-ref="{callbackRef}" value="static">
          </div>`,
      });

      const component = instanceAt(byId("stable-callback-ref-input"));

      expect(refCalls).toEqual(["stable-callback-ref-input"]);

      component.render();

      expect(refCalls).toEqual(["stable-callback-ref-input"]);

      component.destroy();

      expect(refCalls).toEqual(["stable-callback-ref-input", null]);
    } finally {
      delete (globalThis as any).__stableCallbackRefCalls;
      delete (globalThis as any).__stableCallbackRefFn;
    }
  });

  it("keeps plain pp-ref bindings attached across rerenders that skip DOM diff", () => {
    // The ref hook is cached on globalThis and only registered on the first
    // render, which trips the expected hook-order warning. The assertions
    // verify the binding survives the rerender.
    (globalThis as any).__plainInputRef = null;

    try {
      app.mount({
        "src/app/index.html": `
          <div>
            <script>
              globalThis.__plainInputRef = globalThis.__plainInputRef || pp.ref(null);
              const inputRef = globalThis.__plainInputRef;
            </script>
            <input id="plain-ref-input" pp-ref="inputRef" value="static">
          </div>`,
      });

      const input = byId<HTMLInputElement>("plain-ref-input");
      const component = instanceAt(input);

      expect((globalThis as any).__plainInputRef.current).toBe(input);

      component.render();

      expect((globalThis as any).__plainInputRef.current).toBe(input);
    } finally {
      delete (globalThis as any).__plainInputRef;
    }
  });

  it("clears plain pp-ref bindings when elements disappear on rerender", async () => {
    // The cached ref hook stops being registered once the element is removed,
    // which trips the expected hook-order warning. The assertions verify the
    // ref is cleared when the element disappears.
    (globalThis as any).__conditionalPlainInputRef = null;

    try {
      app.mount({
        "src/app/index.html": `
          <div>
            <script>
              const [showInput, setShowInput] = pp.state(true);
              globalThis.__conditionalPlainInputRef =
                globalThis.__conditionalPlainInputRef || pp.ref(null);
              const inputRef = globalThis.__conditionalPlainInputRef;
              const items = showInput ? ["visible"] : [];

              function hideInput() {
                setShowInput(false);
              }
            </script>
            <button id="hide-plain-ref-input" onclick="hideInput()">Hide</button>
            <template pp-for="item in items">
              <input id="conditional-plain-ref-input" pp-ref="inputRef" value="{item}">
            </template>
          </div>`,
      });

      const button = byId<HTMLButtonElement>("hide-plain-ref-input");
      const input = byId<HTMLInputElement>("conditional-plain-ref-input");

      expect((globalThis as any).__conditionalPlainInputRef.current).toBe(input);

      button.click();
      await flushMicrotasks();

      expect(document.getElementById("conditional-plain-ref-input")).toBeNull();
      expect((globalThis as any).__conditionalPlainInputRef.current).toBeNull();
    } finally {
      delete (globalThis as any).__conditionalPlainInputRef;
    }
  });

  it("binds parent-owned refs written on component tags without cross-talk", async () => {
    (globalThis as any).__componentInputRefA = null;
    (globalThis as any).__componentInputRefB = null;
    (globalThis as any).__componentCardRefCalls = [];

    try {
      app.mount({
        "src/components/RefInput.html": `<input id="{pp.props.id}" hidden="{pp.props.hidden}">`,
        "src/components/CardChild.html": `
          <div id="component-card">
            <script>
              const childLabel = "Card";
            </script>
            <span>{childLabel}</span>
          </div>`,
        "src/app/index.html": `<!-- import RefInput from "@/components/RefInput.html" -->
          <!-- import CardChild from "@/components/CardChild.html" -->
          <div>
            <script>
              const [visible, setVisible] = pp.state(false);
              const inputRefA = pp.ref(null);
              const inputRefB = pp.ref(null);
              const cardRef = (element) => {
                globalThis.__componentCardRefCalls.push(element);
              };

              globalThis.__componentInputRefA = inputRefA;
              globalThis.__componentInputRefB = inputRefB;

              function showAndFocus() {
                setVisible(true);
              }

              // Focused once the render has shown it: a hidden element cannot
              // take focus, in a browser or (from jsdom 31) here.
              pp.effect(() => {
                if (visible) inputRefA.current?.focus();
              }, [visible]);
            </script>

            <x-ref-input
              id="component-input-a"
              pp-ref="{inputRefA}"
              hidden="{!visible}"
            ></x-ref-input>
            <x-ref-input
              id="component-input-b"
              pp-ref="{inputRefB}"
            ></x-ref-input>
            <x-card-child pp-ref="{cardRef}"></x-card-child>
            <button id="show-and-focus" onclick="showAndFocus()">Show</button>
          </div>`,
      });

      const inputA = byId<HTMLInputElement>("component-input-a");
      const inputB = byId<HTMLInputElement>("component-input-b");
      const card = byId("component-card");
      const component = instanceAt(byId("show-and-focus"));

      expect(inputA).toBeInstanceOf(HTMLInputElement);
      expect(inputB).toBeInstanceOf(HTMLInputElement);
      expect((globalThis as any).__componentInputRefA.current).toBe(inputA);
      expect((globalThis as any).__componentInputRefB.current).toBe(inputB);
      expect((globalThis as any).__componentCardRefCalls).toEqual([card]);
      expect(inputA.hasAttribute("pp-ref")).toBe(false);
      expect(inputA.hasAttribute("data-pp-ref")).toBe(false);
      expect(inputA.parentElement!.hasAttribute("pp-ref")).toBe(false);

      byId("show-and-focus").click();
      await flushMicrotasks();

      expect(inputA.hidden).toBe(false);
      expect(document.activeElement).toBe(inputA);
      expect((globalThis as any).__componentInputRefA.current).toBe(inputA);
      expect((globalThis as any).__componentInputRefB.current).toBe(inputB);
      expect(app.console.some((line) => line.includes("[PP-WARN]"))).toBe(false);
      expect(app.console.some((line) => line.includes("[PP-ERROR]"))).toBe(false);

      component.destroy();

      expect((globalThis as any).__componentInputRefA.current).toBeNull();
      expect((globalThis as any).__componentInputRefB.current).toBeNull();
      expect((globalThis as any).__componentCardRefCalls.at(-1)).toBeNull();
    } finally {
      delete (globalThis as any).__componentInputRefA;
      delete (globalThis as any).__componentInputRefB;
      delete (globalThis as any).__componentCardRefCalls;
    }
  });

  it("rebinds component refs after an SPA-style owner remount", () => {
    const files = {
      "src/components/NavigationInput.html": `<input id="navigation-component-input">`,
      "src/app/index.html": `<!-- import NavigationInput from "@/components/NavigationInput.html" -->
        <div>
          <script>
            const navigationRef = pp.ref(null);
            globalThis.__navigationComponentRef = navigationRef;
          </script>
          <x-navigation-input pp-ref="{navigationRef}"></x-navigation-input>
        </div>`,
    };

    try {
      app.mount(files);
      const firstInput = byId<HTMLInputElement>("navigation-component-input");
      const firstRef = (globalThis as any).__navigationComponentRef;

      expect(firstInput).toBeInstanceOf(HTMLInputElement);
      expect(firstRef.current).toBe(firstInput);

      // Leaving the page destroys its components, as a navigation does.
      app.teardown();
      expect(firstRef.current).toBeNull();

      app.mount(files);
      const secondInput = byId<HTMLInputElement>("navigation-component-input");

      expect(secondInput).not.toBe(firstInput);
      expect((globalThis as any).__navigationComponentRef.current).toBe(secondInput);

      instanceAt(secondInput.parentElement!.parentElement!).destroy();
      expect((globalThis as any).__navigationComponentRef.current).toBeNull();
    } finally {
      delete (globalThis as any).__navigationComponentRef;
    }
  });

  it("refreshes direct child components without scanning nested component internals", async () => {
    (globalThis as any).__childBoundaryRef = null;

    try {
      app.mount({
        "src/components/Child.html": `
          <div class="child-root">
            <script>
              const localRef = pp.ref(null);
              const { dataCount } = pp.props;
            </script>
            <span id="child-value">{dataCount}</span>
            <div>
              <input id="child-input" pp-ref="localRef" value="{dataCount}">
            </div>
          </div>`,
        "src/app/index.html": `<!-- import Child from "@/components/Child.html" -->
          <div>
            <script>
              const [count, setCount] = pp.state(0);
              function increment() {
                setCount((prev) => prev + 1);
              }
              function setChildBoundaryRef(el) {
                globalThis.__childBoundaryRef = el;
              }
            </script>
            <button id="increment" onclick="increment()">{count}</button>
            <section>
              <x-child data-count="{count}" pp-ref="{setChildBoundaryRef}"></x-child>
            </section>
          </div>`,
      });

      const button = byId<HTMLButtonElement>("increment");
      const child = $("x-child > .child-root");
      const childInput = byId<HTMLInputElement>("child-input");

      expect(child).toBeTruthy();
      expect((globalThis as any).__childBoundaryRef).toBe(child);
      expect(childInput.value).toBe("0");
      expect(byId("child-value").textContent).toBe("0");

      button.click();
      await flushMicrotasks();

      expect((globalThis as any).__childBoundaryRef).toBe(child);
      expect(childInput.value).toBe("1");
      expect(byId("child-value").textContent).toBe("1");
    } finally {
      delete (globalThis as any).__childBoundaryRef;
    }
  });

  it("lets child components bind refs on their own roots and on the tags they write", async () => {
    (globalThis as any).__ownedBoundaryRoot = null;
    (globalThis as any).__ownedBoundaryChildRoot = null;

    try {
      app.mount({
        "src/components/TriggerBoundary.html": `
          <button class="trigger-root" type="button">
            Trigger
          </button>`,
        "src/components/ChildBoundaryOwner.html": `<!-- import TriggerBoundary from "@/components/TriggerBoundary.html" -->
          <div class="child-owner-root" pp-ref="rootRef">
            <script>
              const rootRef = pp.ref(null);
              const triggerRef = pp.ref(null);

              pp.layoutEffect(() => {
                globalThis.__ownedBoundaryRoot = rootRef.current;
                globalThis.__ownedBoundaryChildRoot = triggerRef.current;
              }, []);
            </script>

            <x-trigger-boundary pp-ref="{triggerRef}"></x-trigger-boundary>
          </div>`,
        "src/app/index.html": `<!-- import ChildBoundaryOwner from "@/components/ChildBoundaryOwner.html" -->
          <div>
            <section>
              <x-child-boundary-owner></x-child-boundary-owner>
            </section>
          </div>`,
      });

      const childRoot = $("x-child-boundary-owner > .child-owner-root");
      const triggerRoot = $<HTMLButtonElement>("x-trigger-boundary > .trigger-root");

      await flushMicrotasks();

      expect(childRoot).toBeTruthy();
      expect(triggerRoot).toBeTruthy();
      expect((globalThis as any).__ownedBoundaryRoot).toBe(childRoot);
      expect((globalThis as any).__ownedBoundaryChildRoot).toBe(triggerRoot);
      expect(app.console.some((line) => line.includes("Could not resolve pp-ref"))).toBe(false);
    } finally {
      delete (globalThis as any).__ownedBoundaryRoot;
      delete (globalThis as any).__ownedBoundaryChildRoot;
    }
  });
});

// A brace-less `pp-ref` holding a path (`refs.field`, not a plain name) is
// read straight from the scope: nothing is compiled for it, so it binds the
// same with or without a compiler in the page, and no ref evaluator is kept.
describe("scope evaluators and a ref written as a bare path", () => {
  it("reuses compiled scope evaluators across rerenders and compiles none for a bare ref path", async () => {
    app.mount({
      "src/app/index.html": `
        <div>
          <script>
            const [count, setCount] = pp.state(0);
            const refs = { field: pp.ref(null) };
            function increment() {
              setCount((prev) => prev + 1);
            }
          </script>
          <button id="increment" onclick="increment()">{count}</button>
          <input id="field" pp-ref="refs.field" value="{count}">
        </div>`,
    });

    const button = byId<HTMLButtonElement>("increment");
    const input = byId<HTMLInputElement>("field");
    const component = instanceAt(button);
    const attrTargetA = document.createElement("div");
    const attrTargetB = document.createElement("div");

    attrTargetA.setAttribute("data-count", "{count}");
    attrTargetB.setAttribute("data-count", "{count}");

    component.applyBoundaryBindings(
      attrTargetA,
      { "data-count": "{count}" },
      createScopeBundle({ count: 0 }),
    );
    component.applyBoundaryBindings(
      attrTargetB,
      { "data-count": "{count}" },
      createScopeBundle({ count: 1 }),
    );

    const fieldRef = () => scopeNamed(componentIdAt(button))?.refs.field;
    const refEvaluators = () => component._refEvalFnCache?.size ?? 0;

    expect(input.value).toBe("0");
    expect(attrTargetA.getAttribute("data-count")).toBe("0");
    expect(attrTargetB.getAttribute("data-count")).toBe("1");
    expect(component.tagEvaluation.scopeEvalCache.size).toBe(1);
    expect(fieldRef().current).toBe(input);
    expect(refEvaluators()).toBe(0);

    button.click();
    await flushMicrotasks();

    expect(input.value).toBe("1");
    expect(component.tagEvaluation.scopeEvalCache.size).toBe(1);
    expect(fieldRef().current).toBe(input);
    expect(refEvaluators()).toBe(0);

    component.forceUpdate();
    expect(component.tagEvaluation.scopeEvalCache.size).toBe(1);
    expect(fieldRef().current).toBe(input);
    expect(refEvaluators()).toBe(0);
    expect(app.console).toEqual([]);
  });
});
