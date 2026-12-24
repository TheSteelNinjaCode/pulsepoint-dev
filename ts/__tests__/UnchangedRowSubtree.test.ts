import { afterEach, describe, expect, it, vi } from "vitest";

import { Component } from "../Component.js";

import { createAppHarness } from "./fixtures/app-harness.js";

// A list of component rows: when one row changes, the others' props are
// unchanged, and so is everything below them. Their subtrees are not walked
// again — that walk cost every unchanged row its whole subtree on every
// render of the list.

const app = createAppHarness();

const flush = async () => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

describe("unchanged component rows", () => {
  afterEach(() => {
    app.teardown();
    vi.restoreAllMocks();
  });

  it("are not re-walked when another row changes", async () => {
    app.mount({
      "src/components/MetricCell.html": `<span>
        <script>const value = pp.props.value;</script>
        <b class="cell">{value}</b>
      </span>`,
      "src/components/MetricRow.html": `<!-- import MetricCell from "@/components/MetricCell.html" -->
      <div>
        <script>const row = pp.props.row;</script>
        <x-metric-cell value="{row.value}"></x-metric-cell>
      </div>`,
      "src/app/index.html": `<!-- import MetricRow from "@/components/MetricRow.html" -->
      <div>
        <script>
          const [rows, setRows] = pp.state(
            Array.from({ length: 50 }, (_, id) => ({ id, value: id })),
          );
          function bumpFirst() {
            setRows((prev) => {
              const next = prev.slice();
              next[0] = { ...next[0], value: next[0].value + 100 };
              return next;
            });
          }
        </script>
        <button id="bump" onclick="bumpFirst()">bump</button>
        <template pp-for="row in rows">
          <x-metric-row key="{row.id}" row="{row}"></x-metric-row>
        </template>
      </div>`,
    });
    await flush();
    expect(document.querySelectorAll(".cell")).toHaveLength(50);

    const walks = vi.spyOn(Component.prototype as any, "syncChildComponents");
    (document.getElementById("bump") as HTMLElement).click();
    await flush();

    expect(document.querySelector(".cell")?.textContent).toBe("100");
    // The board's own walk and the changed row's; never one per row.
    expect(walks.mock.calls.length).toBeLessThan(5);
  });
});
