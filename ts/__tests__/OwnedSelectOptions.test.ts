import { afterEach, describe, expect, it } from "vitest";

import { createAppHarness } from "./fixtures/app-harness.js";

// A select component, `<x-select value="{filter}">`, with options written
// between its tags: the component's root is the `<select>`, its `value`
// binding reads the page's state through a prop, and the options arrive as
// the page's children, some of them from a `pp-for`.
//
// Field report: on first load the select showed its LAST looped option while
// the state still read the first.

const app = createAppHarness();

const flush = async () => {
  for (let i = 0; i < 4; i++) await Promise.resolve();
};

// The item's root carries no binding: an `<option>` is the component's
// element only when nothing on it is bound (no wrapper can live in a
// `<select>`).
const components = {
  "src/components/Select.html": `<select data-slot="select" name="{pp.props.name}" value="{pp.props.value}" onchange="pp.props.onchange?.(event)"><slot /></select>`,
  "src/components/SelectItem.html": `<option data-slot="select-item" value="all"><slot /></option>`,
};

const page = (options: string, extra = "") => `<!-- import Select from "@/components/Select.html" -->
  <!-- import SelectItem from "@/components/SelectItem.html" -->
  <section>
    <x-select name="type_filter" value="{filter}" onchange="{(event) => setFilter(event.target.value)}">${options}</x-select>
    <p id="state">{filter}</p>
    ${extra}
    <script>
      const [options, setOptions] = pp.state([
        { id: "info", label: "Info" },
        { id: "success", label: "Success" },
        { id: "warning", label: "Warning" },
        { id: "error", label: "Error" },
      ]);
      const [filter, setFilter] = pp.state("all");
      function more() {
        setOptions([{ id: "debug", label: "Debug" }, ...options]);
      }
    </script>
  </section>
`;

const LOOPED = `<x-select-item>All types</x-select-item><template pp-for="option in options"><option key="{option.id}" value="{option.id}">{option.label}</option></template>`;

describe("a bound select whose options are the page's children", () => {
  afterEach(() => app.teardown());

  it("shows the bound value once looped options exist, and after they change", async () => {
    app.mount({
      ...components,
      "src/app/index.html": page(LOOPED, `<button id="more" onclick="more()">More</button>`),
    });
    await flush();

    const select = document.querySelector("select") as HTMLSelectElement;
    expect(select.options.length).toBe(5);
    expect(document.getElementById("state")?.textContent).toBe("all");
    expect(select.value).toBe("all");
    expect(select.selectedIndex).toBe(0);

    (document.getElementById("more") as HTMLButtonElement).click();
    await flush();

    expect(select.options.length).toBe(6);
    expect(select.value).toBe("all");
  });

  it("shows a bound value that names a looped option", async () => {
    app.mount({
      ...components,
      "src/app/index.html": page(LOOPED).replace('pp.state("all")', 'pp.state("success")'),
    });
    await flush();

    const select = document.querySelector("select") as HTMLSelectElement;
    expect(select.value).toBe("success");
  });
});
