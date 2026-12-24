import { afterEach, describe, expect, it } from "vitest";

import { $, $$, click, createAppHarness, settle, text, texts } from "./fixtures/app-harness.js";

// Child components whose props change under them, written as the pages an app
// would contain. The list cases keep a callback prop on every row on purpose:
// a function prop is what sends a changed row down the string patch lane, where
// the row's markup is cut to its opening tag before it is parsed.

const app = createAppHarness();

afterEach(() => app.teardown());

const expectQuietConsole = () => expect(app.console).toEqual([]);

const ROW = `<li class="row"><span class="label">{pp.props.label}</span><b class="n">{n}</b>
  <button type="button" class="inc" onclick="setN(n + 1)">+</button>
  <button type="button" class="rm" onclick="pp.props.onRemove()">x</button>
  <script>const [n, setN] = pp.state(0);</script></li>`;

const listPage = (seed: string, extra = "") => `<!-- import Row from "@/components/Row.html" -->
  <main>
    <button id="all" onclick="setTodos(todos.map((t) => ({ ...t, label: t.label + '!' })))">a</button>
    ${extra}
    <ul><template pp-for="todo in todos">
      <x-row key="{todo.id}" label="{todo.label}" on-remove="{() => setTodos(todos.filter((t) => t.id !== todo.id))}"></x-row>
    </template></ul>
    <script>const [todos, setTodos] = pp.state(${seed});</script>
  </main>`;

