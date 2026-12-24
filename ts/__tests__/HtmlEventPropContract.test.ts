import { afterEach, describe, expect, it } from "vitest";

import { boundaryIdOf } from "../ComponentBoundary.js";

import { $, $$, createAppHarness } from "./fixtures/app-harness.js";
import { instanceNamed } from "./fixtures/components.js";

const app = createAppHarness();

const flushMicrotasks = async () => {
  await Promise.resolve();
};

/** The component mounted on `el`. */
const instanceOf = (el: Element) =>
  instanceNamed(boundaryIdOf(el)!) as unknown as {
    props: Record<string, unknown>;
  };

/** Every attribute name written on `el` or anything below it. */
const attributeNamesUnder = (el: Element) =>
  [el, ...Array.from(el.querySelectorAll("*"))].flatMap((node) => node.getAttributeNames());

describe("HTML-first native event and component prop contract", () => {
  afterEach(() => app.teardown());

  it("keeps lowercase native events and kebab-case callback props distinct inside loops", async () => {
    // On a tag everything is a prop, so the native handler is written on an
    // element the page owns, around the tag.
    app.mount({
      "src/components/HtmlEventPropChild.html": `
        <section>
          <script>
            const { itemId, onSelect = null } = pp.props;

            function choose() {
              if (typeof onSelect === "function") {
                onSelect(itemId);
              }
            }
          </script>

          <button class="choose-item" data-id="{itemId}" onclick="choose()">
            {itemId}
          </button>
        </section>`,
      "src/app/index.html": `<!-- import HtmlEventPropChild from "@/components/HtmlEventPropChild.html" -->
      <div>
        <script>
          const [selected, setSelected] = pp.state("none");
          const [nativeClick, setNativeClick] = pp.state("none");
          const items = [
            { id: "alpha" },
            { id: "beta" },
          ];

          function selectItem(id) {
            setSelected(id);
          }

          function recordNativeClick(id) {
            setNativeClick(id);
          }
        </script>

        <output id="selected-item">{selected}</output>
        <output id="native-click-item">{nativeClick}</output>

        <template pp-for="item in items">
          <div key="{item.id}" onclick="recordNativeClick(item.id)">
            <x-html-event-prop-child
              item-id="{item.id}"
              on-select="{selectItem}"
            ></x-html-event-prop-child>
          </div>
        </template>
      </div>
    `,
    });

    const betaButton = document.querySelector(
      ".choose-item[data-id='beta']",
    ) as HTMLButtonElement;

    betaButton.click();
    await flushMicrotasks();

    expect(document.getElementById("selected-item")?.textContent).toBe("beta");
    expect(document.getElementById("native-click-item")?.textContent).toBe(
      "beta",
    );

    const children = $$("x-html-event-prop-child");
    expect(children).toHaveLength(2);
    children.forEach((child) => {
      const instance = instanceOf(child) as
        | { props?: Record<string, unknown> }
        | undefined;

      expect(instance?.props?.onSelect).toEqual(expect.any(Function));
      expect(instance?.props).not.toHaveProperty("on-select");
      expect(instance?.props).not.toHaveProperty("onclick");
    });
  });

  it("keeps omitted callback props optional and out of event ownership metadata", () => {
    app.mount({
      "src/components/OptionalCallbackChild.html": `
        <section>
          <script>
            const { onOpenChange = null } = pp.props;
          </script>
          <output id="optional-callback-type">{typeof onOpenChange}</output>
        </section>`,
      "src/app/index.html": `<!-- import OptionalCallbackChild from "@/components/OptionalCallbackChild.html" -->
      <div>
        <x-optional-callback-child></x-optional-callback-child>
      </div>
    `,
    });

    const child = $("x-optional-callback-child");
    const childInstance = instanceOf(child);

    expect(document.getElementById("optional-callback-type")?.textContent).toBe(
      "object",
    );
    expect(childInstance.props).not.toHaveProperty("onOpenChange");
    expect(childInstance.props).not.toHaveProperty("ppEventOwner");
    expect(attributeNamesUnder(child)).not.toContain("pp-event-owner");
  });

  it("keeps owned component callback props separate from native event ownership", async () => {
    app.mount({
      "src/components/OwnedCallbackShell.html": `
        <div>
          <slot />
          <script>
            const ready = true;
          </script>
        </div>`,
      "src/components/OwnedCallbackChild.html": `
        <section>
          <script>
            const { onSelect = null } = pp.props;
            function choose() {
              if (typeof onSelect === "function") onSelect("owned");
            }
          </script>
          <button id="owned-callback-button" onclick="choose()">Choose</button>
        </section>`,
      "src/app/index.html": `<!-- import OwnedCallbackShell from "@/components/OwnedCallbackShell.html" -->
      <!-- import OwnedCallbackChild from "@/components/OwnedCallbackChild.html" -->
      <div>
        <script>
          const [selected, setSelected] = pp.state("none");
        </script>

        <x-owned-callback-shell>
          <x-owned-callback-child on-select="{setSelected}"></x-owned-callback-child>
        </x-owned-callback-shell>

        <output id="owned-callback-value">{selected}</output>
      </div>
    `,
    });

    const child = $("x-owned-callback-child");
    const childInstance = instanceOf(child);

    expect(childInstance.props.onSelect).toEqual(expect.any(Function));
    expect(childInstance.props).not.toHaveProperty("ppEventOwner");
    expect(attributeNamesUnder(child)).not.toContain("pp-event-owner");

    document.getElementById("owned-callback-button")?.click();
    await flushMicrotasks();

    expect(document.getElementById("owned-callback-value")?.textContent).toBe(
      "owned",
    );
  });

  it("passes function props regardless of whether their names use the on convention", async () => {
    app.mount({
      "src/components/FunctionPropChild.html": `
        <section>
          <script>
            const {
              entryId,
              selectedValue,
              selectFirst,
              openChange,
              once,
            } = pp.props;

            function invokeFunctionProps() {
              selectFirst(entryId);
              openChange(true);
              once("called");
            }
          </script>

          <button id="invoke-arbitrary-function-props" onclick="invokeFunctionProps()">
            {selectedValue}
          </button>
        </section>`,
      "src/app/index.html": `<!-- import FunctionPropChild from "@/components/FunctionPropChild.html" -->
      <div>
        <script>
          const [selected, setSelected] = pp.state("none");
          const [open, setOpen] = pp.state(false);
          const [onceValue, setOnceValue] = pp.state("none");
          const entries = [{ id: "alpha" }];

          function selectFirst(id) {
            setSelected(id);
          }

          function recordOnce(value) {
            setOnceValue(value);
          }
        </script>

        <output id="arbitrary-selected">{selected}</output>
        <output id="arbitrary-open">{String(open)}</output>
        <output id="arbitrary-once">{onceValue}</output>

        <template pp-for="entry in entries">
          <x-function-prop-child
            key="{entry.id}"
            entry-id="{entry.id}"
            selected-value="{selected}"
            select-first="{selectFirst}"
            open-change="{setOpen}"
            once="{recordOnce}"
          ></x-function-prop-child>
        </template>
      </div>
    `,
    });

    const childInstance = instanceOf($("x-function-prop-child"));

    expect(childInstance.props.selectedValue).toBe("none");
    expect(childInstance.props.selectFirst).toEqual(expect.any(Function));
    expect(childInstance.props.openChange).toEqual(expect.any(Function));
    expect(childInstance.props.once).toEqual(expect.any(Function));

    document.getElementById("invoke-arbitrary-function-props")?.click();
    await flushMicrotasks();

    expect(document.getElementById("arbitrary-selected")?.textContent).toBe(
      "alpha",
    );
    expect(document.getElementById("arbitrary-open")?.textContent).toBe("true");
    expect(document.getElementById("arbitrary-once")?.textContent).toBe(
      "called",
    );
    expect(
      document.getElementById("invoke-arbitrary-function-props")?.textContent?.trim(),
    ).toBe("alpha");
  });
});
