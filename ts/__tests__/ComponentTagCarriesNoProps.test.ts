import { afterEach, describe, expect, it } from "vitest";

import { $, $$, click, createAppHarness, settle, text } from "./fixtures/app-harness.js";

const app = createAppHarness();
afterEach(() => app.teardown());

/**
 * A component's props are its own, as a React component's are: none of them
 * is written onto its element, where a name HTML gives a meaning would act
 * on the whole component (`tabindex` focuses it, `contenteditable` makes it
 * editable, `accesskey` binds a key).
 */
describe("a component's element carries none of its props", () => {
  const files = {
    "src/components/Inner.html": `<em>{pp.props.label}</em>`,
    // A component that places another, which mounts as an element of its own.
    "src/components/Panel.html": `<!-- import Inner from "@/components/Inner.html" --><section>
        <h2>{pp.props.heading}</h2>
        <x-inner label="{pp.props.tabindex}"></x-inner>
        <script>const seen = [pp.props.contenteditable, pp.props.accesskey, pp.props.inputmode, pp.props.href];</script>
      </section>`,
    "src/app/index.html": `<!-- import Panel from "@/components/Panel.html" --><main>
        <script>const [heading, setHeading] = pp.state("First");</script>
        <button id="rename" onclick="setHeading('Second')">rename</button>
        <x-panel heading="{heading}" tabindex="0" contenteditable="true" accesskey="k" inputmode="numeric" href="/x"></x-panel>
        <template pp-for="row in [1, 2]">
          <x-panel key="{row}" heading="Row {row}" tabindex="{row}"></x-panel>
        </template>
      </main>`,
  };

  it("when it is mounted and when its props change", async () => {
    app.mount(files);
    await settle();
    const panels = $$("x-panel");
    expect(panels).toHaveLength(3);
    expect(panels[0].getAttributeNames()).toEqual([]);
    expect(panels.slice(1).map((panel) => panel.getAttributeNames().filter((name) => name !== "key"))).toEqual([[], []]);
    expect($$("x-inner").every((inner) => inner.getAttributeNames().length === 0)).toBe(true);
    expect(text("x-panel h2")).toBe("First");
    expect(text("x-panel em")).toBe("0");

    await click("#rename");
    expect(text("x-panel h2")).toBe("Second");
    expect($("x-panel").getAttributeNames()).toEqual([]);
    expect(app.console).toEqual([]);
  });
});