describe("every row of a component list gets a new prop", () => {
  it("updates each row in place and keeps its state, node and callback", async () => {
    app.mount({
      "src/components/Row.html": ROW,
      "src/app/index.html": listPage(`[{ id: 1, label: 'one' }, { id: 2, label: 'two' }, { id: 3, label: 'three' }]`),
    });
    await click(".inc", 1);
    const nodes = $$(".row");

    await click("#all");
    await click("#all");

    expect(texts(".label")).toEqual(["one!!", "two!!", "three!!"]);
    expect(texts(".n")).toEqual(["0", "1", "0"]);
    expect($$(".row")).toEqual(nodes);
    // The body the patch no longer parses must not have been needed for these.
    expect($("ul script")).toBeNull();
    await click(".rm", 0);
    expect(texts(".label")).toEqual(["two!!", "three!!"]);
    expect(texts(".n")).toEqual(["1", "0"]);
    expectQuietConsole();
  });

  it("carries labels made of markup characters, quotes and braces as text", async () => {
    app.mount({
      "src/components/Row.html": ROW,
      "src/app/index.html": listPage(
        `[{ id: 1, label: 'a > b' }, { id: 2, label: 'say "hi" & <b>' }, { id: 3, label: "it's {todo.id}" }, { id: 4, label: 'x="y">z' }]`,
        `<button id="set" onclick="setTodos(todos.map((t) => ({ ...t, label: '<' + t.label + '>' })))">s</button>`,
      ),
    });
    expect(texts(".label")).toEqual(["a > b", 'say "hi" & <b>', "it's {todo.id}", 'x="y">z']);

    await click("#all");
    expect(texts(".label")).toEqual(["a > b!", 'say "hi" & <b>!', "it's {todo.id}!", 'x="y">z!']);

    await click("#set");
    expect(texts(".label")).toEqual(["<a > b!>", '<say "hi" & <b>!>', "<it's {todo.id}!>", '<x="y">z!>']);
    expect($$(".row b").length).toBe(4);
    expect($$(".row").length).toBe(4);
    expectQuietConsole();
  });

  it("follows a prop through empty, zero, false, null and undefined", async () => {
    app.mount({
      "src/components/Row.html": `<li class="row"><span class="label">[{String(pp.props.label)}]</span><i class="t">{typeof pp.props.label}</i>
        <button class="rm" onclick="pp.props.onRemove()">x</button><script>const [n] = pp.state(0);</script></li>`,
      "src/app/index.html": `<!-- import Row from "@/components/Row.html" -->
        <main><button id="next" onclick="setStep(step + 1)">n</button>
        <ul><template pp-for="todo in todos"><x-row key="{todo.id}" label="{values[step]}" on-remove="{() => setStep(0)}"></x-row></template></ul>
        <script>
          const values = ['text', '', 0, false, null, undefined, 'back'];
          const [todos] = pp.state([{ id: 1 }, { id: 2 }]);
          const [step, setStep] = pp.state(0);
        </script></main>`,
    });
    const seen: string[] = [];
    for (let i = 0; i < 7; i++) {
      seen.push(`${text(".label")}/${text(".t")}`);
      if (i < 6) await click("#next");
    }
    expect(seen).toEqual([
      "[text]/string",
      "[]/string",
      "[0]/number",
      "[false]/boolean",
      "[null]/object",
      "[undefined]/undefined",
      "[back]/string",
    ]);
    expect(texts(".label")).toEqual(["[back]", "[back]"]);
    expectQuietConsole();
  });

  it("updates <tr> components in a table", async () => {
    app.mount({
      "src/components/Row.html": `<tr class="row"><td class="label">{pp.props.label}</td><td class="n">{n}</td>
        <td><button class="inc" onclick="setN(n + 1)">+</button><button class="rm" onclick="pp.props.onRemove()">x</button></td>
        <script>const [n, setN] = pp.state(0);</script></tr>`,
      "src/app/index.html": `<!-- import Row from "@/components/Row.html" -->
        <main><button id="all" onclick="setTodos(todos.map((t) => ({ ...t, label: t.label + '!' })))">a</button>
        <table><tbody><template pp-for="todo in todos">
          <x-row key="{todo.id}" label="{todo.label}" on-remove="{() => setTodos(todos.filter((t) => t.id !== todo.id))}"></x-row>
        </template></tbody></table>
        <script>const [todos, setTodos] = pp.state([{ id: 1, label: 'one' }, { id: 2, label: 'two' }]);</script></main>`,
    });
    await click(".inc", 1);
    await click("#all");
    expect(texts(".label")).toEqual(["one!", "two!"]);
    expect(texts(".n")).toEqual(["0", "1"]);
    expect($$("tbody > tr").length).toBe(2);
    await click(".rm", 0);
    expect(texts(".label")).toEqual(["two!"]);
    expectQuietConsole();
  });

  it("re-renders children passed to each row together with the row's prop", async () => {
    app.mount({
      "src/components/Card.html": `<li class="card"><h3 class="title">{pp.props.title}</h3><div class="body"><slot /></div>
        <button class="inc" onclick="setN(n + 1)">{n}</button><button class="rm" onclick="pp.props.onRemove()">x</button>
        <script>const [n, setN] = pp.state(0);</script></li>`,
      "src/app/index.html": `<!-- import Card from "@/components/Card.html" -->
        <main><button id="all" onclick="setItems(items.map((i) => ({ ...i, title: i.title + '!', note: i.note + '?' })))">a</button>
        <button id="tick" onclick="setTick(tick + 1)">t</button>
        <ul><template pp-for="item in items">
          <x-card key="{item.id}" title="{item.title}" on-remove="{() => setItems(items.filter((i) => i.id !== item.id))}"><em class="note">{item.note}/{tick}</em></x-card>
        </template></ul>
        <script>const [items, setItems] = pp.state([{ id: 1, title: 'A', note: 'a' }, { id: 2, title: 'B', note: 'b' }]);
        const [tick, setTick] = pp.state(0);</script></main>`,
    });
    await click(".inc", 0);
    await click("#all");
    expect(texts(".title")).toEqual(["A!", "B!"]);
    expect(texts(".note")).toEqual(["a?/0", "b?/0"]);
    await click("#tick");
    await click("#all");
    expect(texts(".title")).toEqual(["A!!", "B!!"]);
    expect(texts(".note")).toEqual(["a??/1", "b??/1"]);
    expect(texts(".inc")).toEqual(["1", "0"]);
    await click(".rm", 0);
    expect(texts(".title")).toEqual(["B!!"]);
    expectQuietConsole();
  });

  it("re-runs each row's prop-dependent effect and memo once per change", async () => {
    (window as any).__runs = [];
    app.mount({
      "src/components/Row.html": `<li class="row"><span class="label">{upper}</span><button class="rm" onclick="pp.props.onRemove()">x</button>
        <script>
          const upper = pp.memo(() => { window.__runs.push('memo ' + pp.props.label); return pp.props.label.toUpperCase(); }, [pp.props.label]);
          pp.effect(() => { window.__runs.push('effect ' + pp.props.label); }, [pp.props.label]);
        </script></li>`,
      "src/app/index.html": listPage(`[{ id: 1, label: 'a' }, { id: 2, label: 'b' }]`, `<button id="noop" onclick="setTodos([...todos])">n</button>`),
    });
    await settle();
    (window as any).__runs.length = 0;

    await click("#noop");
    expect((window as any).__runs).toEqual([]);

    await click("#all");
    expect(texts(".label")).toEqual(["A!", "B!"]);
    expect([...(window as any).__runs].sort()).toEqual(["effect a!", "effect b!", "memo a!", "memo b!"]);
    delete (window as any).__runs;
    expectQuietConsole();
  });

  it("changes props and order in one update", async () => {
    app.mount({
      "src/components/Row.html": ROW,
      "src/app/index.html": listPage(
        `[{ id: 1, label: 'one' }, { id: 2, label: 'two' }, { id: 3, label: 'three' }]`,
        `<button id="mix" onclick="setTodos([...todos].reverse().map((t) => ({ ...t, label: t.label + '~' })))">m</button>
         <button id="swapdrop" onclick="setTodos([{ ...todos[2], label: 'last' }, { id: 9, label: 'new' }, todos[0]])">s</button>`,
      ),
    });
    await click(".inc", 0);
    await click("#all");
    await click("#mix");
    expect(texts(".label")).toEqual(["three!~", "two!~", "one!~"]);
    expect(texts(".n")).toEqual(["0", "0", "1"]);
    await click("#all");
    expect(texts(".label")).toEqual(["three!~!", "two!~!", "one!~!"]);
    await click("#swapdrop");
    expect(texts(".label")).toEqual(["last", "new", "three!~!"]);
    expect(texts(".n")).toEqual(["1", "0", "0"]);
    await click(".rm", 1);
    expect(texts(".label")).toEqual(["last", "three!~!"]);
    expectQuietConsole();
  });

  it("keeps a row's own pending state update when its prop changes in the same tick", async () => {
    app.mount({
      "src/components/Row.html": `<li class="row"><span class="label">{pp.props.label}</span><b class="n">{n}</b>
        <button class="both" onclick="setN(n + 1); pp.props.onRename()">b</button>
        <script>const [n, setN] = pp.state(0);</script></li>`,
      "src/app/index.html": `<!-- import Row from "@/components/Row.html" -->
        <main><ul><template pp-for="todo in todos">
          <x-row key="{todo.id}" label="{todo.label}" on-rename="{() => setTodos(todos.map((t) => ({ ...t, label: t.label + '!' })))}"></x-row>
        </template></ul>
        <script>const [todos, setTodos] = pp.state([{ id: 1, label: 'one' }, { id: 2, label: 'two' }]);</script></main>`,
    });
    await click(".both", 1);
    await click(".both", 1);
    expect(texts(".label")).toEqual(["one!!", "two!!"]);
    expect(texts(".n")).toEqual(["0", "2"]);
    expectQuietConsole();
  });

  it("updates rows of a component nested inside each row's own element", async () => {
    app.mount({
      "src/components/Row.html": `<span class="row"><span class="label">{pp.props.label}</span><b class="n">{n}</b>
        <button class="inc" onclick="setN(n + 1)">+</button><button class="rm" onclick="pp.props.onRemove()">x</button>
        <script>const [n, setN] = pp.state(0);</script></span>`,
      "src/app/index.html": `<!-- import Row from "@/components/Row.html" -->
        <main><button id="all" onclick="setTodos(todos.map((t) => ({ ...t, label: t.label + '!' })))">a</button>
        <ul><template pp-for="todo in todos"><li key="{todo.id}" class="{todo.label.length > 4 ? 'long' : 'short'}"><i class="idx">{todo.id}</i>
          <x-row label="{todo.label}" on-remove="{() => setTodos(todos.filter((t) => t.id !== todo.id))}"></x-row></li></template></ul>
        <script>const [todos, setTodos] = pp.state([{ id: 1, label: 'one' }, { id: 2, label: 'two' }]);</script></main>`,
    });
    await click(".inc", 1);
    await click("#all");
    await click("#all");
    expect(texts(".label")).toEqual(["one!!", "two!!"]);
    expect(texts(".n")).toEqual(["0", "1"]);
    expect($$("li").map((li) => li.className)).toEqual(["long", "long"]);
    await click(".rm", 0);
    expect(texts(".label")).toEqual(["two!!"]);
    expect(texts(".n")).toEqual(["1"]);
    expectQuietConsole();
  });

  it("updates two lists of the same component that share keys", async () => {
    app.mount({
      "src/components/Row.html": ROW,
      "src/app/index.html": `<!-- import Row from "@/components/Row.html" -->
        <main><button id="a" onclick="setA(a.map((t) => ({ ...t, label: t.label + 'a' })))">a</button>
        <button id="b" onclick="setB(b.map((t) => ({ ...t, label: t.label + 'b' })))">b</button>
        <ul id="la"><template pp-for="t in a"><x-row key="{t.id}" label="{t.label}" on-remove="{() => setA(a.filter((x) => x.id !== t.id))}"></x-row></template></ul>
        <ul id="lb"><template pp-for="t in b"><x-row key="{t.id}" label="{t.label}" on-remove="{() => setB(b.filter((x) => x.id !== t.id))}"></x-row></template></ul>
        <script>const [a, setA] = pp.state([{ id: 1, label: 'x' }, { id: 2, label: 'y' }]);
        const [b, setB] = pp.state([{ id: 1, label: 'p' }, { id: 2, label: 'q' }]);</script></main>`,
    });
    await click("#lb .inc", 0);
    await click("#a");
    await click("#b");
    await click("#b");
    expect(texts("#la .label")).toEqual(["xa", "ya"]);
    expect(texts("#lb .label")).toEqual(["pbb", "qbb"]);
    expect(texts("#la .n")).toEqual(["0", "0"]);
    expect(texts("#lb .n")).toEqual(["1", "0"]);
    await click("#lb .rm", 0);
    expect(texts("#la .label")).toEqual(["xa", "ya"]);
    expect(texts("#lb .label")).toEqual(["qbb"]);
    expectQuietConsole();
  });

  it("updates a row whose root is another component (a wrapper around the real row)", async () => {
    app.mount({
      "src/components/Inner.html": `<li class="row"><span class="label">{pp.props.label}</span><b class="n">{n}</b>
        <button class="inc" onclick="setN(n + 1)">+</button><button class="rm" onclick="pp.props.onRemove()">x</button>
        <script>const [n, setN] = pp.state(0);</script></li>`,
      "src/components/Row.html": `<!-- import Inner from "./Inner.html" --><x-inner label="{pp.props.label + '.'}" on-remove="{pp.props.onRemove}"></x-inner>`,
      "src/app/index.html": listPage(`[{ id: 1, label: 'one' }, { id: 2, label: 'two' }]`),
    });
    await click(".inc", 1);
    await click("#all");
    await click("#all");
    expect(texts(".label")).toEqual(["one!!.", "two!!."]);
    expect(texts(".n")).toEqual(["0", "1"]);
    await click(".rm", 0);
    expect(texts(".label")).toEqual(["two!!."]);
    expect(texts(".n")).toEqual(["1"]);
    expectQuietConsole();
  });

  it("gives a row with a nested list of components its new items", async () => {
    app.mount({
      "src/components/Tag.html": `<i class="tag">{pp.props.name}<script>const [n] = pp.state(0);</script></i>`,
      "src/components/Row.html": `<!-- import Tag from "./Tag.html" --><li class="row"><span class="label">{pp.props.label}</span>
        <template pp-for="tag in pp.props.tags"><x-tag key="{tag}" name="{tag}"></x-tag></template>
        <button class="rm" onclick="pp.props.onRemove()">x</button><script>const [n] = pp.state(0);</script></li>`,
      "src/app/index.html": `<!-- import Row from "@/components/Row.html" -->
        <main><button id="all" onclick="setTodos(todos.map((t) => ({ ...t, label: t.label + '!', tags: [...t.tags, t.label + t.tags.length].reverse() })))">a</button>
        <ul><template pp-for="todo in todos"><x-row key="{todo.id}" label="{todo.label}" tags="{todo.tags}" on-remove="{() => setTodos(todos.filter((t) => t.id !== todo.id))}"></x-row></template></ul>
        <script>const [todos, setTodos] = pp.state([{ id: 1, label: 'a', tags: ['t'] }, { id: 2, label: 'b', tags: [] }]);</script></main>`,
    });
    expect(texts(".tag")).toEqual(["t"]);
    await click("#all");
    expect(texts(".row")).toEqual(["a! a1t x", "b! b0 x"]);
    await click("#all");
    expect(texts(".row")).toEqual(["a!! a!2ta1 x", "b!! b!1b0 x"]);
    await click(".rm", 0);
    expect(texts(".row")).toEqual(["b!! b!1b0 x"]);
    expectQuietConsole();
  });
});

