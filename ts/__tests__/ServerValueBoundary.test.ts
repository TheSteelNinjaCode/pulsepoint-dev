import { afterEach, describe, expect, it } from "vitest";

import { createAppHarness } from "./fixtures/app-harness.js";
// The contract both servers rely on when a server value lands inside a
// reactive block. A server's interpolation writes a value's
// braces as references, `&#123;`, the way an author writes a literal brace:
// it shows a brace and is never a binding. A value's own `&#123;` is written
// `&amp;#123;` and shows as that text. Each file below is the markup after the
// server wrote its values into it, so each case reads as served.

const PAYLOAD = "(globalThis.__ppServerValueRan = true)";

const app = createAppHarness();

const flush = async () => {
  for (let i = 0; i < 4; i++) await Promise.resolve();
};

describe("a server value inside a reactive block", () => {
  afterEach(() => {
    app.teardown();
    delete (globalThis as any).__ppServerValueRan;
  });

  it("renders brace references as text and never evaluates them", async () => {
    app.mount({
      "src/app/index.html": `
      <section>
        <p id="text">&#123;${PAYLOAD}&#125;</p>
        <p id="attr" title="&#123;${PAYLOAD}&#125;">{count}</p>
        <div id="data" data-config="&#123;&quot;a&quot;:1&#125;"></div>
        <p id="raised" title="&amp;#123;${PAYLOAD}&amp;#125;">&amp;#123;${PAYLOAD}&amp;#125;</p>
        <script>const [count] = pp.state(0);</script>
      </section>
    `,
    });
    await flush();

    expect((globalThis as any).__ppServerValueRan).toBeUndefined();
    expect(document.getElementById("text")?.textContent).toBe(`{${PAYLOAD}}`);
    expect(document.getElementById("attr")?.getAttribute("title")).toBe(
      `{${PAYLOAD}}`,
    );
    expect(document.getElementById("attr")?.textContent).toBe("0");
    // An escaped reference is the text of the reference, as written.
    expect(document.getElementById("raised")?.textContent).toBe(`&#123;${PAYLOAD}&#125;`);
    expect(document.getElementById("raised")?.getAttribute("title")).toBe(
      `&#123;${PAYLOAD}&#125;`,
    );
    // JSON a server wrote into a data attribute reads back as JSON.
    expect(
      JSON.parse(
        document.getElementById("data")?.getAttribute("data-config") ?? "",
      ),
    ).toEqual({ a: 1 });
  });

  // What a tag carries is a prop, which the component writes on its own
  // root: a value there must still show its braces, not the reference that
  // carried them, and it is never evaluated on the way.
  it("shows a value on a nested component's root as its text", async () => {
    app.mount({
      "src/components/Badge.html": `<span id="badge" title="{pp.props.title}"><b>{hover}</b><script>const [hover] = pp.state("h");</script></span>`,
      "src/app/index.html": `<!-- import Badge from "@/components/Badge.html" -->
      <section>
        <x-badge title="@&#123;admin&#125; &#123;${PAYLOAD}&#125;"></x-badge>
        <p>{count}</p>
        <script>const [count] = pp.state(0);</script>
      </section>
    `,
    });
    await flush();

    expect(document.getElementById("badge")?.getAttribute("title")).toBe(
      `@{admin} {${PAYLOAD}}`,
    );
    expect((globalThis as any).__ppServerValueRan).toBeUndefined();
  });

  // A top-level component — the page's own root — has no parent to resolve
  // its root: it does so itself.
  it("shows a value on a top-level component's root as its text", async () => {
    app.mount({
      "src/app/index.html": `
      <span id="chrome" title="&#123;origin&#125; @&#123;hovered&#125;"><b>{hovered ? "on" : "off"}</b><script>const [hovered] = pp.state(false);</script></span>
    `,
    });
    await flush();

    expect(document.getElementById("chrome")?.getAttribute("title")).toBe(
      "{origin} @{hovered}",
    );
    expect(document.querySelector("#chrome b")?.textContent).toBe("off");
  });

  it("evaluates a brace the server left bare, which is why servers escape it", async () => {
    app.mount({
      "src/app/index.html": `
      <section>
        <p id="text">{${PAYLOAD}}</p>
        <script>const ready = true;</script>
      </section>
    `,
    });
    await flush();

    expect((globalThis as any).__ppServerValueRan).toBe(true);
  });

  // Children written between component tags are the page's, and are rendered
  // again on every render that reaches them. A server value in them has to
  // stay text on those renders too, not only on the first: a bare name would
  // read the page's state and a binding's source would run that binding.
  it("keeps brace references in a tag's children as text across re-renders", async () => {
    app.mount({
      "src/components/Frame.html": `<div class="frame"><slot /></div>`,
      "src/app/index.html": `<!-- import Frame from "@/components/Frame.html" -->
      <section>
        <x-frame><span id="name">&#123;count&#125;</span><span id="source">&#123;"clicked " + count&#125;</span><span id="payload">&#123;${PAYLOAD}&#125;</span><b id="live">{count}</b></x-frame>
        <button id="inc" onclick="setCount(count + 1)">+</button>
        <p id="label">{"clicked " + count}</p>
        <script>const [count, setCount] = pp.state(0);</script>
      </section>
    `,
    });
    await flush();

    const text = (id: string) => document.getElementById(id)?.textContent;
    expect(text("live")).toBe("0");
    expect(text("name")).toBe("{count}");

    (document.getElementById("inc") as HTMLButtonElement).click();
    await flush();
    (document.getElementById("inc") as HTMLButtonElement).click();
    await flush();

    // The binding beside them did update, so the children were rendered again.
    expect(text("live")).toBe("2");
    expect(text("name")).toBe("{count}");
    expect(text("source")).toBe('{"clicked " + count}');
    expect(text("payload")).toBe(`{${PAYLOAD}}`);
    expect((globalThis as any).__ppServerValueRan).toBeUndefined();
  });
});
