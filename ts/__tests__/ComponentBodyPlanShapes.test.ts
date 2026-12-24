import { afterEach, describe, expect, it, vi } from "vitest";

import { Component } from "../Component.js";
import { $$, click, createAppHarness, settle, text, texts } from "./fixtures/app-harness.js";

// A component file's root element is the component's own element, so the
// component's body is that root's children: several elements, usually with a
// handler among them. These hold that such components mount and update by
// writing values into the markup they were served with, instead of each one
// parsing and morphing its own markup, and that everything a mount is
// responsible for still happens: handlers, state, props, and unmounting.

const app = createAppHarness();

afterEach(() => {
  app.teardown();
  delete (globalThis as any).__picked;
});

const expectQuietConsole = () => expect(app.console).toEqual([]);

/** The ids of the components whose render went through the parse + morph. */
function recordMorphedComponents(): string[] {
  const morphed: string[] = [];
  const proto = Component.prototype as unknown as { reportUnrendered: (html: string) => boolean };
  const reportUnrendered = proto.reportUnrendered;
  vi.spyOn(proto, "reportUnrendered").mockImplementation(function (this: { id: string }, html: string) {
    morphed.push(this.id);
    return reportUnrendered.call(this, html);
  });
  return morphed;
}

const list = (row: string, tag = "ul") => `<!-- import Row from "@/components/Row.html" -->
  <main><button id="relabel" onclick="setTodos(todos.map((t) => t.id === 2 ? { ...t, label: 'two!' } : t))">l</button>
  <button id="drop" onclick="setTodos(todos.filter((t) => t.id !== 1))">d</button>
  <output id="picked">{picked}</output>
  <${tag}><template pp-for="todo in todos">${row}</template></${tag}>
  <script>
    const [todos, setTodos] = pp.state(Array.from({ length: 5 }, (_, i) => ({ id: i, label: 'item ' + i })));
    const [picked, setPicked] = pp.state('none');
  </script></main>`;

describe("stateful components whose body is several elements with handlers", () => {
  const ROW = `<li class="row">
    <span class="label">{pp.props.label}</span><b class="n">{n}</b>
    <button type="button" class="inc" onclick="setN(n + 1)">+</button>
    <button type="button" class="pick" onclick="pp.props.onPick(pp.props.label + ':' + n)">p</button>
    <script>
      const [n, setN] = pp.state(0);
      pp.effect(() => () => { (globalThis.__picked ??= []).push('unmount ' + pp.props.label); }, []);
    </script></li>`;
  const USE = `<x-row key="{todo.id}" label="{todo.label}" on-pick="{setPicked}"></x-row>`;

  it("mounts every row without parsing or morphing its markup", async () => {
    const morphed = recordMorphedComponents();
    app.mount({ "src/components/Row.html": ROW, "src/app/index.html": list(USE) });
    await settle();

    expect(morphed.filter((id) => id.startsWith("row_"))).toEqual([]);
    expect(texts(".label")).toEqual(["item 0", "item 1", "item 2", "item 3", "item 4"]);
    expect(texts(".n")).toEqual(["0", "0", "0", "0", "0"]);
    expect($$(".row script")).toHaveLength(0);
    expectQuietConsole();
  });

  it("binds each row's handlers, and updates state and props in place", async () => {
    app.mount({ "src/components/Row.html": ROW, "src/app/index.html": list(USE) });
    const rows = $$(".row");
    const morphed = recordMorphedComponents();

    await click(".inc", 3);
    await click(".inc", 3);
    await click(".pick", 3);
    expect(text("#picked")).toBe("item 3:2");
    await click("#relabel");
    await click(".pick", 2);
    expect(text("#picked")).toBe("two!:0");
    expect(texts(".label")).toEqual(["item 0", "item 1", "two!", "item 3", "item 4"]);
    expect(texts(".n")).toEqual(["0", "0", "0", "2", "0"]);
    expect($$(".row")).toEqual(rows);
    expect(morphed.filter((id) => id.startsWith("row_"))).toEqual([]);
    expectQuietConsole();
  });

  it("unmounts a removed row and leaves the others working", async () => {
    app.mount({ "src/components/Row.html": ROW, "src/app/index.html": list(USE) });
    await click(".inc", 2);
    await click("#drop");
    await settle();
    expect((globalThis as any).__picked).toEqual(["unmount item 1"]);
    expect(texts(".n")).toEqual(["0", "1", "0", "0"]);
    await click(".pick", 1);
    expect(text("#picked")).toBe("item 2:1");
    expectQuietConsole();
  });

  it("does the same for a <tr> component, whose script sits in table structure", async () => {
    const morphed = recordMorphedComponents();
    app.mount({
      "src/components/Row.html": `<tr class="row">
        <td class="label">{pp.props.label}</td>
        <td><button type="button" class="toggle" onclick="setOn(!on)">{on ? "on" : "off"}</button></td>
        <script>const [on, setOn] = pp.state(false);</script></tr>`,
      "src/app/index.html": list(`<x-row key="{todo.id}" label="{todo.label}"></x-row>`, "table").replace(
        /<table>(.*)<\/table>/s,
        "<table><tbody>$1</tbody></table>",
      ),
    });
    await settle();
    expect(morphed.filter((id) => id.startsWith("row_"))).toEqual([]);
    await click(".toggle", 1);
    await click("#relabel");
    expect(texts(".toggle")).toEqual(["off", "on", "off", "off", "off"]);
    expect(texts(".label")).toEqual(["item 0", "item 1", "two!", "item 3", "item 4"]);
    expectQuietConsole();
  });
});

describe("props-only components in a loop", () => {
  const PROPS_ONLY_BODIES: Record<string, string> = {
    "several elements": `<span class="label">{pp.props.label}</span>
      <button type="button" class="pick" onclick="globalThis.__picked = pp.props.label">p</button>`,
    "one element": `<div><span class="label">{pp.props.label}</span>
      <button type="button" class="pick" onclick="globalThis.__picked = pp.props.label">p</button></div>`,
  };

  it.each(Object.keys(PROPS_ONLY_BODIES))("binds the handler of every row when the body is %s", async (shape) => {
    // No state and no script: the lightest row there is. Each row still needs
    // its own handler bound.
    app.mount({
      "src/components/Row.html": `<li class="row">${PROPS_ONLY_BODIES[shape]}</li>`,
      "src/app/index.html": list(`<x-row key="{todo.id}" label="{todo.label}"></x-row>`),
    });
    for (const index of [0, 3, 4]) {
      await click(".pick", index);
      expect((globalThis as any).__picked).toBe("item " + index);
    }
    await click("#relabel");
    await click(".pick", 2);
    expect((globalThis as any).__picked).toBe("two!");
    expectQuietConsole();
  });

  it("updates a body of several elements when a prop changes", async () => {
    app.mount({
      "src/components/Row.html": `<li class="row"><span class="label">{pp.props.label}</span><i class="len" title="{pp.props.label}">{pp.props.label.length}</i></li>`,
      "src/app/index.html": list(`<x-row key="{todo.id}" label="{todo.label}"></x-row>`),
    });
    const rows = $$(".row");
    await click("#relabel");
    expect(texts(".label")).toEqual(["item 0", "item 1", "two!", "item 3", "item 4"]);
    expect(texts(".len")).toEqual(["6", "6", "4", "6", "6"]);
    expect($$(".len")[2].getAttribute("title")).toBe("two!");
    expect($$(".row")).toEqual(rows);
    await click("#drop");
    expect(texts(".label")).toEqual(["item 0", "two!", "item 3", "item 4"]);
    expectQuietConsole();
  });
});