describe("a child that derives from its props", () => {
  it("resets derived state from an effect when a prop changes, without an extra parent render", async () => {
    (window as any).__parentRenders = 0;
    app.mount({
      "src/components/Editor.html": `<div class="ed"><span class="draft">{draft}</span><button class="edit" onclick="setDraft(draft + '*')">e</button>
        <script>const [draft, setDraft] = pp.state(pp.props.value);
        pp.effect(() => { setDraft(pp.props.value); }, [pp.props.value]);</script></div>`,
      "src/app/index.html": `<!-- import Editor from "@/components/Editor.html" -->
        <main><button id="next" onclick="setV(v + 1)">n</button><x-editor value="{'v' + v}"></x-editor>
        <script>window.__parentRenders++; const [v, setV] = pp.state(0);</script></main>`,
    });
    await settle();
    await click(".edit");
    expect(text(".draft")).toBe("v0*");
    const before = (window as any).__parentRenders;
    await click("#next");
    await settle();
    expect(text(".draft")).toBe("v1");
    expect((window as any).__parentRenders - before).toBe(1);
    delete (window as any).__parentRenders;
    expectQuietConsole();
  });

  it("does not re-render a child whose props are equal when the parent re-renders", async () => {
    (window as any).__kid = 0;
    app.mount({
      "src/components/Kid.html": `<div class="kid">{pp.props.label}:{pp.props.count}<script>window.__kid++;</script></div>`,
      "src/app/index.html": `<!-- import Kid from "@/components/Kid.html" -->
        <main><button id="other" onclick="setOther(other + 1)">{other}</button><button id="count" onclick="setCount(count + 1)">c</button>
        <x-kid label="fixed" count="{count}"></x-kid>
        <script>const [other, setOther] = pp.state(0); const [count, setCount] = pp.state(0);</script></main>`,
    });
    await settle();
    const first = (window as any).__kid;
    await click("#other");
    await click("#other");
    expect((window as any).__kid).toBe(first);
    await click("#count");
    expect(text(".kid")).toBe("fixed:1");
    expect((window as any).__kid).toBe(first + 1);
    delete (window as any).__kid;
    expectQuietConsole();
  });

  it("re-renders a child given a new inline object or callback each render, as React does", async () => {
    app.mount({
      "src/components/Kid.html": `<div class="kid">{pp.props.theme.tone}:{pp.props.read()}</div>`,
      "src/app/index.html": `<!-- import Kid from "@/components/Kid.html" -->
        <main><button id="go" onclick="setN(n + 1)">g</button>
        <x-kid theme="{({ tone: n % 2 ? 'odd' : 'even' })}" read="{() => n * 2}"></x-kid>
        <script>const [n, setN] = pp.state(0);</script></main>`,
    });
    expect(text(".kid")).toBe("even:0");
    await click("#go");
    expect(text(".kid")).toBe("odd:2");
    await click("#go");
    expect(text(".kid")).toBe("even:4");
    expectQuietConsole();
  });
});

