import { afterEach, describe, expect, it } from "vitest";

import { $$, click, createAppHarness, settle } from "./fixtures/app-harness.js";

// `{...object}` on an element in a `pp-for` row spreads that row's object,
// as it does outside a loop: the spread leaves one attribute per key and
// nothing of its own.

const app = createAppHarness();

afterEach(() => app.teardown());

describe("a spread in a loop row", () => {
  it("writes each row's attributes", async () => {
    app.mount({
      "src/app/index.html": `<section>
        <ul>
          <template pp-for="link in links">
            <li key="{link.id}"><a class="row-link" {...link.attrs}>{link.label}</a></li>
          </template>
        </ul>
        <button id="more" onclick="setLinks([...links, { id: 3, label: 'c', attrs: { href: '/c' } }])">+</button>
        <script>const [links, setLinks] = pp.state([
          { id: 1, label: "a", attrs: { href: "/a", title: "first" } },
          { id: 2, label: "b", attrs: { href: "/b" } },
        ]);</script>
      </section>`,
    });
    await settle();

    const links = () => $$<HTMLAnchorElement>(".row-link");
    expect(links().map((a) => a.getAttribute("href"))).toEqual(["/a", "/b"]);
    expect(links()[0].getAttribute("title")).toBe("first");
    expect(links().some((a) => a.getAttributeNames().some((name) => name.includes("...") || name.startsWith("pp-")))).toBe(false);

    await click("#more");
    expect(links().map((a) => a.getAttribute("href"))).toEqual([
      "/a",
      "/b",
      "/c",
    ]);
    expect(links().some((a) => a.getAttributeNames().some((name) => name.includes("...") || name.startsWith("pp-")))).toBe(false);
  });
});
