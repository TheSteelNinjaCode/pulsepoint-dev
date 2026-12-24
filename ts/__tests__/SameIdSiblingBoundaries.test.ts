import { afterEach, describe, expect, it } from "vitest";

import { boundaryIdOf } from "../ComponentBoundary.js";

import { $$, createAppHarness } from "./fixtures/app-harness.js";
import { instanceNamed } from "./fixtures/components.js";

// A component is defined once per TYPE, not per instance, so two uses of the
// same component side by side both ask for the same id. The runtime is built
// for that -- the second and later occurrences are given a derived id -- but
// the derived id has to identify the *element*, or two siblings end up sharing
// one instance and the content shifts between them.
//
// Reported from an application: an `<InputGroup>` with a leading and a
// trailing `<InputGroupAddon>` rendered the leading addon's icon in both, and
// the trailing addon's content was lost. It only happened when the parent
// carried a `<script>` (a mounted scope); the identical markup under a
// scriptless parent was correct.

const app = createAppHarness();

afterEach(() => app.teardown());

const ADDON = `<div data-align="{pp.props.align}"><slot /></div>`;

/** A page holding one group, whose own markup uses the addon side by side. */
const groupOf = (group: string) => ({
  "src/components/Addon.html": ADDON,
  "src/components/Group.html": `<!-- import Addon from "./Addon.html" -->
    ${group}`,
  "src/app/index.html": `<!-- import Group from "@/components/Group.html" -->
    <main><x-group></x-group></main>`,
});

const contentsOf = (selector: string) =>
  Array.from(document.querySelectorAll(selector)).map((el) =>
    (el.textContent ?? "").trim(),
  );

describe("sibling instances of one component", () => {
  it("keeps each sibling's own children when the parent is a mounted scope", () => {
    app.mount(
      groupOf(`<div>
        <script></script>
        <x-addon align="start">lead</x-addon>
        <x-addon align="end">trail</x-addon>
      </div>`),
    );

    expect(contentsOf("[data-align]")).toEqual(["lead", "trail"]);
  });

  it("does not shift children across three same-component siblings", () => {
    app.mount(
      groupOf(`<div>
        <script></script>
        <x-addon align="a">one</x-addon>
        <x-addon align="b">two</x-addon>
        <x-addon align="c">three</x-addon>
      </div>`),
    );

    expect(contentsOf("[data-align]")).toEqual(["one", "two", "three"]);
  });

  it("gives each sibling its own registry instance", () => {
    app.mount(
      groupOf(`<div>
        <script></script>
        <x-addon align="start">lead</x-addon>
        <x-addon align="end">trail</x-addon>
      </div>`),
    );

    const boundaries = $$("x-addon");
    expect(boundaries).toHaveLength(2);
    const ids = boundaries.map((el) => boundaryIdOf(el));

    expect(new Set(ids).size).toBe(2);

    // Whatever the ids are, each must resolve to the element that carries it.
    for (const el of boundaries) {
      const id = boundaryIdOf(el) as string;
      const instance = instanceNamed(id) as
        | { el?: Element }
        | undefined;
      if (instance?.el) {
        expect(instance.el).toBe(el);
      }
    }
  });

  // The control: the same markup with no script on the parent already worked,
  // and must keep working.
  it("keeps each sibling's children when the parent is not a scope", () => {
    app.mount(
      groupOf(`<div>
        <x-addon align="start">lead</x-addon>
        <x-addon align="end">trail</x-addon>
      </div>`),
    );

    expect(contentsOf("[data-align]")).toEqual(["lead", "trail"]);
  });
});