describe("siblings of one component without keys", () => {
  it("keeps each sibling's state by position when props change", async () => {
    app.mount({
      "src/components/Tab.html": `<button class="tab" onclick="setN(n + 1)">{pp.props.label}:{n}<script>const [n, setN] = pp.state(0);</script></button>`,
      "src/app/index.html": `<!-- import Tab from "@/components/Tab.html" -->
        <main><button id="re" onclick="setP(p + 1)">r</button>
        <x-tab label="{'a' + p}"></x-tab><x-tab label="{'b' + p}"></x-tab><x-tab label="{'c' + p}"></x-tab>
        <script>const [p, setP] = pp.state(0);</script></main>`,
    });
    await click(".tab", 1);
    await click(".tab", 2);
    await click(".tab", 2);
    await click("#re");
    expect(texts(".tab")).toEqual(["a1:0", "b1:1", "c1:2"]);
    expectQuietConsole();
  });
});

describe("number and boolean props on a component in a loop", () => {
  // <Todo done={todo.done} count={todo.count} />: the child branches on the
  // boolean and adds to the number. A loop bakes the row's values into the
  // row's markup, where both used to arrive as text: "false" is truthy.
  const TODO = `<li class="todo">{typeof pp.props.done}:{pp.props.done ? 'done' : 'open'}|{typeof pp.props.count}:{pp.props.count + 1}
    <script>const [n] = pp.state(0);</script></li>`;

  const page = (attrs: string) => `<!-- import Todo from "@/components/Todo.html" -->
    <main><button id="flip" onclick="setTodos(todos.map((t) => ({ ...t, done: !t.done, count: t.count + 1 })))">f</button>
    <button id="rev" onclick="setTodos([...todos].reverse())">r</button>
    <ul><template pp-for="(todo, i) in todos"><x-todo key="{todo.id}" done="{todo.done}" count="{todo.count}" ${attrs}></x-todo></template></ul>
    <script>const [todos, setTodos] = pp.state([{ id: 1, done: false, count: 1 }, { id: 2, done: true, count: 5 }]);</script></main>`;

  for (const [lane, attrs] of [
    ["with a callback prop beside them", `on-clear="{() => setTodos([])}"`],
    ["on their own", ""],
  ] as const) {
    it(`keeps their types through mount, updates and a reorder, ${lane}`, async () => {
      app.mount({ "src/components/Todo.html": TODO, "src/app/index.html": page(attrs) });
      expect(texts(".todo")).toEqual(["boolean:open|number:2", "boolean:done|number:6"]);
      await click("#flip");
      expect(texts(".todo")).toEqual(["boolean:done|number:3", "boolean:open|number:7"]);
      await click("#flip");
      expect(texts(".todo")).toEqual(["boolean:open|number:4", "boolean:done|number:8"]);
      await click("#rev");
      expect(texts(".todo")).toEqual(["boolean:done|number:8", "boolean:open|number:4"]);
      await click("#flip");
      expect(texts(".todo")).toEqual(["boolean:open|number:9", "boolean:done|number:5"]);
      expectQuietConsole();
    });
  }

  it("leaves no type marker on the component's root", async () => {
    app.mount({ "src/components/Todo.html": TODO, "src/app/index.html": page(`on-clear="{() => setTodos([])}"`) });
    await click("#flip");
    const names = $$(".todo").flatMap((el) => el.getAttributeNames());
    expect(names.filter((name) => name.startsWith("pp-literal-"))).toEqual([]);
    expectQuietConsole();
  });

  it("follows a prop whose type changes from one render to the next", async () => {
    app.mount({
      "src/components/Cell.html": `<li class="cell">{typeof pp.props.value}:{String(pp.props.value)}<script>const [n] = pp.state(0);</script></li>`,
      "src/app/index.html": `<!-- import Cell from "@/components/Cell.html" -->
        <main><button id="next" onclick="setStep(step + 1)">n</button>
        <ul><template pp-for="row in rows"><x-cell key="{row}" value="{values[step]}"></x-cell></template></ul>
        <script>
          const values = [7, '7', true, 'true', 0, '', -1.5, false, '007', 10n, 'end'];
          const rows = ['a', 'b'];
          const [step, setStep] = pp.state(0);
        </script></main>`,
    });
    const seen: string[] = [];
    for (let i = 0; i < 11; i++) {
      expect(new Set(texts(".cell")).size).toBe(1);
      seen.push(text(".cell"));
      if (i < 10) await click("#next");
    }
    expect(seen).toEqual([
      "number:7",
      "string:7",
      "boolean:true",
      "string:true",
      "number:0",
      "string:",
      "number:-1.5",
      "boolean:false",
      "string:007",
      "bigint:10",
      "string:end",
    ]);
    expectQuietConsole();
  });

  it("passes the loop index as a number and toggles an HTML boolean attribute by presence", async () => {
    app.mount({
      "src/components/Btn.html": `<button class="btn" disabled="{pp.props.disabled}">{typeof pp.props.index}:{pp.props.index * 10}|{String(pp.props.disabled)}</button>`,
      "src/app/index.html": `<!-- import Btn from "@/components/Btn.html" -->
        <main><button id="lock" onclick="setLocked(!locked)">l</button>
        <template pp-for="(name, i) in names"><x-btn key="{name}" index="{i}" disabled="{locked && i > 0}"></x-btn></template>
        <script>const names = ['a', 'b', 'c']; const [locked, setLocked] = pp.state(false);</script></main>`,
    });
    expect(texts(".btn")).toEqual(["number:0|false", "number:10|false", "number:20|false"]);
    await click("#lock");
    expect(texts(".btn")).toEqual(["number:0|false", "number:10|true", "number:20|true"]);
    expect($$<HTMLButtonElement>(".btn").map((b) => b.disabled)).toEqual([false, true, true]);
    await click("#lock");
    expect($$<HTMLButtonElement>(".btn").map((b) => b.disabled)).toEqual([false, false, false]);
    expectQuietConsole();
  });

  it("does not re-run a child's effect when its number prop is unchanged", async () => {
    (window as any).__fx = [];
    app.mount({
      "src/components/Meter.html": `<li class="meter">{pp.props.level}<script>pp.effect(() => { window.__fx.push(pp.props.level); }, [pp.props.level]);</script></li>`,
      "src/app/index.html": `<!-- import Meter from "@/components/Meter.html" -->
        <main><button id="same" onclick="setItems(items.map((i) => ({ ...i })))">s</button>
        <button id="up" onclick="setItems(items.map((i) => ({ ...i, level: i.level + 1 })))">u</button>
        <ul><template pp-for="item in items"><x-meter key="{item.id}" level="{item.level}" on-x="{() => setItems([])}"></x-meter></template></ul>
        <script>const [items, setItems] = pp.state([{ id: 1, level: 1 }, { id: 2, level: 2 }]);</script></main>`,
    });
    await settle();
    expect((window as any).__fx).toEqual([1, 2]);
    await click("#same");
    await click("#same");
    expect((window as any).__fx).toEqual([1, 2]);
    await click("#up");
    expect((window as any).__fx).toEqual([1, 2, 2, 3]);
    delete (window as any).__fx;
    expectQuietConsole();
  });

  it("keeps the types on a component passed as children of a looped component", async () => {
    app.mount({
      "src/components/Todo.html": TODO,
      "src/components/Card.html": `<li class="card"><slot /><script>const [n] = pp.state(0);</script></li>`,
      "src/app/index.html": `<!-- import Todo from "@/components/Todo.html" -->
        <!-- import Card from "@/components/Card.html" -->
        <main><button id="flip" onclick="setTodos(todos.map((t) => ({ ...t, done: !t.done, count: t.count + 1 })))">f</button>
        <ul><template pp-for="todo in todos"><x-card key="{todo.id}"><x-todo done="{todo.done}" count="{todo.count}"></x-todo></x-card></template></ul>
        <script>const [todos, setTodos] = pp.state([{ id: 1, done: false, count: 1 }, { id: 2, done: true, count: 5 }]);</script></main>`,
    });
    expect(texts(".todo")).toEqual(["boolean:open|number:2", "boolean:done|number:6"]);
    await click("#flip");
    expect(texts(".todo")).toEqual(["boolean:done|number:3", "boolean:open|number:7"]);
    await click("#flip");
    expect(texts(".todo")).toEqual(["boolean:open|number:4", "boolean:done|number:8"]);
    expectQuietConsole();
  });
});

