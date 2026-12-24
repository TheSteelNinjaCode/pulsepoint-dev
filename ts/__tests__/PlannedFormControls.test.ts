import { afterEach, describe, expect, it, vi } from "vitest";
import { planMarkup } from "./fixtures/stage.js";

import { Component } from "../Component.js";
import { $, $$, click, createAppHarness, settle, text, type } from "./fixtures/app-harness.js";

// A form control's state is a property, not an attribute: `input.value`,
// `input.checked`, `select.value` are what the browser shows. A body whose
// controls are bound renders as nodes and writes those properties, as React
// does for `<input value={…}>`, `checked`, `defaultValue` and
// `defaultChecked`: no string is compiled, parsed or morphed, and nothing is
// written on the control but what its author wrote.

const app = createAppHarness();

afterEach(() => {
  app.teardown();
  vi.restoreAllMocks();
});

const quiet = () => expect(app.console).toEqual([]);

/** Watches the string pipeline: a template compiled, or a render parsed and morphed. */
function stringPipeline() {
  const compile = vi.spyOn(Component.prototype as unknown as { reportUnrendered: (source?: string) => void }, "reportUnrendered");
  const morph = vi.spyOn(Component.prototype as unknown as { reportUnrendered: (html: string) => void }, "reportUnrendered");
  return () => compile.mock.calls.length + morph.mock.calls.length;
}

/** Every attribute on the page's controls, as written on the live elements. */
const controlAttributes = () =>
  $$("input, textarea, select").map((el) => `${el.localName}: ${el.getAttributeNames().join(" ")}`);

const page = (imports: string[], body: string) =>
  imports.map((name) => `<!-- import ${name} from "@/components/${name}.html" -->`).join("\n") + `\n<main>${body}</main>`;

describe("controlled form controls in a planned body", () => {
  it("renders a todo row's checkbox and text field as nodes", async () => {
    // function TodoItem({ done, text, onToggle }) {
    //   const [draft, setDraft] = useState(text);
    //   return <li><input type="checkbox" checked={done} onChange={onToggle} />
    //     <input value={draft} onInput={(e) => setDraft(e.target.value)} /><span>{draft}</span></li>
    // }
    const pipeline = stringPipeline();
    app.mount({
      "src/components/TodoItem.html": `<li class="todo">
        <input type="checkbox" class="done" checked="{pp.props.done}" onchange="pp.props.onToggle()" />
        <input type="text" class="edit" value="{draft}" oninput="setDraft(event.target.value)" />
        <span class="draft">{draft}</span>
        <script>const [draft, setDraft] = pp.state(pp.props.text);</script>
      </li>`,
      "src/app/index.html": page(
        ["TodoItem"],
        `<ul><x-todo-item done="{done}" text="milk" on-toggle="{() => setDone(!done)}"></x-todo-item></ul>
        <output id="o">{String(done)}</output>
        <script>const [done, setDone] = pp.state(false);</script>`,
      ),
    });
    const box = $<HTMLInputElement>(".done");
    const field = $<HTMLInputElement>(".edit");
    expect([box.checked, field.value]).toEqual([false, "milk"]);

    await click(".done");
    expect(text("#o")).toBe("true");
    expect(box.checked).toBe(true);

    await type(".edit", "oat milk");
    expect(text(".draft")).toBe("oat milk");
    expect(field.value).toBe("oat milk");

    expect($(".done")).toBe(box);
    expect($(".edit")).toBe(field);
    expect(controlAttributes()).toEqual(["input: type class", "input: type class"]);
    expect(pipeline()).toBe(0);
    quiet();
  });

  it("shows the state again after the user moves a control and the state does not follow", async () => {
    // <input type="checkbox" checked={on} readOnly /> stays as `on` says, whatever is clicked.
    app.mount({
      "src/app/index.html": `<main>
        <input type="checkbox" class="ck" checked="{on}" />
        <input type="radio" class="rd" name="r" checked="{on}" />
        <input class="tx" value="{name}" />
        <button id="b" onclick="setCount(count + 1)">{count}</button>
        <script>const [on] = pp.state(true); const [name] = pp.state("ada"); const [count, setCount] = pp.state(0);</script>
      </main>`,
    });
    const ck = $<HTMLInputElement>(".ck");
    const rd = $<HTMLInputElement>(".rd");
    const tx = $<HTMLInputElement>(".tx");
    ck.checked = false;
    rd.checked = false;
    tx.value = "bob";

    await click("#b");
    expect([ck.checked, rd.checked, tx.value]).toEqual([true, true, "ada"]);
    quiet();
  });

  it("writes a select's value, a textarea's value, and keeps the caret of the field the user is in", async () => {
    const pipeline = stringPipeline();
    app.mount({
      "src/app/index.html": `<main>
        <select class="sel" value="{fruit}" onchange="setFruit(event.target.value)">
          <option value="apple">Apple</option><option value="pear">Pear</option><option value="{last}">{last}</option>
        </select>
        <textarea class="ta" value="{note}" oninput="setNote(event.target.value)"></textarea>
        <input class="tx" value="{word}" />
        <button id="b" onclick="setFruit('plum'); setNote(note + '!'); setWord(word + 'c')">b</button>
        <output id="o">{fruit}/{note}</output>
        <script>
          const [fruit, setFruit] = pp.state("pear");
          const [note, setNote] = pp.state("hi");
          const [word, setWord] = pp.state("ab");
          const last = "plum";
        </script>
      </main>`,
    });
    const select = $<HTMLSelectElement>(".sel");
    const area = $<HTMLTextAreaElement>(".ta");
    const tx = $<HTMLInputElement>(".tx");
    expect([select.value, area.value, tx.value]).toEqual(["pear", "hi", "ab"]);

    select.value = "apple";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    expect(text("#o")).toBe("apple/hi");

    tx.focus();
    tx.setSelectionRange(1, 1);
    await click("#b");
    expect([select.value, area.value, tx.value]).toEqual(["plum", "hi!", "abc"]);
    expect(document.activeElement).toBe(tx);
    expect([tx.selectionStart, tx.selectionEnd]).toEqual([1, 1]);

    expect(controlAttributes()).toEqual(["select: class", "textarea: class", "input: class"]);
    expect(pipeline()).toBe(0);
    quiet();
  });

  it("controls the inputs of a list's rows", async () => {
    const pipeline = stringPipeline();
    app.mount({
      "src/app/index.html": `<main><ul><template pp-for="item in items">
        <li key="{item.id}"><input type="checkbox" class="ck" checked="{item.done}" onchange="toggle(item.id)" /><input class="tx" value="{item.text}" /></li>
      </template></ul>
      <button id="all" onclick="setItems(items.map((i) => ({ ...i, done: true })))">all</button>
      <script>
        const [items, setItems] = pp.state([{ id: 1, text: "a", done: false }, { id: 2, text: "b", done: true }]);
        const toggle = (id) => setItems(items.map((i) => (i.id === id ? { ...i, done: !i.done } : i)));
      </script></main>`,
    });
    expect($$<HTMLInputElement>(".ck").map((el) => el.checked)).toEqual([false, true]);
    expect($$<HTMLInputElement>(".tx").map((el) => el.value)).toEqual(["a", "b"]);

    await click(".ck", 1);
    expect($$<HTMLInputElement>(".ck").map((el) => el.checked)).toEqual([false, false]);
    await click("#all");
    expect($$<HTMLInputElement>(".ck").map((el) => el.checked)).toEqual([true, true]);
    expect(controlAttributes()).toEqual(["input: type class", "input: class", "input: type class", "input: class"]);
    expect(pipeline()).toBe(0);
    quiet();
  });
});

