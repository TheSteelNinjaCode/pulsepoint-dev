import { afterEach, describe, expect, it } from "vitest";

import { createAppHarness, settle } from "./fixtures/app-harness.js";

// A component is its element, so it follows the element where the DOM moves
// it: `moveBefore` keeps it as it is (`connectedMoveCallback`), and a move to
// another document keeps it running there (`adoptedCallback`).

const app = createAppHarness();

afterEach(() => app.teardown());

const ROWS = `<tr class="row"><td class="count">{count}</td><td><button class="inc" onclick="setCount(count + 1)">+</button></td></tr>
<tr class="note"><td colspan="2">note</td></tr>
<script>const [count, setCount] = pp.state(0);</script>`;

const PAGE = `<!-- import Rows from "@/components/Rows.html" -->
  <main><table><tbody id="body"><x-rows></x-rows></tbody></table></main>`;

describe("a component's element on the move", () => {
  it("says the browser need not tear it down on moveBefore", async () => {
    app.mount({ "src/components/Rows.html": ROWS, "src/app/index.html": PAGE });
    await settle();

    const Rows = customElements.get("x-rows")!;
    expect(typeof (Rows.prototype as { connectedMoveCallback?: unknown }).connectedMoveCallback).toBe("function");
  });

  it("keeps running in another document, which gets the rule that lays its tag out as its rows", async () => {
    app.mount({ "src/components/Rows.html": ROWS, "src/app/index.html": PAGE });
    await settle();

    const rows = document.querySelector("x-rows")!;
    (rows.querySelector(".inc") as HTMLButtonElement).click();
    await settle();
    expect(rows.querySelector(".count")!.textContent).toBe("1");

    const frame = document.createElement("iframe");
    document.body.append(frame);
    const other = frame.contentDocument!;
    other.body.innerHTML = `<table><tbody id="there"></tbody></table>`;
    other.getElementById("there")!.append(rows);
    await settle();

    expect(rows.ownerDocument).toBe(other);
    const rules = other.adoptedStyleSheets.flatMap((sheet) => Array.from(sheet.cssRules, (rule) => rule.cssText));
    expect(rules.some((rule) => rule.includes("x-rows") && rule.includes("display: contents"))).toBe(true);

    (rows.querySelector(".inc") as HTMLButtonElement).click();
    await settle();
    expect(rows.querySelector(".count")!.textContent).toBe("2");
    frame.remove();
  });
});