describe("several lists in one component that share key values", () => {
  // Ids from two tables, or index keys: the same key under two containers.
  const page = `<main>
    <button id="mid" onclick="setB(b.map((t) => ({ ...t, label: t.label + '!' })))">m</button>
    <button id="first" onclick="setA(a.map((t) => t.id === 2 ? { ...t, label: 'A2' } : t))">f</button>
    <button id="revlast" onclick="setC([...c].reverse())">r</button>
    <button id="last" onclick="setC(c.map((t) => ({ ...t, label: t.label + '?' })))">l</button>
    <ul id="a"><li class="head">A</li><template pp-for="t in a"><li key="{t.id}" class="r"><span>{t.label}</span></li></template></ul>
    <ul id="b"><template pp-for="t in b"><li key="{t.id}" class="r"><span>{t.label}</span></li></template></ul>
    <ul id="c"><template pp-for="t in c"><li key="{t.id}" class="r"><span>{t.label}</span></li></template></ul>
    <script>
      const seed = (p) => [1, 2, 3].map((id) => ({ id, label: p + id }));
      const [a, setA] = pp.state(seed('a'));
      const [b, setB] = pp.state(seed('b'));
      const [c, setC] = pp.state(seed('c'));
    </script></main>`;

  it("updates the rows of the list that changed, in place, and no other", async () => {
    app.mount({ "src/app/index.html": page });
    const nodes = $$(".r");

    await click("#mid");
    await click("#mid");
    expect(texts("#a .r")).toEqual(["a1", "a2", "a3"]);
    expect(texts("#b .r")).toEqual(["b1!!", "b2!!", "b3!!"]);
    expect(texts("#c .r")).toEqual(["c1", "c2", "c3"]);

    await click("#first");
    expect(texts("#a .r")).toEqual(["a1", "A2", "a3"]);
    expect(texts("#b .r")).toEqual(["b1!!", "b2!!", "b3!!"]);
    expect($$(".r")).toEqual(nodes);
    expectQuietConsole();
  });

  it("still finds each list after one of them was reordered", async () => {
    app.mount({ "src/app/index.html": page });
    await click("#mid");
    await click("#revlast");
    await click("#last");
    await click("#mid");
    await click("#last");
    expect(texts("#a .r")).toEqual(["a1", "a2", "a3"]);
    expect(texts("#b .r")).toEqual(["b1!!", "b2!!", "b3!!"]);
    expect(texts("#c .r")).toEqual(["c3??", "c2??", "c1??"]);
    expectQuietConsole();
  });

  it("does the same for two lists of one component", async () => {
    app.mount({
      "src/components/Row.html": ROW,
      "src/app/index.html": `<!-- import Row from "@/components/Row.html" -->
        <main><button id="b" onclick="setB(b.map((t) => ({ ...t, label: t.label + 'b' })))">b</button>
        <ul id="la"><template pp-for="t in a"><x-row key="{t.id}" label="{t.label}" on-remove="{() => setA(a.filter((x) => x.id !== t.id))}"></x-row></template></ul>
        <ul id="lb"><template pp-for="t in b"><x-row key="{t.id}" label="{t.label}" on-remove="{() => setB(b.filter((x) => x.id !== t.id))}"></x-row></template></ul>
        <script>const [a, setA] = pp.state([{ id: 1, label: 'x' }, { id: 2, label: 'y' }]);
        const [b, setB] = pp.state([{ id: 1, label: 'p' }, { id: 2, label: 'q' }]);</script></main>`,
    });
    await click("#la .inc", 1);
    await click("#b");
    await click("#lb .rm", 0);
    await click("#b");
    expect(texts("#la .label")).toEqual(["x", "y"]);
    expect(texts("#la .n")).toEqual(["0", "1"]);
    expect(texts("#lb .label")).toEqual(["qbb"]);
    await click("#la .rm", 0);
    expect(texts("#la .label")).toEqual(["y"]);
    expect(texts("#la .n")).toEqual(["1"]);
    expectQuietConsole();
  });
});