describe("a control's default in a planned body", () => {
  it("is HTML's own: a plain value, checked, text or selected option, in the body and in a loop's rows", async () => {
    const pipeline = stringPipeline();
    app.mount({
      "src/app/index.html": `<main><form id="f">
        <input class="tx" value="draft" />
        <input type="checkbox" class="ck" checked />
        <textarea class="ta">notes</textarea>
        <select class="sel"><option value="a">A</option><option value="b" selected>B</option></select>
        <template pp-for="row in rows"><input class="row" key="{row}" value="none" /></template>
      </form>
      <button id="b" onclick="setRows([...rows, 'c'])">b</button>
      <script>const [rows, setRows] = pp.state(["a", "b"]);</script></main>`,
    });
    const values = () => [
      $<HTMLInputElement>(".tx").value,
      $<HTMLInputElement>(".ck").checked,
      $<HTMLTextAreaElement>(".ta").value,
      $<HTMLSelectElement>(".sel").value,
      ...$$<HTMLInputElement>(".row").map((input) => input.value),
    ];
    expect(values()).toEqual(["draft", true, "notes", "b", "none", "none"]);

    $<HTMLInputElement>(".tx").value = "typed";
    $<HTMLInputElement>(".ck").checked = false;
    $$<HTMLInputElement>(".row")[0].value = "typed";
    // A later render leaves a control no binding writes to the user.
    await click("#b");
    expect(values()).toEqual(["typed", false, "notes", "b", "typed", "none", "none"]);

    $<HTMLFormElement>("#f").reset();
    expect(values()).toEqual(["draft", true, "notes", "b", "none", "none", "none"]);
    expect(pipeline()).toBe(0);
    expect(app.stringRendered).toEqual([]);
    quiet();
  });

  it.each([
    ["defaultvalue", `<input defaultvalue="{v}">`, `write value="…" (HTML's own default) or value="{x}"`],
    ["defaultchecked", `<input type="checkbox" defaultchecked="{true}">`, `write checked (HTML's own default) or checked="{x}"`],
  ])("%s is refused and says what to write instead, once", async (name, markup, instead) => {
    app.mount({
      "src/app/index.html": `<main><form>${markup}${markup}</form><script>const v = "Ada";</script></main>`,
    });
    await settle();
    expect(app.console.filter((line) => line.includes(`[PP-ERROR] Component <pulse-route-0> (src/app/index.html) was not rendered: its markup holds a ${name} attribute: ${instead}.`))).toHaveLength(1);
  });
});

