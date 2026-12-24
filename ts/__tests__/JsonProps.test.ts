import { afterEach, describe, expect, it } from "vitest";

import { click, createAppHarness, settle, texts } from "./fixtures/app-harness.js";

// A server writes a typed prop on a tag it repeats as JSON: `{3}`,
// `{[{&quot;id&quot;:1}]}`. No file wrote that code, so no registry holds
// it; the runtime reads it as the value it is (`jsonValue` in ClientCode).
// Served as written, the registry is empty and this is the path that runs.

const app = createAppHarness();

afterEach(() => app.teardown());

describe("a JSON prop a server wrote", () => {
  it("reaches the component as the value, at every tag that repeats it", async () => {
    app.mount({
      "src/components/Rows.html": `<ul class="rows">
        <template pp-for="row in pp.props.rows">
          <li key="{row.id}">{row.label} {pp.props.count + row.id}</li>
        </template>
      </ul>`,
      "src/app/index.html": `<!-- import Rows from "@/components/Rows.html" -->
        <main>
          <x-rows count="{10}" rows="{[{&quot;id&quot;:1,&quot;label&quot;:&quot;a {b}&quot;},{&quot;id&quot;:2,&quot;label&quot;:&quot;c&quot;}]}"></x-rows>
          <x-rows count="{20}" rows="{[{&quot;id&quot;:1,&quot;label&quot;:&quot;a {b}&quot;},{&quot;id&quot;:2,&quot;label&quot;:&quot;c&quot;}]}"></x-rows>
        </main>`,
    });
    await settle();

    expect(texts(".rows li")).toEqual(["a {b} 11", "c 12", "a {b} 21", "c 22"]);
    expect(app.console).toEqual([]);
  });

  it("keeps one value across the writer's renders, so the component is not re-rendered for it", async () => {
    app.mount({
      "src/components/Seen.html": `<p class="seen">
        <script>
          const renders = pp.ref(0);
          renders.current += 1;
          const same = pp.ref(true);
          const last = pp.ref(pp.props.rows);
          if (last.current !== pp.props.rows) same.current = false;
        </script>
        {pp.props.rows.length} {String(same.current)} {renders.current}
      </p>`,
      "src/app/index.html": `<!-- import Seen from "@/components/Seen.html" -->
        <main>
          <script>const [tick, setTick] = pp.state(0);</script>
          <button id="bump" onclick="setTick(tick + 1)">{tick}</button>
          <x-seen rows="{[1,2,3]}"></x-seen>
        </main>`,
    });
    await settle();
    click("#bump");
    await settle();

    expect(texts(".seen")).toEqual(["3 true 1"]);
  });

  it("reads an object written in parentheses as the value, so its braces are no template block", async () => {
    app.mount({
      "src/components/Card.html": `<p class="card"><script>const frozen = Object.isFrozen(pp.props.card);</script>{pp.props.card.title} {String(frozen)}</p>`,
      "src/app/index.html": `<!-- import Card from "@/components/Card.html" -->
        <main><x-card card="{({&quot;id&quot;:1,&quot;title&quot;:&quot;a {b}&quot;})}"></x-card></main>`,
    });
    await settle();

    expect(texts(".card")).toEqual(["a {b} true"]);
    expect(app.console).toEqual([]);
  });
});
