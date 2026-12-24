import { afterEach, describe, expect, it } from "vitest";

import { observeBuilds } from "../MarkupTree.js";
import { createAppHarness, settle } from "./fixtures/app-harness.js";
import { comparingTrees } from "./fixtures/tree-compare.js";

/**
 * Markup is built from its tokens (`ts/MarkupTree.ts`): every element stands
 * where its author wrote it, as the HTML parser places it, and a tag of ours
 * also where the parser would move it. What only the parser's repairs make a
 * tree of is reported, never shown as the parser would have repaired it.
 */
const app = createAppHarness();
afterEach(() => app.teardown());

const refusals = () => app.console.filter((line) => line.includes("[PP-ERROR] Markup was not built"));

describe("markup the parser would repair", () => {
  it.each([
    ["a formatting element closed by the element around it", `<main><div><b>bold</div>after</main>`, "<b>"],
    ["an element of the author's in a table", `<main><table><div>moved</div><tr><td>cell</td></tr></table></main>`, "<div>"],
    ["text in a table", `<main><table>moved<tr><td>cell</td></tr></table></main>`, "Text"],
  ])("is reported and builds nothing: %s", async (_name, page, says) => {
    app.mount({ "src/app/index.html": page });
    await settle();

    expect(refusals()).toHaveLength(1);
    expect(refusals()[0]).toContain(says);
    expect(document.body.textContent).not.toContain("after");
    expect(document.body.textContent).not.toContain("moved");
  });
});

describe("markup the parser keeps in place", () => {
  it("builds as HTML does, its implied ends included", async () => {
    app.mount({
      "src/app/index.html": `<main><ul><li>one<li>two</ul><table><tr><td>a<td>b</table><p>p1<p>p2</main>`,
    });
    await settle();

    expect(refusals()).toEqual([]);
    expect(document.querySelectorAll("li")).toHaveLength(2);
    expect(document.querySelector("table > tbody > tr")!.children).toHaveLength(2);
    expect(Array.from(document.querySelectorAll("p"), (p) => p.textContent)).toEqual(["p1", "p2"]);
  });
});

describe("how often markup is built", () => {
  /** What the runtime builds while `files` mount, beside the harness comparing each file with the parser. */
  const buildsOf = async (files: Record<string, string>): Promise<string[]> => {
    const built: string[] = [];
    observeBuilds((markup) => {
      if (!comparingTrees()) built.push(markup);
    });
    try {
      app.mount(files);
      await settle();
    } finally {
      observeBuilds(null);
    }
    return built;
  };

  it("builds each definition once, whatever its tags, and plans a body from the tree it mounted", async () => {
    const built = await buildsOf({
      "src/app/index.html":
        `<!-- import Card from "@/components/Card.html" -->\n<main><x-card title="a"></x-card><x-card title="b"></x-card></main>`,
      "src/components/Card.html": `<article class="card"><h2>{pp.props.title}</h2></article>`,
    });

    expect(Array.from(document.querySelectorAll("h2"), (h) => h.textContent)).toEqual(["a", "b"]);
    // The page's definition and Card's, each once: every tag site resolves
    // a copy of the tree, and no body is built again to be planned.
    expect(built).toHaveLength(2);
  });

  it("builds children a tag passes once: they are held, planned and made from that tree", async () => {
    const built = await buildsOf({
      "src/app/index.html":
        `<!-- import Box from "@/components/Box.html" -->\n<main><x-box><p>{label}</p></x-box><script>const label = "held";</script></main>`,
      "src/components/Box.html": `<section class="box"><slot /></section>`,
    });

    expect(document.querySelector(".box p")!.textContent).toBe("held");
    expect(built.filter((markup) => markup.includes("{label}"))).toHaveLength(1);
  });

  it("builds a definition once with its <slot>s and what they hold, never with where the children go written in", async () => {
    const built = await buildsOf({
      "src/app/index.html":
        `<!-- import Box from "@/components/Box.html" -->\n<main><x-box><p>given</p></x-box><x-box></x-box></main>`,
      "src/components/Box.html": `<section class="box"><slot><em>own</em></slot></section>`,
    });

    expect(Array.from(document.querySelectorAll(".box"), (box) => box.textContent!.trim())).toEqual(["given", "own"]);
    expect(built.filter((markup) => markup.includes("pp-place"))).toEqual([]);
    // Box once, its `<slot>`'s own children with it, for both of its tags.
    expect(built.filter((markup) => markup.includes(`class="box"`))).toHaveLength(1);
    expect(built.filter((markup) => markup.includes("<em>"))).toHaveLength(1);
  });

  it("takes no mark from what an author writes: a pp-props attribute is a pp- attribute the renderer does not know", async () => {
    await buildsOf({
      "src/app/index.html":
        `<!-- import Box from "@/components/Box.html" -->\n<main><x-box><p>given</p></x-box></main>`,
      "src/components/Box.html": `<section class="box"><slot /><i pp-props="own_1 ">own</i></section>`,
    });

    // Never read as the runtime's mark for a tag site: reported as any
    // unknown `pp-` attribute is, and the body left empty.
    expect(app.console.some((line) => line.includes("[PP-ERROR] Component <x-box> (src/components/Box.html) was not rendered"))).toBe(true);
    expect(document.querySelector(".box")).toBeNull();
  });
});
