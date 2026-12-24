import { afterEach, describe, expect, it } from "vitest";

import { $, click, createAppHarness, settle } from "./fixtures/app-harness.js";

// A binding inside a focused `contenteditable` rewrites the text the caret
// sits in. Like an input's, the selection is kept across the render — as text
// offsets, since the text nodes themselves are replaced.

const app = createAppHarness();

afterEach(() => app.teardown());

describe("a focused contenteditable across a render", () => {
  it("keeps the caret where it was when the bound text changes", async () => {
    app.mount({
      "src/app/index.html": `<div>
        <script>
          const [text, setText] = pp.state("hello world");
          function remote() { setText("hello brave world"); }
        </script>
        <div id="editable" contenteditable="true">{text}</div>
        <button id="remote" onclick="remote()">remote</button>
      </div>`,
    });
    await settle();

    const editable = $("#editable");
    editable.focus();
    const range = document.createRange();
    range.setStart(editable.firstChild!, 5);
    range.collapse(true);
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(range);

    await click("#remote");

    expect(editable.textContent).toBe("hello brave world");
    const after = document.getSelection()!.getRangeAt(0);
    expect(editable.contains(after.startContainer)).toBe(true);
    expect(after.startOffset).toBe(5);
    expect(after.collapsed).toBe(true);
  });
});
