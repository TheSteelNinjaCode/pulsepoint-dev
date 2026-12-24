import { afterEach, describe, expect, it } from "vitest";

import { $, $$, click, createAppHarness, settle, text, texts } from "./fixtures/app-harness.js";

// The React component model, one rung at a time. Each rung shows the TSX it
// mirrors and the PulsePoint files that should behave the same. This is about
// what a component is — props, children, composition, identity — not about how
// a change reaches the DOM.
//
// The pages are served as component definitions: each file is registered
// once, as written, and the runtime instantiates the components
// (ts/ComponentTemplates.ts). What is written on a tag is a prop and nothing
// else.
//
// A rung marked `it.todo` has no spelling yet.

const app = createAppHarness();

afterEach(() => app.teardown());

const quiet = () => expect(app.console).toEqual([]);
/** Text with the whitespace around placed children taken out. */
const compact = (selector: string) => text(selector).replace(/\s+/g, "");
const page = (imports: string[], body: string) =>
  imports.map((name) => `<!-- import ${name} from "@/components/${name}.html" -->`).join("\n") + `\n<main>${body}</main>`;

describe("1. a component", () => {
  it("1.1 renders its markup where its tag is written", () => {
    // function Hello() { return <p>Hello</p> }
    // <Hello />
    app.mount({
      "src/components/Hello.html": `<p class="hello">Hello</p>`,
      "src/app/index.html": page(["Hello"], `<x-hello></x-hello>`),
    });
    expect(text(".hello")).toBe("Hello");
    expect($("x-hello")).toBeInstanceOf(customElements.get("x-hello")!);
    expect($("x-hello").firstElementChild).toBe($(".hello"));
    quiet();
  });

  it("1.2 keeps separate state per instance", async () => {
    // function Counter() { const [n, setN] = useState(0); return <button onClick={() => setN(n + 1)}>{n}</button> }
    // <Counter /><Counter />
    app.mount({
      "src/components/Counter.html": `<button class="c" onclick="setN(n + 1)">{n}<script>const [n, setN] = pp.state(0);</script></button>`,
      "src/app/index.html": page(["Counter"], `<x-counter></x-counter><x-counter></x-counter>`),
    });
    await click(".c", 1);
    await click(".c", 1);
    expect(texts(".c")).toEqual(["0", "2"]);
    quiet();
  });

  it("1.3 keeps its state when its parent renders again", async () => {
    // function Page() { const [t, setT] = useState(0); return <><button onClick={() => setT(t + 1)}>{t}</button><Counter /></> }
    app.mount({
      "src/components/Counter.html": `<button class="c" onclick="setN(n + 1)">{n}<script>const [n, setN] = pp.state(0);</script></button>`,
      "src/app/index.html": page(["Counter"], `<button id="t" onclick="setT(t + 1)">{t}</button><x-counter></x-counter>
        <script>const [t, setT] = pp.state(0);</script>`),
    });
    await click(".c");
    await click("#t");
    expect(text(".c")).toBe("1");
    expect(text("#t")).toBe("1");
    quiet();
  });
});

