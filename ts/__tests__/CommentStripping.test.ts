import { afterEach, describe, expect, it } from "vitest";
import { createAppHarness, settle, text } from "./fixtures/app-harness.js";

// An author's comment is no part of what a component renders: it is left out
// as the definition is prepared, also beside a tag and in a loop row.

describe("mounted components with authored comments", () => {
  const app = createAppHarness();
  afterEach(() => app.teardown());

  it("renders a keyed loop whose child component carries an apostrophe comment", async () => {
    app.mount({
      "src/components/Card.html": `<div class="card"><!-- the span's height comes from the row --><span class="card-title">{title}</span><script>const title = pp.props.title;</script></div>`,
      "src/app/index.html": `<!-- import Card from "@/components/Card.html" -->
        <main><template pp-for="msg in messages"><div key="{msg.id}" class="row"><p>{msg.text}</p><x-card title="{msg.text}"></x-card></div></template>
        <script>const [messages] = pp.state([{ id: "a", text: "one" }]);</script></main>`,
    });
    await settle();
    expect(document.body.textContent).not.toContain("__pp_");
    expect(text(".row p")).toBe("one");
    expect(text(".card-title")).toBe("one");
    expect(app.console).toEqual([]);
  });

  it("renders a component carrying an apostrophe comment beside the page's own binding", async () => {
    app.mount({
      "src/components/Card.html": `<div class="card"><!-- the span's height comes from the row --><span class="card-title">{title}</span><script>const title = pp.props.title;</script></div>`,
      "src/app/index.html": `<!-- import Card from "@/components/Card.html" -->
        <main><p id="head">{heading}</p><x-card title="one"></x-card>
        <script>const [heading] = pp.state("hello");</script></main>`,
    });
    await settle();
    expect(text("#head")).toBe("hello");
    expect(text(".card-title")).toBe("one");
    expect(app.console).toEqual([]);
  });
});