describe("null, undefined and key on a component in a loop", () => {
  const CELL = `<li class="cell">{pp.props.value === null ? 'null' : typeof pp.props.value}|{pp.props.value ?? 'dflt'}
    <script>const [n] = pp.state(0);</script></li>`;

  for (const [lane, attrs] of [
    ["with a callback prop beside it", `on-x="{() => setStep(0)}"`],
    ["on its own", ""],
  ] as const) {
    it(`tells null from a prop that was not passed, ${lane}`, async () => {
      // function Cell({ value }) — React hands `null` through and leaves an
      // undefined prop to the default.
      app.mount({
        "src/components/Cell.html": CELL,
        "src/app/index.html": `<!-- import Cell from "@/components/Cell.html" -->
          <main><button id="next" onclick="setStep(step + 1)">n</button>
          <ul><template pp-for="row in rows"><x-cell key="{row}" value="{values[step]}" ${attrs}></x-cell></template></ul>
          <div id="outside"><x-cell value="{values[step]}"></x-cell></div>
          <script>
            const values = ['a', null, undefined, null, 'b', undefined, 0, null];
            const rows = ['r1', 'r2'];
            const [step, setStep] = pp.state(0);
          </script></main>`,
      });
      const seen: string[] = [];
      for (let i = 0; i < 8; i++) {
        // A row in the loop reads exactly what the same component reads outside it.
        expect(texts("ul .cell")).toEqual([text("#outside .cell"), text("#outside .cell")]);
        seen.push(text("ul .cell"));
        if (i < 7) await click("#next");
      }
      expect(seen).toEqual([
        "string|a",
        "null|dflt",
        "undefined|dflt",
        "null|dflt",
        "string|b",
        "undefined|dflt",
        "number|0",
        "null|dflt",
      ]);
      expect($$("ul .cell").flatMap((el) => el.getAttributeNames()).filter((n) => n.startsWith("pp-literal-"))).toEqual([]);
      expectQuietConsole();
    });
  }

  it("keeps rows by key through updates, a reorder and a key that changes type, and passes no key prop", async () => {
    app.mount({
      "src/components/Row.html": `<li class="row">{typeof pp.props.key}:{pp.props.label}<button class="rm" onclick="pp.props.onRemove()">x</button>
        <script>const [n] = pp.state(0);</script></li>`,
      "src/app/index.html": listPage(
        `[{ id: 1, label: 'one' }, { id: 2, label: 'two' }, { id: 3, label: 'three' }]`,
        `<button id="rev" onclick="setTodos([...todos].reverse())">r</button>
         <button id="str" onclick="setTodos(todos.map((t) => ({ ...t, id: String(t.id) })))">s</button>`,
      ),
    });
    const rows = () => texts(".row").map((row) => row.replace(/\s*x$/, ""));
    expect(rows()).toEqual(["undefined:one", "undefined:two", "undefined:three"]);
    await click("#all");
    expect(rows()).toEqual(["undefined:one!", "undefined:two!", "undefined:three!"]);
    await click("#rev");
    await click("#all");
    expect(rows()).toEqual(["undefined:three!!", "undefined:two!!", "undefined:one!!"]);
    const nodes = $$(".row");
    await click("#str");
    // Same rows, as React keys compare as strings; a key is no prop.
    expect(rows()).toEqual(["undefined:three!!", "undefined:two!!", "undefined:one!!"]);
    expect($$(".row")).toEqual(nodes);
    expectQuietConsole();
  });
});

