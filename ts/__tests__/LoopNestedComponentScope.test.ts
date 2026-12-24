import { afterEach, describe, expect, it } from "vitest";

import { $$, createAppHarness, settle, texts } from "./fixtures/app-harness.js";

const app = createAppHarness();

afterEach(() => app.teardown());

/** The errors the runtime logged. */
const errors = () => app.console.filter((line) => line.startsWith("error: "));

const compact = (value: string | null | undefined) =>
  value?.replace(/\s+/g, " ").trim();

/**
 * A component's own markup must never be compiled in the surrounding loop's
 * scope. The server escapes braces in server-interpolated values (`{`/`}` ->
 * `&#123;`/`&#125;`) so a stored value like "{item.x}" stays inert text. That
 * guarantee was lost for a
 * script-less child component inside `pp-for`: its internals stayed exposed,
 * the loop baked them, and the child then re-compiled them in its own scope
 * where the loop variable is undefined.
 */
describe("nested component markup inside pp-for", () => {
  it("keeps a script-less child's escaped braces inert instead of evaluating them in loop scope", async () => {
    app.mount({
      "src/components/Probe.html": `<div class="probe">
        <span class="txt">&#123;row.name&#125;</span>
      </div>`,
      "src/app/index.html": `<!-- import Probe from "@/components/Probe.html" -->
      <section>
        <script>
          const rows = [{ id: "a", name: "alpha" }, { id: "b", name: "beta" }];
        </script>
        <div id="out">
          <template pp-for="row in rows">
            <x-probe key="{row.id}"></x-probe>
          </template>
        </div>
      </section>`,
    });
    await settle();

    // The loop must not have evaluated `row.name` on the child's behalf.
    expect(errors()).toEqual([]);

    expect(texts("#out .txt")).toEqual(["{row.name}", "{row.name}"]);
  });

  it("bakes loop variables into the root of a component with no script", async () => {
    app.mount({
      "src/components/Child.html": `<button class="ac">{pp.props.name}</button>`,
      "src/app/index.html": `<!-- import Child from "@/components/Child.html" -->
      <section>
        <script>
          const rows = [{ id: "a", name: "alpha" }, { id: "b", name: "beta" }];
        </script>
        <div id="out2">
          <template pp-for="row in rows">
            <x-child key="{row.id}" name="{row.name}"></x-child>
          </template>
        </div>
      </section>`,
    });
    await settle();

    expect(errors()).toEqual([]);
    expect(texts("#out2 .ac")).toEqual(["alpha", "beta"]);
  });

  it("leaves a scripted child's own pp-for to the child instead of compiling it in loop scope", async () => {
    // A row component that loops over data only its own script defines. The
    // outer loop must treat that inner pp-for as the child's markup: compiled in
    // the parent's scope, `letters` is undefined and the whole list throws.
    app.mount({
      "src/components/Card.html": `<article class="card">
        <h2 class="name">{label}</h2>
        <p class="code">
          <template pp-for="(letter, index) in letters">
            <span key="{index}">{letter}</span>
          </template>
        </p>
        <script>
          const label = pp.props.name;
          const letters = ["K", "7", "Q"];
        </script>
      </article>`,
      "src/app/index.html": `<!-- import Card from "@/components/Card.html" -->
      <section>
        <script>
          const rows = [{ id: "a", name: "alpha" }, { id: "b", name: "beta" }];
        </script>
        <div id="out3">
          <template pp-for="row in rows">
            <x-card key="{row.id}" name="{row.name}"></x-card>
          </template>
        </div>
      </section>`,
    });
    await settle();

    expect(errors()).toEqual([]);
    const cards = $$("#out3 .card");
    expect(cards.map((el) => compact(el.querySelector(".name")?.textContent))).toEqual([
      "alpha",
      "beta",
    ]);
    expect(cards.map((el) => compact(el.querySelector(".code")?.textContent))).toEqual([
      "K 7 Q",
      "K 7 Q",
    ]);
  });

  it("leaves a pp-for two boundaries deep to its own component", async () => {
    // Row -> dialog -> guide, as in a list of account cards whose link dialog
    // embeds an animated guide with its own step list.
    app.mount({
      "src/components/Guide.html": `<ol class="steps">
        <template pp-for="(step, index) in steps">
          <li key="{index}" aria-current="{index === current ? 'step' : 'false'}">{step}</li>
        </template>
        <script>
          const steps = ["one", "two", "three"];
          const [current] = pp.state(1);
        </script>
      </ol>`,
      "src/components/Dialog.html": `<!-- import Guide from "@/components/Guide.html" -->
      <div class="dialog" data-open="{isOpen}">
        <x-guide></x-guide>
        <script>
          const isOpen = !!pp.props.open;
        </script>
      </div>`,
      "src/components/Card.html": `<!-- import Dialog from "@/components/Dialog.html" -->
      <article class="card">
        <x-dialog open="{isOpen}"></x-dialog>
        <script>
          const isOpen = true;
        </script>
      </article>`,
      "src/app/index.html": `<!-- import Card from "@/components/Card.html" -->
      <section>
        <script>
          const rows = [{ id: "a" }, { id: "b" }];
        </script>
        <div id="out4">
          <template pp-for="row in rows">
            <x-card key="{row.id}"></x-card>
          </template>
        </div>
      </section>`,
    });
    await settle();

    expect(errors()).toEqual([]);
    const lists = $$("#out4 .steps");
    expect(lists).toHaveLength(2);
    for (const list of lists) {
      const items = Array.from(list.querySelectorAll("li"));
      expect(items.map((li) => compact(li.textContent))).toEqual(["one", "two", "three"]);
      expect(items.map((li) => li.getAttribute("aria-current"))).toEqual([
        "false",
        "step",
        "false",
      ]);
    }
  });
});
