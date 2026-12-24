import { afterEach, describe, expect, it } from "vitest";

import { $$, click, createAppHarness, settle, texts } from "./fixtures/app-harness.js";

// A component's tag in a loop row, with what React passes it:
//   todos.map((todo) => <TodoRow key={todo.id} {...todo} onRemove={() => remove(todo.id)} />)
//   names.map((name) => <TableRow key={name} name={name} />)   // its root is a <tr>
// The rows render as nodes.

const app = createAppHarness();
afterEach(() => app.teardown());

const quiet = () => expect(app.console).toEqual([]);

describe("a component's tag in a loop row", () => {
  it("takes a callback prop that reads the row, and spread props", async () => {
    app.mount({
      "src/components/Row.html": `<li class="row">{pp.props.label}<button class="rm" onclick="pp.props.onRemove()">x</button></li>`,
      "src/app/index.html": `<!-- import Row from "@/components/Row.html" -->
        <main><ul><template pp-for="todo in todos"><x-row key="{todo.id}" {...todo} on-remove="{() => setTodos(todos.filter((t) => t.id !== todo.id))}"></x-row></template></ul>
        <script>const [todos, setTodos] = pp.state([{ id: 1, label: "one" }, { id: 2, label: "two" }, { id: 3, label: "three" }]);</script></main>`,
    });
    await settle();
    expect(texts(".row")).toEqual(["onex", "twox", "threex"]);
    const [one, , three] = $$(".row");
    await click(".rm", 1);
    expect(texts(".row")).toEqual(["onex", "threex"]);
    expect($$(".row")).toEqual([one, three]);
    expect(app.stringRendered).toEqual([]);
    quiet();
  });

  it("renders a component whose root the parser places itself, with its own attributes", async () => {
    app.mount({
      "src/components/TableRow.html": `<tr class="tr" data-kind="row"><td class="name">{pp.props.name}</td><td><button class="t" onclick="setOn(!on)">{on ? "on" : "off"}</button></td><script>const [on, setOn] = pp.state(false);</script></tr>`,
      "src/app/index.html": `<!-- import TableRow from "@/components/TableRow.html" -->
        <main><table><tbody id="tb"><template pp-for="name in names"><x-table-row key="{name}" name="{name}"></x-table-row></template></tbody></table>
        <button id="rev" onclick="setNames([...names].reverse())">rev</button>
        <script>const [names, setNames] = pp.state(["a", "b", "c"]);</script></main>`,
    });
    await settle();
    expect($$("#tb > tr").map((tr) => tr.className + "/" + tr.dataset.kind)).toEqual(["tr/row", "tr/row", "tr/row"]);
    await click(".t", 0);
    const rows = $$("#tb > tr");
    await click("#rev");
    expect(texts(".name")).toEqual(["c", "b", "a"]);
    expect(texts(".t")).toEqual(["off", "off", "on"]);
    expect($$("#tb > tr")).toEqual([...rows].reverse());
    expect(app.stringRendered).toEqual([]);
    quiet();
  });
});