describe("form controls whose options or text the plan writes", () => {
  it("controls a select whose options a loop writes, once they are there", async () => {
    app.mount({
      "src/app/index.html": `<main>
        <select class="sel" value="{fruit}" onchange="setFruit(event.target.value)">
          <template pp-for="name in names"><option key="{name}" value="{name}">{name}</option></template>
        </select>
        <button id="b" onclick="setFruit('c')">b</button>
        <button id="d" onclick="setNames([...names, 'd']); setFruit('d')">d</button>
        <script>const [names, setNames] = pp.state(["a", "b", "c"]); const [fruit, setFruit] = pp.state("b");</script>
      </main>`,
    });
    expect($<HTMLSelectElement>(".sel").value).toBe("b");
    await click("#b");
    expect($<HTMLSelectElement>(".sel").value).toBe("c");
    // A value naming an option made in the same render.
    await click("#d");
    expect($<HTMLSelectElement>(".sel").value).toBe("d");
    expect(app.stringRendered).toEqual([]);
    quiet();
  });

  it("controls a select whose options are the children a tag passes", async () => {
    app.mount({
      "src/components/Picker.html": `<label class="picker"><select value="{pp.props.value}" onchange="pp.props.onPick(event.target.value)"><slot /></select></label>`,
      "src/app/index.html": `<!-- import Picker from "@/components/Picker.html" -->
        <main><x-picker value="{fruit}" on-pick="{setFruit}"><template pp-for="name in names"><option key="{name}" value="{name}">{name}</option></template></x-picker>
        <button id="c" onclick="setFruit('c')">c</button>
        <script>const names = ["a", "b", "c"]; const [fruit, setFruit] = pp.state("b");</script></main>`,
    });
    expect($<HTMLSelectElement>(".picker select").value).toBe("b");
    await click("#c");
    expect($<HTMLSelectElement>(".picker select").value).toBe("c");
    expect(app.stringRendered).toEqual([]);
    quiet();
  });

  it("controls a textarea written with its value as its text", async () => {
    app.mount({
      "src/app/index.html": `<main><textarea id="note" oninput="setNote(event.target.value)">{note}</textarea>
        <button id="clear" onclick="setNote('')">clear</button>
        <script>const [note, setNote] = pp.state("first");</script></main>`,
    });
    const note = $<HTMLTextAreaElement>("#note");
    expect([note.value, note.defaultValue]).toEqual(["first", "first"]);
    note.value = "typed";
    note.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    expect(note.value).toBe("typed");
    await click("#clear");
    // The user changed it, and the state says otherwise: the state wins.
    expect(note.value).toBe("");
    expect(app.stringRendered).toEqual([]);
    quiet();
  });

  it("does not plan a binding the plan cannot write as a property", () => {
    const plan = (markup: string) => planMarkup(markup);
    // Text around a binding.
    expect(plan(`<div><input value="a{v}"></div>`)).toBeNull();
    expect(plan(`<div><textarea>a {v}</textarea></div>`)).toBeNull();
    // A textarea's text alone is its value.
    expect(plan(`<div><textarea>{v}</textarea></div>`)?.descriptor.slots.map((slot) => slot.kind)).toEqual(["text", "control"]);
    // `defaultvalue` and `defaultchecked` are no attributes: HTML's own default is
    // a plain `value="…"` or `checked`.
    expect(plan(`<div><input defaultvalue="{v}"></div>`)).toBeNull();
    expect(plan(`<div><input type="checkbox" defaultchecked="{on}"></div>`)).toBeNull();
  });
});

describe("a control whose value binding is undefined", () => {
  // `<input value={props.value}>` with no `value` passed: in React the field
  // is uncontrolled, and what the user types stays.
  it("keeps what the user types, and is controlled once a value comes", async () => {
    app.mount({
      "src/components/Field.html": `<label><input id="f" name="code" value="{pp.props.value}" oninput="setTyped(event.currentTarget.value)" /><b id="typed">{typed}</b><script>const [typed, setTyped] = pp.state("");</script></label>`,
      "src/app/index.html": `<!-- import Field from "@/components/Field.html" --><main><script>const [given, setGiven] = pp.state(undefined);</script><button id="give" onclick="setGiven('set')">give</button><x-field value="{given}"></x-field></main>`,
    });
    await settle();
    const input = $("#f") as HTMLInputElement;
    input.focus();
    input.value = "ab";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    expect($("#typed").textContent).toBe("ab");
    expect(input.value).toBe("ab");
    input.blur();
    await settle();
    expect(input.value).toBe("ab");
    await click("#give");
    expect(input.value).toBe("set");
    expect(app.console).toEqual([]);
  });
});
