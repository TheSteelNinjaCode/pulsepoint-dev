import { afterEach, describe, expect, it } from "vitest";

import { $$, click, createAppHarness, settle, texts } from "./fixtures/app-harness.js";

// A loop inside a row, as React writes a map inside a map:
//   rows.map((row) => <tr key={row.id}>{row.cells.map((cell) => <td key={cell}>{cell}</td>)}</tr>)
// Each row renders its own loop as nodes, in the row's scope.

const app = createAppHarness();
afterEach(() => app.teardown());

const quiet = () => expect(app.console).toEqual([]);

const grid = (body: string) => ({
  "src/app/index.html": `<main>${body}
    <button id="rev" onclick="setRows([...rows].reverse())">rev</button>
    <button id="cell" onclick="setRows(rows.map((row) => row.id === 1 ? { ...row, cells: [...row.cells, 'x'] } : row))">cell</button>
    <button id="flip" onclick="setRows(rows.map((row) => ({ ...row, cells: [...row.cells].reverse() })))">flip</button>
    <button id="tone" onclick="setTone(tone + '!')">tone</button>
    <p id="picked">{picked}</p>
    <script>
      const [rows, setRows] = pp.state([
        { id: 1, name: "one", cells: ["a", "b"] },
        { id: 2, name: "two", cells: ["c"] },
      ]);
      const [tone, setTone] = pp.state("t");
      const [picked, setPicked] = pp.state("");
    </script></main>`,
});

const table = `<table><tbody id="t"><template pp-for="row in rows">
  <tr key="{row.id}"><th>{row.name}</th><template pp-for="cell in row.cells"><td key="{cell}">{cell}{tone}</td></template><td class="end">{row.cells.length}</td></tr>
</template></tbody></table>`;

const cells = () => $$("#t tr").map((tr) => [...tr.children].map((el) => el.textContent));

describe("a loop inside a row", () => {
  it("renders a table of rows and cells as nodes", async () => {
    app.mount(grid(table));
    await settle();
    expect(cells()).toEqual([["one", "at", "bt", "2"], ["two", "ct", "1"]]);
    expect(app.stringRendered).toEqual([]);
    quiet();
  });

  it("adds a cell to one row, keeping that row and its other cells", async () => {
    app.mount(grid(table));
    await settle();
    const [first] = $$("#t tr");
    const a = first.children[1];
    await click("#cell");
    expect(cells()).toEqual([["one", "at", "bt", "xt", "3"], ["two", "ct", "1"]]);
    expect($$("#t tr")[0]).toBe(first);
    expect(first.children[1]).toBe(a);
    expect(app.stringRendered).toEqual([]);
    quiet();
  });

  it("reorders the cells inside each row and the rows themselves, keeping every element", async () => {
    app.mount(grid(table));
    await settle();
    const [one, two] = $$("#t tr");
    const [a, b] = [...one.querySelectorAll("td")].slice(0, 2);
    await click("#flip");
    expect(cells()).toEqual([["one", "bt", "at", "2"], ["two", "ct", "1"]]);
    expect([...one.querySelectorAll("td")].slice(0, 2)).toEqual([b, a]);
    await click("#rev");
    expect($$("#t tr")).toEqual([two, one]);
    expect(app.stringRendered).toEqual([]);
    quiet();
  });

  it("writes the page's state into every inner row, and the row's values beside the loop", async () => {
    app.mount(grid(table));
    await settle();
    await click("#tone");
    expect(cells()).toEqual([["one", "at!", "bt!", "2"], ["two", "ct!", "1"]]);
    await click("#cell");
    expect(texts(".end")).toEqual(["3", "1"]);
    quiet();
  });

  it("runs a handler in an inner row with both rows' variables", async () => {
    app.mount(
      grid(`<ul id="t"><template pp-for="row in rows"><li key="{row.id}">{row.name}:
        <template pp-for="(cell, i) in row.cells"><button class="pick" onclick="setPicked(row.name + '/' + cell + i)">{cell}</button></template>
      </li></template></ul>`),
    );
    await settle();
    await click("#rev");
    ($$(".pick")[0] as HTMLButtonElement).click();
    await settle();
    expect(texts("#picked")).toEqual(["two/c0"]);
    await click("#rev");
    ($$(".pick")[1] as HTMLButtonElement).click();
    await settle();
    expect(texts("#picked")).toEqual(["one/b1"]);
    expect(app.stringRendered).toEqual([]);
    quiet();
  });

  it("renders a component's tag in an inner row with its props", async () => {
    app.mount({
      ...grid(`<ul id="t"><template pp-for="row in rows"><li key="{row.id}"><template pp-for="cell in row.cells"><x-chip key="{cell}" label="{row.name + cell}"></x-chip></template></li></template></ul>`),
      "src/app/index.html": grid(
        `<ul id="t"><template pp-for="row in rows"><li key="{row.id}"><template pp-for="cell in row.cells"><x-chip key="{cell}" label="{row.name + cell}"></x-chip></template></li></template></ul>`,
      )["src/app/index.html"].replace("<main>", `<!-- import Chip from "@/components/Chip.html" --><main>`),
      "src/components/Chip.html": `<b class="chip">{pp.props.label}</b>`,
    });
    await settle();
    expect(texts(".chip")).toEqual(["onea", "oneb", "twoc"]);
    await click("#cell");
    await click("#rev");
    expect(texts(".chip")).toEqual(["twoc", "onea", "oneb", "onex"]);
    expect(app.stringRendered).toEqual([]);
    quiet();
  });

  it("renders three levels deep", async () => {
    app.mount({
      "src/app/index.html": `<main><div id="t"><template pp-for="a in tree"><section key="{a.n}"><template pp-for="b in a.kids"><p key="{b.n}"><template pp-for="c in b.kids"><i key="{c}">{a.n}{b.n}{c}</i></template></p></template></section></template></div>
        <button id="grow" onclick="setTree([...tree, { n: 'z', kids: [{ n: 'y', kids: [1] }] }])">grow</button>
        <script>const [tree, setTree] = pp.state([{ n: "a", kids: [{ n: "b", kids: [1, 2] }, { n: "c", kids: [3] }] }]);</script></main>`,
    });
    await settle();
    expect(texts("#t i")).toEqual(["ab1", "ab2", "ac3"]);
    await click("#grow");
    expect(texts("#t i")).toEqual(["ab1", "ab2", "ac3", "zy1"]);
    expect(app.stringRendered).toEqual([]);
    quiet();
  });
});