describe("a prop expression is evaluated once per parent render", () => {
  it("calls a function used in a prop once, and hands the child that result", async () => {
    // <Kid info={build(n)} />: React calls build once per render of the parent.
    (window as any).__built = [];
    app.mount({
      "src/components/Kid.html": `<div class="kid">{pp.props.info.stamp}/{pp.props.label}</div>`,
      "src/app/index.html": `<!-- import Kid from "@/components/Kid.html" -->
        <main><button id="go" onclick="setN(n + 1)">g</button>
        <x-kid info="{build(n)}" label="{'L' + tag(n)}"></x-kid>
        <script>
          const [n, setN] = pp.state(0);
          function build(v) { const made = { stamp: 'b' + v + '#' + window.__built.length }; window.__built.push('build ' + v); return made; }
          function tag(v) { window.__built.push('tag ' + v); return v; }
        </script></main>`,
    });
    await settle();
    (window as any).__built.length = 0;

    await click("#go");
    expect((window as any).__built).toEqual(["build 1", "tag 1"]);
    // The object the child received is the one that single call made.
    expect(text(".kid")).toBe("b1#0/L1");

    await click("#go");
    expect((window as any).__built).toEqual(["build 1", "tag 1", "build 2", "tag 2"]);
    expect(text(".kid")).toBe("b2#2/L2");
    delete (window as any).__built;
    expectQuietConsole();
  });

  it("still reads each row's own captured callback and object in a long list", async () => {
    // More rows than any expression cache holds: every row has its own capture.
    app.mount({
      "src/components/Row.html": `<li class="row"><span class="label">{pp.props.item.label}</span><button class="rm" onclick="pp.props.onRemove()">x</button>
        <script>const [n] = pp.state(0);</script></li>`,
      "src/app/index.html": `<!-- import Row from "@/components/Row.html" -->
        <main><button id="rev" onclick="setItems([...items].reverse())">r</button>
        <ul><template pp-for="item in items"><x-row key="{item.id}" item="{item}" on-remove="{() => setItems(items.filter((i) => i.id !== item.id))}"></x-row></template></ul>
        <script>const [items, setItems] = pp.state(Array.from({ length: 450 }, (_, i) => ({ id: i, label: 'item ' + i })));</script></main>`,
    });
    expect($$(".row").length).toBe(450);
    await click("#rev");
    expect(text(".label")).toBe("item 449");
    await click(".rm", 400);
    expect($$(".row").length).toBe(449);
    expect(texts(".label")).not.toContain("item 49");
    expect(texts(".label")[400]).toBe("item 48");
    await click(".rm", 0);
    expect(text(".label")).toBe("item 448");
    expectQuietConsole();
  });
});