describe("2. props", () => {
  it("2.1 reads a string prop", () => {
    // function Greeting({ name }) { return <p>Hello {name}</p> }
    // <Greeting name="Ada" />
    app.mount({
      "src/components/Greeting.html": `<p class="g">Hello {pp.props.name}</p>`,
      "src/app/index.html": page(["Greeting"], `<x-greeting name="Ada"></x-greeting>`),
    });
    expect(text(".g")).toBe("Hello Ada");
    quiet();
  });

  it("2.2 a prop is not an attribute of the root unless the component writes it there", () => {
    // function Greeting({ name }) { return <p>Hello {name}</p> }   →   <p>Hello Ada</p>, never <p name="Ada">
    app.mount({
      "src/components/Greeting.html": `<p class="g">Hello {pp.props.name}</p>`,
      "src/app/index.html": page(["Greeting"], `<x-greeting name="Ada"></x-greeting>`),
    });
    expect(text(".g")).toBe("Hello Ada");
    expect($(".g").hasAttribute("name")).toBe(false);
    quiet();
  });

  it("2.3 receives numbers, booleans, objects and arrays with their types", () => {
    // <Stat count={5} active={false} user={{ name: "Ann" }} tags={["a", "b"]} />
    app.mount({
      "src/components/Stat.html": `<p class="s">{typeof p.count}:{p.count}|{typeof p.active}:{String(p.active)}|{p.user.name}|{p.tags.length}
        <script>const p = pp.props;</script></p>`,
      "src/app/index.html": page(["Stat"], `<x-stat count="{5}" active="{false}" user="{user}" tags="{tags}"></x-stat>
        <script>const user = { name: "Ann" }; const tags = ["a", "b"];</script>`),
    });
    expect(text(".s")).toBe("number:5|boolean:false|Ann|2");
    quiet();
  });

  it("2.4 follows a prop when the parent's state changes", async () => {
    // <Greeting name={name} />
    app.mount({
      "src/components/Greeting.html": `<p class="g">Hello {pp.props.name}</p>`,
      "src/app/index.html": page(["Greeting"], `<x-greeting name="{name}"></x-greeting><button id="b" onclick="setName('Bo')">b</button>
        <script>const [name, setName] = pp.state("Ada");</script>`),
    });
    await click("#b");
    expect(text(".g")).toBe("Hello Bo");
    quiet();
  });

  it("2.5 falls back to a default", () => {
    // function Tag({ size = "md" }) { return <span>{size}</span> }
    app.mount({
      "src/components/Tag.html": `<span class="t">{size}<script>const { size = "md" } = pp.props;</script></span>`,
      "src/app/index.html": page(["Tag"], `<x-tag></x-tag><x-tag size="lg"></x-tag>`),
    });
    expect(texts(".t")).toEqual(["md", "lg"]);
    quiet();
  });

  it("2.6 gives a prop to an element below the root, and only to it", async () => {
    // function Field({ value }) { return <label><input value={value} /></label> }
    // <Field value={v} />
    app.mount({
      "src/components/Field.html": `<label class="f"><input class="i" value="{pp.props.value}"></label>`,
      "src/app/index.html": page(["Field"], `<x-field value="{v}"></x-field><button id="b" onclick="setV('two')">b</button>
        <script>const [v, setV] = pp.state("one");</script>`),
    });
    expect($<HTMLInputElement>(".i").value).toBe("one");
    await click("#b");
    expect($<HTMLInputElement>(".i").value).toBe("two");
    expect($(".f").hasAttribute("value")).toBe(false);
    quiet();
  });

  it("2.7 the component decides which element a native attribute goes to", () => {
    // function Field({ id, className }) { return <label className="wrap"><input id={id} className={className} /></label> }
    // <Field id="email" className="wide" />
    app.mount({
      "src/components/Field.html": `<label class="wrap"><input id="{pp.props.id}" class="{pp.props.class}"></label>`,
      "src/app/index.html": page(["Field"], `<x-field id="email" class="wide"></x-field>`),
    });
    expect($("input").id).toBe("email");
    expect($("input").className).toBe("wide");
    expect($("label").id).toBe("");
    expect($("label").className).toBe("wrap");
    quiet();
  });

  it("2.8 spreads the rest of its props onto an element it chooses", () => {
    // function Btn({ tone, ...rest }) { return <button {...rest} data-tone={tone} /> }
    // <Btn tone="red" title="Save" disabled />
    app.mount({
      "src/components/Btn.html": `<span class="wrap"><button class="b" {...rest} data-tone="{tone}">go</button>
        <script>const { tone, ...rest } = pp.props;</script></span>`,
      "src/app/index.html": page(["Btn"], `<x-btn tone="red" title="Save" disabled></x-btn>`),
    });
    expect($(".b").getAttribute("title")).toBe("Save");
    expect($<HTMLButtonElement>(".b").disabled).toBe(true);
    expect($(".b").getAttribute("data-tone")).toBe("red");
    expect($(".b").hasAttribute("tone")).toBe(false);
    // What the tag wrote is a prop and no attribute of the root.
    expect($(".wrap").getAttributeNames()).toEqual(["class"]);
    quiet();
  });
});

