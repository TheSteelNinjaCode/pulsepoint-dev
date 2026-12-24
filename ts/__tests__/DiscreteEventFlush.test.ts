import { afterEach, describe, expect, it } from "vitest";

import { $, $$, createAppHarness, settle, text } from "./fixtures/app-harness.js";

// A discrete event reads the state every earlier event produced, as in React,
// even when both land in one task: `input` then a submit, with no await
// between, sees the typed value.

const app = createAppHarness();

afterEach(() => app.teardown());

describe("a discrete event in the same task as an input", () => {
  it("reads the state the input set", async () => {
    // The form is the page's own root, and its handler the page's own.
    app.mount({
      "src/app/index.html": `<form onsubmit="send(event)">
        <script>
          const [draft, setDraft] = pp.state("");
          const [sent, setSent] = pp.state("nothing");
          function edit(event) { setDraft(event.target.value); }
          function send(event) { event.preventDefault(); setSent(draft); }
        </script>
        <input id="draft" value="{draft}" oninput="edit(event)" />
        <button id="send" type="submit">Send</button>
        <p id="sent">{sent}</p>
      </form>`,
    });
    await settle();

    const input = $<HTMLInputElement>("#draft");
    input.value = "hello";
    input.dispatchEvent(new InputEvent("input", { bubbles: true }));
    $<HTMLFormElement>("form").requestSubmit();
    await settle();

    expect(text("#sent")).toBe("hello");
  });

  it("drops a click on a row the flushed input render removed", async () => {
    app.mount({
      "src/app/index.html": `<section>
        <script>
          const [query, setQuery] = pp.state("");
          const [picked, setPicked] = pp.state("none");
          const rows = [{ id: "apple" }, { id: "banana" }];
          function edit(event) { setQuery(event.target.value); }
        </script>
        <input id="filter" value="{query}" oninput="edit(event)" />
        <ul>
          <template pp-for="row in rows.filter((r) => r.id.includes(query))">
            <li key="{row.id}" class="row" onclick="setPicked(row.id)">{row.id}</li>
          </template>
        </ul>
        <p id="picked">{picked}</p>
      </section>`,
    });
    await settle();

    const banana = $$("li.row").find((li) => li.textContent === "banana") as HTMLElement;
    expect(banana).toBeDefined();
    const loggedBefore = app.console.length;

    const input = $<HTMLInputElement>("#filter");
    input.value = "app";
    input.dispatchEvent(new InputEvent("input", { bubbles: true }));
    banana.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await settle();

    const errors = app.console.slice(loggedBefore).filter((line) => line.startsWith("error: "));

    expect(banana.isConnected).toBe(false);
    expect(errors).toEqual([]);
    expect(text("#picked")).toBe("none");
  });
});