describe("a row that other code removed from the page", () => {
  // A drag library, an extension or a stray `el.remove()` takes a row out from
  // under the list. The next update repaints the list; it must not also cost
  // the list its in-place updates for the rest of the page's life.
  const page = `<main>
    <button id="all" onclick="setItems(items.map((i) => ({ ...i, label: i.label + '!' })))">a</button>
    <ul><template pp-for="item in items"><li key="{item.id}" class="r"><span>{item.label}</span></li></template></ul>
    <script>const [items, setItems] = pp.state([{ id: 1, label: 'a' }, { id: 2, label: 'b' }, { id: 3, label: 'c' }]);</script></main>`;

  it("puts the row back and goes on updating rows in place", async () => {
    app.mount({ "src/app/index.html": page });
    await click("#all");
    const mounted = $$(".r");

    mounted[1].remove();
    await click("#all");
    // The list holds its rows: the one taken out is the one put back.
    expect(texts(".r")).toEqual(["a!!", "b!!", "c!!"]);
    expect($$(".r")).toEqual(mounted);

    for (let i = 0; i < 5; i++) await click("#all");
    expect(texts(".r")).toEqual(["a!!!!!!!", "b!!!!!!!", "c!!!!!!!"]);
    expect($$(".r")).toEqual(mounted);
    expect(app.console).toEqual([]);
  });

  it("puts rows back however often they disappear", async () => {
    app.mount({ "src/app/index.html": page });
    await click("#all");
    const mounted = $$(".r");

    for (let miss = 0; miss < 4; miss++) {
      $$(".r")[0].remove();
      await click("#all");
      for (let i = 0; i < 10; i++) await click("#all");
    }
    expect($$(".r")).toEqual(mounted);
    expect(new Set(texts(".r").map((label) => label.length)).size).toBe(1);
    expect(app.console).toEqual([]);
  });
});

describe("an object literal prop written with double braces", () => {
  it("says once that the prop arrives as text, and how to write it", async () => {
    // JSX: <Kid theme={{ tone: 'dark' }} />. Here `{{ … }}` is a server block.
    app.mount({
      "src/components/Kid.html": `<div class="kid">{typeof pp.props.theme}|{pp.props.ok.tone}</div>`,
      "src/app/index.html": `<!-- import Kid from "@/components/Kid.html" -->
        <main><button id="go" onclick="setN(n + 1)">g</button>
        <x-kid theme="{{ tone: 'dark' }}" ok="{({ tone: 'dark' + n })}"></x-kid>
        <x-kid theme="{{ tone: 'dark' }}" ok="{({ tone: 'light' + n })}"></x-kid>
        <script>const [n, setN] = pp.state(0);</script></main>`,
    });
    await click("#go");
    expect(texts(".kid")).toEqual(["string|dark1", "string|light1"]);
    const warnings = app.console.filter((line) => line.includes("Double braces"));
    expect(warnings.length).toBe(1);
    expect(warnings[0]).toContain('Prop "theme"');
    expect(warnings[0]).toContain('theme="{({ ... })}"');
    expect(app.console.length).toBe(1);
  });
});