describe("3. events and callbacks", () => {
  it("3.1 calls a callback prop with the parent's current state", async () => {
    // function Pick({ onPick }) { return <button onClick={() => onPick("x")}>pick</button> }
    // <Pick onPick={(v) => setLog(log + v)} />
    app.mount({
      "src/components/Pick.html": `<span><button class="p" onclick="pp.props.onPick('x')">pick</button></span>`,
      "src/app/index.html": page(["Pick"], `<i id="log">{log}</i><x-pick on-pick="{(v) => setLog(log + v)}"></x-pick>
        <script>const [log, setLog] = pp.state("");</script>`),
    });
    await click(".p");
    await click(".p");
    expect(text("#log")).toBe("xx");
    quiet();
  });

  it("3.2 onClick on a component is a prop, and fires only where the component puts it", async () => {
    // function Row({ onClick }) { return <div><button className="a" onClick={onClick}>a</button><button className="b">b</button></div> }
    // <Row onClick={() => setN(n + 1)} />        clicking "b" does nothing
    app.mount({
      "src/components/Row.html": `<div class="row"><button class="a" onclick="pp.props.onclick?.(event)">a</button><button class="b">b</button></div>`,
      "src/app/index.html": page(["Row"], `<i id="n">{n}</i><x-row onclick="{() => setN(n + 1)}"></x-row>
        <script>const [n, setN] = pp.state(0);</script>`),
    });
    await click(".b");
    expect(text("#n")).toBe("0");
    await click(".a");
    expect(text("#n")).toBe("1");
    quiet();
  });

  it("3.3 lifts state up: one child writes, a sibling reads", async () => {
    // <Input value={v} onChange={setV} /><Echo value={v} />
    app.mount({
      "src/components/Input.html": `<label><input class="i" value="{pp.props.value}" oninput="pp.props.onChange(event.currentTarget.value)"></label>`,
      "src/components/Echo.html": `<p class="e">{pp.props.value}</p>`,
      "src/app/index.html": page(["Input", "Echo"], `<x-input value="{v}" on-change="{setV}"></x-input><x-echo value="{v}"></x-echo>
        <script>const [v, setV] = pp.state("a");</script>`),
    });
    const input = $<HTMLInputElement>(".i");
    input.value = "ab";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    expect(text(".e")).toBe("ab");
    quiet();
  });
});

