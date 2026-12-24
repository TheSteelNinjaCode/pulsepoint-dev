import { afterEach, describe, expect, it } from "vitest";

import { createAppHarness } from "./fixtures/app-harness.js";

// What a component writes on its own root is the component's, a native
// handler included:
//
//   <form onsubmit="handleSubmit(event)">   (the root of SubmitForm.html)
//
// runs `handleSubmit` from the component's own script, never from the scope
// of the page that wrote `<x-submit-form>`. Two instances of one component
// side by side share a definition, so the handler has to resolve to the
// element's OWN instance -- resolving by the component alone picks whichever
// instance holds it, and the second form submits through the first form's
// handler.

const app = createAppHarness();

const flush = async () => {
  await Promise.resolve();
  await Promise.resolve();
};

const texts = (selector: string) =>
  Array.from(document.querySelectorAll(selector)).map((el) =>
    (el.textContent ?? "").trim(),
  );

describe("a root that owns its own native handlers", () => {
  afterEach(() => app.teardown());

  const Tally = `
    <button
      data-label="{pp.props.label}"
      onclick="bump()"
    >
      <script>
        const [count, setCount] = pp.state(0);
        function bump() { setCount(count + 1); }
      </script>
      <span class="count">{count}</span>
    </button>
  `;

  const counter = (label: string) => `<x-tally label="${label}"></x-tally>`;

  it("runs the handler in the component's scope, not the parent's", async () => {
    app.mount({
      "src/components/Tally.html": Tally,
      "src/app/index.html": `<!-- import Tally from "@/components/Tally.html" -->
      <div>
        <script>const hostOnly = true;</script>
        ${counter("only")}
      </div>`,
    });

    (document.querySelector("[data-label='only']") as HTMLElement).click();
    await flush();

    expect(texts(".count")).toEqual(["1"]);
  });

  it("resolves each instance of the same component to itself", async () => {
    app.mount({
      "src/components/Tally.html": Tally,
      "src/app/index.html": `<!-- import Tally from "@/components/Tally.html" -->
      <div>
        <script>const hostOnly = true;</script>
        ${counter("first")}
        ${counter("second")}
      </div>`,
    });

    (document.querySelector("[data-label='second']") as HTMLElement).click();
    await flush();
    expect(texts(".count")).toEqual(["0", "1"]);

    // One render between clicks: like React state, `count` is the rendered
    // value until the component re-renders.
    (document.querySelector("[data-label='first']") as HTMLElement).click();
    await flush();
    (document.querySelector("[data-label='first']") as HTMLElement).click();
    await flush();
    expect(texts(".count")).toEqual(["2", "1"]);
  });
});