describe("4. children", () => {
  it("4.1 places children, which stay in their writer's scope", async () => {
    // function Card({ children }) { return <section>{children}</section> }
    // <Card><b>{count}</b></Card>
    app.mount({
      "src/components/Card.html": `<section class="card"><slot /></section>`,
      "src/app/index.html": page(["Card"], `<x-card><b class="n">{count}</b></x-card><button id="b" onclick="setCount(count + 1)">b</button>
        <script>const [count, setCount] = pp.state(0);</script>`),
    });
    await click("#b");
    expect(text(".card .n")).toBe("1");
    quiet();
  });

  it("4.2 takes props and children together, with state of its own", async () => {
    // function Panel({ title, children }) { const [open, setOpen] = useState(true); … }
    app.mount({
      "src/components/Panel.html": `<section class="panel"><h2 onclick="setOpen(!open)">{pp.props.title}</h2><div class="body" hidden="{!open}"><slot /></div>
        <script>const [open, setOpen] = pp.state(true);</script></section>`,
      "src/app/index.html": page(["Panel"], `<x-panel title="{title}"><b class="n">{count}</b></x-panel>
        <button id="b" onclick="setCount(count + 1); setTitle('T' + count)">b</button>
        <script>const [count, setCount] = pp.state(0); const [title, setTitle] = pp.state("T");</script>`),
    });
    await click("h2");
    await click("#b");
    expect(text("h2")).toBe("T0");
    expect(text(".n")).toBe("1");
    expect($(".body").hidden).toBe(true);
    quiet();
  });

  it("4.3 a component passed as children gets its props from the writer", async () => {
    // <Card><Greeting name={name} /></Card>
    app.mount({
      "src/components/Card.html": `<section class="card"><slot /><script>const name = "the card's";</script></section>`,
      "src/components/Greeting.html": `<p class="g">Hello {pp.props.name}</p>`,
      "src/app/index.html": page(["Card", "Greeting"], `<x-card><x-greeting name="{name}"></x-greeting></x-card><button id="b" onclick="setName('Bo')">b</button>
        <script>const [name, setName] = pp.state("Ada");</script>`),
    });
    expect(text(".g")).toBe("Hello Ada");
    await click("#b");
    expect(text(".g")).toBe("Hello Bo");
    quiet();
  });

  it("4.4 renders its fallback when it is given no children", () => {
    // function Card({ children }) { return <section>{children ?? <i>Empty</i>}</section> }
    app.mount({
      "src/components/Card.html": `<section class="card"><slot><i>Empty</i></slot></section>`,
      "src/app/index.html": page(["Card"], `<x-card></x-card><x-card><b>Full</b></x-card>`),
    });
    expect(texts(".card")).toEqual(["Empty", "Full"]);
    quiet();
  });

  it("4.5 knows whether it was given children", () => {
    // function Card({ children }) { return <section className={children ? "has" : "none"}>{children}</section> }
    app.mount({
      "src/components/Card.html": `<section><p class="k">{pp.props.children ? "has" : "none"}</p><slot /></section>`,
      "src/app/index.html": page(["Card"], `<x-card></x-card><x-card><b>Full</b></x-card>`),
    });
    expect(texts(".k")).toEqual(["none", "has"]);
    quiet();
  });

  it("4.6 takes markup in more than one prop (named slots)", async () => {
    // function Layout({ header, children }) { return <div><header>{header}</header><main>{children}</main></div> }
    // <Layout header={<h1>{title}</h1>}><p>{count}</p></Layout>
    app.mount({
      "src/components/Layout.html": `<div class="layout"><header><slot name="header" /></header><article><slot /></article></div>`,
      "src/app/index.html": page(["Layout"], `<x-layout><h1 slot="header">{title}</h1><p class="n">{count}</p></x-layout>
        <button id="b" onclick="setCount(count + 1); setTitle('Two')">b</button>
        <script>const [count, setCount] = pp.state(0); const [title, setTitle] = pp.state("One");</script>`),
    });
    await click("#b");
    expect(text("header h1")).toBe("Two");
    expect(text("article .n")).toBe("1");
    expect($("article h1")).toBeNull();
    quiet();
  });

  it("4.7 hands values to its children (render prop)", async () => {
    // function List({ rows, children }) { return <ul>{rows.map((row, i) => <li key={row.id}>{children(row, i)}</li>)}</ul> }
    // <List rows={rows}>{(row, i) => <b>{i + 1}/{total}: {row.name}</b>}</List>
    app.mount({
      "src/components/List.html": `<ul><template pp-for="(row, i) in pp.props.rows"><li class="li" key="{row.id}"><slot row="{row}" index="{i}" /></li></template></ul>`,
      "src/app/index.html": page(["List"], `<x-list rows="{rows}"><template let="row, index"><b>{index + 1}/{total}: {row.name}</b></template></x-list>
        <button id="add" onclick="setRows([...rows, { id: 3, name: 'three' }])">a</button>
        <button id="ren" onclick="setRows(rows.map((r) => (r.id === 1 ? { ...r, name: 'ONE' } : r)))">r</button>
        <script>const [rows, setRows] = pp.state([{ id: 1, name: "one" }, { id: 2, name: "two" }]); const total = rows.length;</script>`),
    });
    await settle();
    expect(texts(".li")).toEqual(["1/2: one", "2/2: two"]);
    await click("#add");
    expect(texts(".li")).toEqual(["1/3: one", "2/3: two", "3/3: three"]);
    await click("#ren");
    expect(texts(".li")).toEqual(["1/3: ONE", "2/3: two", "3/3: three"]);
    quiet();
  });
});

describe("5. composition", () => {
  it("5.1 a component whose whole output is another component", async () => {
    // function Spotlight({ children }) { return <Card title="Spotlight">{children}</Card> }
    app.mount({
      "src/components/Card.html": `<section class="card"><h2>{pp.props.title}</h2><slot /></section>`,
      "src/components/Spotlight.html": `<!-- import Card from "@/components/Card.html" -->
        <x-card title="Spotlight"><slot /></x-card>`,
      "src/app/index.html": page(["Spotlight"], `<x-spotlight><b class="n">{count}</b></x-spotlight><button id="b" onclick="setCount(count + 1)">b</button>
        <script>const [count, setCount] = pp.state(0);</script>`),
    });
    await click("#b");
    expect(text(".card h2")).toBe("Spotlight");
    expect(text(".card .n")).toBe("1");
    quiet();
  });

  it("5.2 forwards its own props to the component it renders", async () => {
    // function DangerButton({ label, onPick }) { return <Button tone="red" label={label} onPick={onPick} /> }
    app.mount({
      "src/components/Button.html": `<span><button class="b" data-tone="{pp.props.tone}" onclick="pp.props.onPick()">{pp.props.label}</button></span>`,
      "src/components/DangerButton.html": `<!-- import Button from "@/components/Button.html" -->
        <x-button tone="red" label="{pp.props.label}" on-pick="{pp.props.onPick}"></x-button>`,
      "src/app/index.html": page(["DangerButton"], `<i id="n">{n}</i><x-danger-button label="{'Delete ' + n}" on-pick="{() => setN(n + 1)}"></x-danger-button>
        <script>const [n, setN] = pp.state(0);</script>`),
    });
    await click(".b");
    expect(text("#n")).toBe("1");
    expect(text(".b")).toBe("Delete 1");
    expect($(".b").getAttribute("data-tone")).toBe("red");
    quiet();
  });

  it("5.3 returns several roots (a fragment)", async () => {
    // function Pair({ label }) { const [n, setN] = useState(0); return <><dt>{label}</dt><dd onClick={() => setN(n + 1)}>{n}</dd></> }
    app.mount({
      "src/components/Pair.html": `<dt class="dt">{pp.props.label}</dt><dd class="dd" onclick="setN(n + 1)">{n}</dd>
        <script>const [n, setN] = pp.state(0);</script>`,
      "src/app/index.html": page(["Pair"], `<dl><x-pair label="{label}"></x-pair></dl><button id="b" onclick="setLabel('Team')">b</button>
        <script>const [label, setLabel] = pp.state("Role");</script>`),
    });
    await click(".dd");
    await click("#b");
    expect(text(".dt")).toBe("Team");
    expect(text(".dd")).toBe("1");
    quiet();
  });
});

describe("6. conditions and lists", () => {
  it("6.1 mounts and unmounts a component on a condition, fresh each time", async () => {
    // {show && <Counter />}
    app.mount({
      "src/components/Counter.html": `<button class="c" onclick="setN(n + 1)">{n}<script>const [n, setN] = pp.state(0);</script></button>`,
      "src/app/index.html": page(["Counter"], `<button id="t" onclick="setShow(!show)">t</button>
        <template pp-for="k in (show ? [1] : [])"><x-counter key="{k}"></x-counter></template>
        <script>const [show, setShow] = pp.state(true);</script>`),
    });
    await click(".c");
    await click("#t");
    expect($(".c")).toBeNull();
    await click("#t");
    expect(text(".c")).toBe("0");
    quiet();
  });

  it("6.2 renders one of two components and switches between them", async () => {
    // {mode === "a" ? <A /> : <B />}
    app.mount({
      "src/components/A.html": `<p class="a">A</p>`,
      "src/components/B.html": `<p class="b">B</p>`,
      "src/app/index.html": page(["A", "B"], `<button id="t" onclick="setMode(mode === 'a' ? 'b' : 'a')">t</button>
        <template pp-for="k in (mode === 'a' ? [1] : [])"><x-a key="{k}"></x-a></template>
        <template pp-for="k in (mode === 'b' ? [1] : [])"><x-b key="{k}"></x-b></template>
        <script>const [mode, setMode] = pp.state("a");</script>`),
    });
    expect($$(".a, .b").map((el) => el.className)).toEqual(["a"]);
    await click("#t");
    expect($$(".a, .b").map((el) => el.className)).toEqual(["b"]);
    quiet();
  });

  it("6.3 renders a keyed list of components and keeps each one's state through a reorder", async () => {
    // {rows.map((row) => <Row key={row.id} label={row.name} onDrop={() => drop(row.id)} />)}
    app.mount({
      "src/components/Row.html": `<li class="row"><b class="l">{pp.props.label}</b><button class="inc" onclick="setN(n + 1)">{n}</button><button class="x" onclick="pp.props.onDrop()">x</button>
        <script>const [n, setN] = pp.state(0);</script></li>`,
      "src/app/index.html": page(["Row"], `<button id="rev" onclick="setRows([...rows].reverse())">r</button>
        <ul><template pp-for="row in rows"><x-row key="{row.id}" label="{row.name}" on-drop="{() => setRows(rows.filter((r) => r.id !== row.id))}"></x-row></template></ul>
        <script>const [rows, setRows] = pp.state([{ id: 1, name: "one" }, { id: 2, name: "two" }, { id: 3, name: "three" }]);</script>`),
    });
    await click(".inc", 0);
    await click("#rev");
    expect(texts(".l")).toEqual(["three", "two", "one"]);
    expect(texts(".inc")).toEqual(["0", "0", "1"]);
    await click(".x", 1);
    expect(texts(".l")).toEqual(["three", "one"]);
    quiet();
  });

  it("6.4 resets a component when its key changes", async () => {
    // <Counter key={userId} />
    app.mount({
      "src/components/Counter.html": `<button class="c" onclick="setN(n + 1)">{n}<script>const [n, setN] = pp.state(0);</script></button>`,
      "src/app/index.html": page(["Counter"], `<button id="u" onclick="setUser(user + 1)">u</button><x-counter key="{user}"></x-counter>
        <script>const [user, setUser] = pp.state(1);</script>`),
    });
    await click(".c");
    expect(text(".c")).toBe("1");
    await click("#u");
    expect(text(".c")).toBe("0");
    quiet();
  });

  it("6.5 renders itself (a tree whose depth is data)", async () => {
    // function Tree({ nodes }) { return <ul>{nodes.map((n) => <li key={n.id}>{n.id}<Tree nodes={n.kids ?? []} /></li>)}</ul> }
    app.mount({
      "src/components/Tree.html": `<!-- import Tree from "@/components/Tree.html" -->
        <ul><template pp-for="n in pp.props.nodes"><li key="{n.id}"><span class="n">{n.id}</span><x-tree nodes="{n.kids ?? []}"></x-tree></li></template></ul>`,
      "src/app/index.html": page(["Tree"], `<x-tree nodes="{nodes}"></x-tree>
        <script>const nodes = [{ id: "a", kids: [{ id: "a1", kids: [{ id: "a1x" }] }] }, { id: "b" }];</script>`),
    });
    await settle();
    expect(texts(".n")).toEqual(["a", "a1", "a1x", "b"]);
    quiet();
  });

  it("6.6 picks the component to render from a value", async () => {
    // const Tag = kind === "note" ? Note : Alert; <Tag text={text}>!</Tag>
    app.mount({
      "src/components/Note.html": `<p class="note">{pp.props.text}<slot /><button class="n" onclick="setN(n + 1)">{n}</button><script>const [n, setN] = pp.state(0);</script></p>`,
      "src/components/Alert.html": `<strong class="alert">{pp.props.text}<slot /></strong>`,
      "src/app/index.html": page(["Note", "Alert"], `<x-dynamic is="{kind}" text="{text}"><i>{mark}</i></x-dynamic>
        <button id="k" onclick="setKind(kind === 'Note' ? 'Alert' : 'Note')">k</button>
        <button id="t" onclick="setText('bye')">t</button>
        <script>const [kind, setKind] = pp.state("Note"); const [text, setText] = pp.state("hi"); const mark = "!";</script>`),
    });
    await settle();
    expect(compact(".note")).toBe("hi!0");
    expect($(".alert")).toBeNull();
    await click(".n");
    await click("#t");
    expect(compact(".note")).toBe("bye!1");
    await click("#k");
    expect($(".note")).toBeNull();
    expect(compact(".alert")).toBe("bye!");
    await click("#k");
    expect(compact(".note")).toBe("bye!0");
    quiet();
  });
});

describe("7. refs and context", () => {
  it("7.1 hands the parent a ref to an element the component chooses", async () => {
    // function Field({ inputRef }) { return <label><input ref={inputRef} /></label> }
    // const box = useRef(null); <Field inputRef={box} /><button onClick={() => box.current.focus()} />
    app.mount({
      "src/components/Field.html": `<label><input class="i" pp-ref="{pp.props.inputRef}"></label>`,
      "src/app/index.html": page(["Field"], `<x-field input-ref="{box}"></x-field><button id="f" onclick="box.current.focus()">f</button>
        <script>const box = pp.ref(null);</script>`),
    });
    await settle();
    await click("#f");
    expect(document.activeElement).toBe($(".i"));
    quiet();
  });

  it("7.2 reads context provided above it, through children", async () => {
    (globalThis as any).Theme = null;
    // <Theme.Provider value={theme}><Card><Label /></Card></Theme.Provider>
    app.mount({
      "src/components/Card.html": `<section class="card"><slot /></section>`,
      "src/components/Label.html": `<p class="lbl">{theme}<script>const theme = pp.context(globalThis.Theme);</script></p>`,
      "src/app/index.html": page(["Card", "Label"], `<globalThis.Theme.Provider value="{theme}"><x-card><x-label></x-label></x-card></globalThis.Theme.Provider>
        <button id="b" onclick="setTheme('dark')">b</button>
        <script>globalThis.Theme ??= pp.createContext("none"); const [theme, setTheme] = pp.state("light");</script>`),
    });
    await settle();
    expect(text(".lbl")).toBe("light");
    await click("#b");
    expect(text(".lbl")).toBe("dark");
    delete (globalThis as any).Theme;
    quiet();
  });
});
