import { afterEach, describe, expect, it } from "vitest";

import { siteCount } from "../ComponentTemplates.js";
import { $, $$, click, createAppHarness, settle, text, texts } from "./fixtures/app-harness.js";

// Edge cases of the React component model, on pages served as component
// definitions (see ReactComponentLadder.test.ts for the model itself). Each
// case names the TSX it mirrors.

const app = createAppHarness();

afterEach(() => app.teardown());

const quiet = () => expect(app.console).toEqual([]);
const compact = (selector: string) => text(selector).replace(/\s+/g, "");
const compacts = (selector: string) => texts(selector).map((value) => value.replace(/\s+/g, ""));
const page = (imports: string[], body: string) =>
  imports.map((name) => `<!-- import ${name} from "@/components/${name}.html" -->`).join("\n") + `\n<main>${body}</main>`;

const BUTTON = `<button class="{'btn ' + (pp.props.class ?? '')}" type="button" disabled="{pp.props.disabled}" onclick="pp.props.onclick?.(event)"><slot /></button>`;

describe("a component whose root reads its own props", () => {
  it("is the canonical button: class, disabled, onClick and children", async () => {
    // function Button({ className, disabled, onClick, children }) {
    //   return <button className={"btn " + (className ?? "")} disabled={disabled} onClick={onClick}>{children}</button> }
    app.mount({
      "src/components/Button.html": BUTTON,
      "src/app/index.html": page(["Button"], `<x-button class="primary" disabled="{busy}" onclick="setN(n + 1)">Save {n}</x-button>
        <button id="busy" onclick="setBusy(!busy)">b</button>
        <script>const [n, setN] = pp.state(0); const [busy, setBusy] = pp.state(false);</script>`),
    });
    await settle();
    expect($(".btn").className).toBe("btn primary");
    await click(".btn");
    expect(compact(".btn")).toBe("Save1");
    await click("#busy");
    expect($<HTMLButtonElement>(".btn").disabled).toBe(true);
    await click("#busy");
    expect($<HTMLButtonElement>(".btn").disabled).toBe(false);
    quiet();
  });

  it("runs its own root handler in its own scope when served under the inert name", async () => {
    // A server compiling the page writes `pp-onclick`, which the browser never compiles.
    app.mount({
      "src/components/Pick.html": `<button class="pick" type="button" pp-onclick="setN(n + 1); pp.props.onPick(n + 1)">{n}<script>const [n, setN] = pp.state(0);</script></button>`,
      "src/app/index.html": page(["Pick"], `<x-pick on-pick="{setSeen}"></x-pick><i id="seen">{seen}</i><script>const [seen, setSeen] = pp.state(0); const n = 100;</script>`),
    });
    await settle();
    await click(".pick");
    await click(".pick");
    expect(compact(".pick")).toBe("2");
    expect(text("#seen")).toBe("2");
    expect($(".pick").hasAttribute("onclick")).toBe(false);
    quiet();
  });

  it("gives each instance in a keyed list its own root bindings", async () => {
    // {tabs.map((tab) => <Button key={tab} className={tab === active ? "on" : ""} onClick={() => setActive(tab)}>{tab}</Button>)}
    app.mount({
      "src/components/Button.html": BUTTON,
      "src/app/index.html": page(["Button"], `<template pp-for="tab in tabs"><x-button key="{tab}" class="{tab === active ? 'on' : ''}" onclick="setActive(tab)">{tab}</x-button></template>
        <script>const tabs = ["a", "b", "c"]; const [active, setActive] = pp.state("a");</script>`),
    });
    await settle();
    const classes = () => $$(".btn").map((el) => el.className.trim());
    expect(classes()).toEqual(["btn on", "btn", "btn"]);
    await click(".btn", 2);
    expect(classes()).toEqual(["btn", "btn", "btn on"]);
    expect(compacts(".btn")).toEqual(["a", "b", "c"]);
    quiet();
  });

  it("spreads the rest of its props onto its own root", async () => {
    // function Chip({ tone, ...rest }) { return <span {...rest} data-tone={tone} /> }
    app.mount({
      "src/components/Chip.html": `<span class="chip" {...rest} data-tone="{tone}">chip<script>const { tone, ...rest } = pp.props;</script></span>`,
      "src/app/index.html": page(["Chip"], `<x-chip tone="red" title="{label}" aria-label="{label}"></x-chip><button id="b" onclick="setLabel('two')">b</button>
        <script>const [label, setLabel] = pp.state("one");</script>`),
    });
    await settle();
    expect($(".chip").getAttribute("title")).toBe("one");
    expect($(".chip").getAttribute("data-tone")).toBe("red");
    await click("#b");
    expect($(".chip").getAttribute("title")).toBe("two");
    expect($(".chip").hasAttribute("tone")).toBe(false);
    quiet();
  });

  it("is a <tr> in a table loop, with a class of its own", async () => {
    // function Row({ row, selected, onPick }) { return <tr className={selected ? "sel" : ""} onClick={onPick}><td>{row.name}</td></tr> }
    app.mount({
      "src/components/Row.html": `<tr class="{pp.props.selected ? 'row sel' : 'row'}" onclick="pp.props.onPick()"><td class="c">{pp.props.row.name}</td></tr>`,
      "src/app/index.html": page(["Row"], `<table><tbody><template pp-for="row in rows"><x-row key="{row.id}" row="{row}" selected="{row.id === picked}" on-pick="{() => setPicked(row.id)}"></x-row></template></tbody></table>
        <script>const rows = [{ id: 1, name: "one" }, { id: 2, name: "two" }]; const [picked, setPicked] = pp.state(1);</script>`),
    });
    await settle();
    expect($$("tbody tr").map((tr) => tr.className)).toEqual(["row sel", "row"]);
    expect($$("tbody .c").length).toBe(2);
    await click(".c", 1);
    expect($$("tbody tr").map((tr) => tr.className)).toEqual(["row", "row sel"]);
    quiet();
  });
});

describe("props", () => {
  it("does not re-render a child whose props are the same values", async () => {
    // React.memo(Child): a parent render that changes nothing the child is given skips it
    (globalThis as any).__renders = 0;
    app.mount({
      "src/components/Child.html": `<p class="c">{pp.props.label}<script>globalThis.__renders++;</script></p>`,
      "src/app/index.html": page(["Child"], `<x-child label="{label}" on-pick="{pick}"></x-child><button id="t" onclick="setT(t + 1)">{t}</button>
        <script>const [t, setT] = pp.state(0); const label = "same"; const pick = pp.memo(() => () => {}, []);</script>`),
    });
    await settle();
    const mounted = (globalThis as any).__renders;
    await click("#t");
    await click("#t");
    expect((globalThis as any).__renders).toBe(mounted);
    delete (globalThis as any).__renders;
    quiet();
  });

  it("passes through empty, zero, false, null and undefined", async () => {
    app.mount({
      "src/components/Show.html": `<p class="s">{pp.props.v === null ? "null" : typeof pp.props.v}:{String(pp.props.v)}</p>`,
      "src/app/index.html": page(["Show"], `<x-show v="{values[i]}"></x-show><button id="n" onclick="setI(i + 1)">n</button>
        <script>const values = ["", 0, false, null, undefined, "x"]; const [i, setI] = pp.state(0);</script>`),
    });
    await settle();
    const seen = [text(".s")];
    for (let step = 0; step < 5; step++) {
      await click("#n");
      seen.push(text(".s"));
    }
    expect(seen).toEqual(["string:", "number:0", "boolean:false", "null:null", "undefined:undefined", "string:x"]);
    quiet();
  });

  it("reads hyphenated and data- props in camelCase", () => {
    app.mount({
      "src/components/Show.html": `<p class="s">{pp.props.ariaLabel}|{pp.props.dataId}|{pp.props.userName}</p>`,
      "src/app/index.html": page(["Show"], `<x-show aria-label="close" data-id="{7}" user-name="Ann"></x-show>`),
    });
    expect(text(".s")).toBe("close|7|Ann");
    expect($(".s").hasAttribute("aria-label")).toBe(false);
    quiet();
  });

  it("derives state from a prop in an effect", async () => {
    // useEffect(() => setDraft(value), [value])
    app.mount({
      "src/components/Draft.html": `<p class="d">{draft}<button class="e" onclick="setDraft(draft + '!')">e</button>
        <script>const [draft, setDraft] = pp.state(pp.props.value); pp.effect(() => { setDraft(pp.props.value); }, [pp.props.value]);</script></p>`,
      "src/app/index.html": page(["Draft"], `<x-draft value="{v}"></x-draft><button id="b" onclick="setV('two')">b</button>
        <script>const [v, setV] = pp.state("one");</script>`),
    });
    await settle();
    await click(".e");
    expect(compact(".d")).toBe("one!e");
    await click("#b");
    expect(compact(".d")).toBe("twoe");
    quiet();
  });
});

describe("children", () => {
  it("nests the same component inside itself, each with its own children", async () => {
    // <Card title="outer"><Card title="inner"><b>{n}</b></Card></Card>
    app.mount({
      "src/components/Card.html": `<section class="card"><h3>{pp.props.title}</h3><slot /></section>`,
      "src/app/index.html": page(["Card"], `<x-card title="outer"><x-card title="{inner}"><b class="n">{n}</b></x-card></x-card>
        <button id="b" onclick="setN(n + 1); setInner('inner ' + n)">b</button>
        <script>const [n, setN] = pp.state(0); const [inner, setInner] = pp.state("inner");</script>`),
    });
    await settle();
    await click("#b");
    expect(texts("h3")).toEqual(["outer", "inner 0"]);
    expect(text(".card .card .n")).toBe("1");
    quiet();
  });

  it("passes a named slot on to an inner component", async () => {
    // function Page({ title, children }) { return <Layout header={title}>{children}</Layout> }
    app.mount({
      "src/components/Layout.html": `<div class="layout"><header><slot name="header">No title</slot></header><article><slot /></article></div>`,
      "src/components/Shell.html": `<!-- import Layout from "@/components/Layout.html" -->
        <x-layout><template slot="header"><slot name="title" /></template><slot /></x-layout>`,
      "src/app/index.html": page(["Shell"], `<x-shell><h1 slot="title">{title}</h1><p class="n">{n}</p></x-shell>
        <button id="b" onclick="setN(n + 1); setTitle('Two')">b</button>
        <script>const [n, setN] = pp.state(0); const [title, setTitle] = pp.state("One");</script>`),
    });
    await settle();
    await click("#b");
    expect(compact("header")).toBe("Two");
    expect(compact("article")).toBe("1");
    quiet();
  });

  it("puts a component with props and a callback into a named slot", async () => {
    // <Layout header={<Button onClick={() => setN(n + 1)}>{n}</Button>} />
    app.mount({
      "src/components/Layout.html": `<div class="layout"><header><slot name="header" /></header><article><slot>Empty</slot></article></div>`,
      "src/components/Button.html": BUTTON,
      "src/app/index.html": page(["Layout", "Button"], `<x-layout><x-button slot="header" onclick="setN(n + 1)">{n}</x-button></x-layout>
        <script>const [n, setN] = pp.state(0);</script>`),
    });
    await settle();
    await click("header .btn");
    await click("header .btn");
    expect(compact("header .btn")).toBe("2");
    expect(compact("article")).toBe("Empty");
    quiet();
  });

  it("places children under a condition of its own and keeps them current", async () => {
    // function Details({ children }) { const [open, setOpen] = useState(false); return <div>{open && children}</div> }
    app.mount({
      "src/components/Details.html": `<div class="details"><button class="tog" onclick="setOpen(!open)">t</button>
        <template pp-for="k in (open ? [1] : [])"><div class="body" key="{k}"><slot /></div></template>
        <script>const [open, setOpen] = pp.state(false);</script></div>`,
      "src/app/index.html": page(["Details"], `<x-details><b class="n">{n}</b></x-details><button id="b" onclick="setN(n + 1)">b</button>
        <script>const [n, setN] = pp.state(0);</script>`),
    });
    await settle();
    expect($(".body")).toBeNull();
    await click("#b");
    await click(".tog");
    expect(compact(".body")).toBe("1");
    await click("#b");
    expect(compact(".body")).toBe("2");
    await click(".tog");
    expect($(".body")).toBeNull();
    quiet();
  });

  it("hands values to a named render prop beside ordinary children", async () => {
    // <Table rows={rows} renderCell={(row) => <i>{row.name}{suffix}</i>}><caption>{rows.length}</caption></Table>
    app.mount({
      "src/components/Rows.html": `<div class="rows"><p class="cap"><slot /></p><template pp-for="row in pp.props.rows"><p class="cell" key="{row.id}"><slot name="cell" row="{row}" /></p></template></div>`,
      "src/app/index.html": page(["Rows"], `<x-rows rows="{rows}"><template slot="cell" let="row"><i>{row.name}{suffix}</i></template>{rows.length} rows</x-rows>
        <button id="s" onclick="setSuffix('?')">s</button><button id="rev" onclick="setRows([...rows].reverse())">r</button>
        <script>const [rows, setRows] = pp.state([{ id: 1, name: "a" }, { id: 2, name: "b" }]); const [suffix, setSuffix] = pp.state("!");</script>`),
    });
    await settle();
    expect(compacts(".cell")).toEqual(["a!", "b!"]);
    expect(compact(".cap")).toBe("2rows");
    await click("#s");
    expect(compacts(".cell")).toEqual(["a?", "b?"]);
    await click("#rev");
    expect(compacts(".cell")).toEqual(["b?", "a?"]);
    quiet();
  });

  it("lets a render prop's children call the writer's handler with the value they were handed", async () => {
    // <List rows={rows}>{(row) => <button onClick={() => setPicked(row.name)}>{row.name}</button>}</List>
    app.mount({
      "src/components/List.html": `<ul><template pp-for="row in pp.props.rows"><li key="{row.id}"><slot row="{row}" /></li></template></ul>`,
      "src/app/index.html": page(["List"], `<i id="picked">{picked}</i><x-list rows="{rows}"><template let="row"><button class="pick" onclick="setPicked(row.name)">{row.name}</button></template></x-list>
        <script>const rows = [{ id: 1, name: "a" }, { id: 2, name: "b" }]; const [picked, setPicked] = pp.state("");</script>`),
    });
    await settle();
    await click(".pick", 1);
    expect(text("#picked")).toBe("b");
    // The `<slot>` that hands a value over is a `<slot>`, holding the children.
    expect($$("li > slot > button.pick").length).toBe(2);
    expect($("li > slot")!.hasAttribute("style")).toBe(false);
    quiet();
  });

  it("gives a component inside a render prop the value as a prop", async () => {
    // <List rows={rows}>{(row) => <Badge label={row.name} />}</List>
    app.mount({
      "src/components/List.html": `<ul><template pp-for="row in pp.props.rows"><li key="{row.id}"><slot row="{row}" /></li></template></ul>`,
      "src/components/Badge.html": `<b class="badge">{pp.props.label}</b>`,
      "src/app/index.html": page(["List", "Badge"], `<x-list rows="{rows}"><template let="row"><x-badge label="{row.name}"></x-badge></template></x-list>
        <button id="ren" onclick="setRows(rows.map((r) => ({ ...r, name: r.name.toUpperCase() })))">r</button>
        <script>const [rows, setRows] = pp.state([{ id: 1, name: "a" }, { id: 2, name: "b" }]);</script>`),
    });
    await settle();
    expect(texts(".badge")).toEqual(["a", "b"]);
    await click("#ren");
    expect(texts(".badge")).toEqual(["A", "B"]);
    quiet();
  });
});

describe("composition", () => {
  it("wraps a wrapper, forwarding props and children through both", async () => {
    // function A(p) { return <B {...p} tone="red" /> }  function B(p) { return <Button {...p} /> }
    app.mount({
      "src/components/Button.html": `<span><button class="b" data-tone="{pp.props.tone}" onclick="pp.props.onPick()"><slot /></button></span>`,
      "src/components/B.html": `<!-- import Button from "@/components/Button.html" -->
        <x-button tone="{pp.props.tone}" on-pick="{pp.props.onPick}"><slot /></x-button>`,
      "src/components/A.html": `<!-- import B from "@/components/B.html" -->
        <x-b tone="red" on-pick="{pp.props.onPick}"><slot /></x-b>`,
      "src/app/index.html": page(["A"], `<x-a on-pick="{() => setN(n + 1)}">count {n}</x-a><script>const [n, setN] = pp.state(0);</script>`),
    });
    await settle();
    await click(".b");
    await click(".b");
    expect(compact(".b")).toBe("count2");
    expect($(".b").getAttribute("data-tone")).toBe("red");
    quiet();
  });

  it("keeps state in a wrapper whose root is another component", async () => {
    // function Toggle({ children }) { const [on, setOn] = useState(false); return <Card title={on ? "on" : "off"} onPick={() => setOn(!on)}>{children}</Card> }
    app.mount({
      "src/components/Card.html": `<section class="card"><h3 onclick="pp.props.onPick()">{pp.props.title}</h3><slot /></section>`,
      "src/components/Toggle.html": `<!-- import Card from "@/components/Card.html" -->
        <x-card title="{on ? 'on' : 'off'}" on-pick="{() => setOn(!on)}"><slot /></x-card>
        <script>const [on, setOn] = pp.state(false);</script>`,
      "src/app/index.html": page(["Toggle"], `<x-toggle><b class="n">{n}</b></x-toggle><button id="b" onclick="setN(n + 1)">b</button><script>const [n, setN] = pp.state(0);</script>`),
    });
    await settle();
    await click("h3");
    await click("#b");
    expect(text("h3")).toBe("on");
    expect(text(".n")).toBe("1");
    quiet();
  });

  it("renders a fragment of cells in a table row, with props and state", async () => {
    // function Cells({ label }) { const [n, setN] = useState(0); return <><td>{label}</td><td onClick={…}>{n}</td></> }
    app.mount({
      "src/components/Cells.html": `<td class="l">{pp.props.label}</td><td class="n" onclick="setN(n + 1)">{n}</td><script>const [n, setN] = pp.state(0);</script>`,
      "src/app/index.html": page(["Cells"], `<table><tbody><template pp-for="row in rows"><tr key="{row}"><x-cells label="{row + suffix}"></x-cells></tr></template></tbody></table>
        <button id="s" onclick="setSuffix('!')">s</button>
        <script>const rows = ["a", "b"]; const [suffix, setSuffix] = pp.state("");</script>`),
    });
    await settle();
    expect($$("tbody tr td").length).toBe(4);
    await click(".n", 1);
    await click("#s");
    expect(texts(".l")).toEqual(["a!", "b!"]);
    expect(texts(".n")).toEqual(["0", "1"]);
    quiet();
  });
});

describe("spreading props onto a tag", () => {
  it("passes every key of an object on, and a prop written by name wins", async () => {
    // function Primary(props) { return <Button {...props} tone="blue" /> }
    app.mount({
      "src/components/Button.html": `<button class="b" data-tone="{pp.props.tone}" title="{pp.props.title}" onclick="pp.props.onPick(pp.props.value)"><slot /></button>`,
      "src/components/Primary.html": `<!-- import Button from "@/components/Button.html" -->
        <x-button {...pp.props} tone="blue"><slot /></x-button>`,
      "src/app/index.html": page(["Primary"], `<x-primary tone="red" title="{title}" value="{n}" on-pick="{(v) => setN(v + 1)}">n {n}</x-primary>
        <button id="t" onclick="setTitle('two')">t</button>
        <script>const [n, setN] = pp.state(0); const [title, setTitle] = pp.state("one");</script>`),
    });
    await settle();
    expect($(".b").getAttribute("data-tone")).toBe("blue");
    expect($(".b").getAttribute("title")).toBe("one");
    await click(".b");
    await click(".b");
    await click("#t");
    expect(compact(".b")).toBe("n2");
    expect($(".b").getAttribute("title")).toBe("two");
    quiet();
  });

  it("spreads the rest of a destructured object", async () => {
    // function Field({ label, ...input }) { return <label>{label}<Input {...input} /></label> }
    app.mount({
      "src/components/Input.html": `<span class="in">{pp.props.type}:{pp.props.name}:{String(pp.props.label)}</span>`,
      "src/components/Field.html": `<!-- import Input from "@/components/Input.html" -->
        <label class="f">{label}<x-input {...input}></x-input><script>const { label, ...input } = pp.props;</script></label>`,
      "src/app/index.html": page(["Field"], `<x-field label="Email" type="email" name="{name}"></x-field><button id="b" onclick="setName('mail')">b</button>
        <script>const [name, setName] = pp.state("e");</script>`),
    });
    await settle();
    expect(compact(".f")).toBe("Emailemail:e:undefined");
    await click("#b");
    expect(compact(".f")).toBe("Emailemail:mail:undefined");
    quiet();
  });

  it("spreads per row of a list without re-rendering unchanged rows", async () => {
    (globalThis as any).__rows = 0;
    app.mount({
      "src/components/Row.html": `<li class="row">{pp.props.name}:{pp.props.done ? "x" : "-"}<script>globalThis.__rows++;</script></li>`,
      "src/app/index.html": page(["Row"], `<ul><template pp-for="item in items"><x-row key="{item.id}" {...item}></x-row></template></ul>
        <button id="d" onclick="setItems(items.map((it) => (it.id === 2 ? { ...it, done: true } : it)))">d</button>
        <script>const [items, setItems] = pp.state([{ id: 1, name: "a", done: false }, { id: 2, name: "b", done: false }]);</script>`),
    });
    await settle();
    expect(texts(".row")).toEqual(["a:-", "b:-"]);
    const before = (globalThis as any).__rows;
    await click("#d");
    expect(texts(".row")).toEqual(["a:-", "b:x"]);
    expect((globalThis as any).__rows - before).toBe(1);
    delete (globalThis as any).__rows;
    quiet();
  });
});

describe("style and spread are written as in JSX", () => {
  it("binds the style attribute itself, as text and from an object's parts", async () => {
    // <p style={{ color, fontWeight: bold ? 700 : 400 }} />
    app.mount({
      "src/components/Tag.html": `<span class="wrap"><p class="tag" style="{'color: ' + pp.props.color + '; font-weight: ' + (pp.props.bold ? 700 : 400)}">t</p></span>`,
      "src/app/index.html": page(["Tag"], `<x-tag color="{color}" bold></x-tag><i id="own" style="margin-left: {gap}px">i</i>
        <button id="c" onclick="setColor('blue'); setGap(8)">c</button>
        <script>const [color, setColor] = pp.state("red"); const [gap, setGap] = pp.state(4);</script>`),
    });
    await settle();
    expect($(".tag").style.color).toBe("red");
    expect($(".tag").style.fontWeight).toBe("700");
    expect($("#own").style.marginLeft).toBe("4px");
    await click("#c");
    expect($(".tag").style.color).toBe("blue");
    expect($("#own").style.marginLeft).toBe("8px");
    quiet();
  });

  it("spreads an object onto an element below the root, keeping what is written beside it", async () => {
    // <input {...field} className="in" />
    app.mount({
      "src/components/Field.html": `<label class="f"><input class="in" {...field} /><script>const { label, ...field } = pp.props;</script></label>`,
      "src/app/index.html": page(["Field"], `<x-field label="Email" type="email" name="{name}" placeholder="you"></x-field><button id="b" onclick="setName('mail')">b</button>
        <script>const [name, setName] = pp.state("e");</script>`),
    });
    await settle();
    const input = () => $<HTMLInputElement>(".in");
    expect([input().type, input().name, input().placeholder, input().className]).toEqual(["email", "e", "you", "in"]);
    expect(input().hasAttribute("label")).toBe(false);
    await click("#b");
    expect(input().name).toBe("mail");
    quiet();
  });

  it.each([
    ["two spreads on an element", `<p {...a} {...b}>x</p>`, "takes one spread"],
  ])("refuses %s, and says what to write", (_name, markup, hint) => {
    app.mount({
      "src/components/Inner.html": `<b>i</b>`,
      "src/components/Old.html": `<!-- import Inner from "@/components/Inner.html" -->\n${markup}`,
      "src/app/index.html": page(["Old"], `<x-old></x-old>`),
    });
    expect(app.console.join("\n")).toContain("[PP-ERROR]");
    expect(app.console.join("\n")).toContain(hint);
  });
});

describe("a component handed down as a prop", () => {
  it("renders the component its parent named, with props and children", async () => {
    // function Box({ as: Tag, children }) { return <div><Tag tone="x">{children}</Tag></div> }  <Box as={Link}>go</Box>
    app.mount({
      "src/components/Link.html": `<a class="link" data-tone="{pp.props.tone}"><slot /></a>`,
      "src/components/Chip.html": `<b class="chip" data-tone="{pp.props.tone}"><slot /></b>`,
      "src/components/Box.html": `<div class="box"><x-dynamic is="{pp.props.as}" tone="x"><slot /></x-dynamic></div>`,
      "src/app/index.html": page(["Box", "Link", "Chip"], `<x-box as="{which}">go {n}</x-box>
        <button id="w" onclick="setWhich('Chip')">w</button><button id="n" onclick="setN(n + 1)">n</button>
        <script>const [which, setWhich] = pp.state("Link"); const [n, setN] = pp.state(0);</script>`),
    });
    await settle();
    expect(compact(".box .link")).toBe("go0");
    await click("#n");
    expect(compact(".box .link")).toBe("go1");
    await click("#w");
    expect($(".link")).toBeNull();
    expect(compact(".box .chip")).toBe("go1");
    expect($(".chip").getAttribute("data-tone")).toBe("x");
    quiet();
  });
});

describe("a named slot is also a prop that says it was filled", () => {
  it("renders the wrapper around a slot only when the slot was given", async () => {
    // function Card({ header, children }) { return <section>{header && <header>{header}</header>}{children}</section> }
    app.mount({
      "src/components/Card.html": `<section class="card"><template pp-for="k in (pp.props.header ? [1] : [])"><header key="{k}"><slot name="header" /></header></template><slot /></section>`,
      "src/app/index.html": page(["Card"], `<x-card><h1 slot="header">{title}</h1>one</x-card><x-card>two</x-card>
        <button id="t" onclick="setTitle('T2')">t</button><script>const [title, setTitle] = pp.state("T");</script>`),
    });
    await settle();
    expect($$("header").length).toBe(1);
    expect(compacts(".card")).toEqual(["Tone", "two"]);
    await click("#t");
    expect(compacts(".card")).toEqual(["T2one", "two"]);
    quiet();
  });
});

describe("error boundaries", () => {
  it("catches a child's render error in the nearest boundary and recovers on reset", async () => {
    // <ErrorBoundary fallback={<p>caught</p>}><Risky value={v} /></ErrorBoundary>
    app.mount({
      "src/components/Risky.html": `<p class="risky">{label}<script>const label = pp.props.value.text;</script></p>`,
      "src/components/Guard.html": `<div class="guard"><template pp-for="k in (error === null ? [1] : [])"><div key="{k}"><slot /></div></template>
        <template pp-for="k in (error === null ? [] : [1])"><p class="caught" key="{k}">caught <button class="retry" onclick="reset()">r</button></p></template>
        <script>const [error, reset] = pp.errorBoundary();</script></div>`,
      "src/app/index.html": page(["Guard", "Risky"], `<x-guard><x-risky value="{value}"></x-risky></x-guard>
        <button id="break" onclick="setValue(null)">b</button><button id="fix" onclick="setValue({ text: 'fine' })">f</button>
        <script>const [value, setValue] = pp.state({ text: "ok" });</script>`),
    });
    await settle();
    expect(text(".risky")).toBe("ok");
    await click("#break");
    expect($(".caught")).not.toBeNull();
    await click("#fix");
    await click(".retry");
    expect($(".caught")).toBeNull();
    expect(text(".risky")).toBe("fine");
  });

});

describe("a component that renders itself", () => {
  const TREE = `<!-- import Tree from "@/components/Tree.html" -->
    <ul><template pp-for="node in pp.props.nodes"><li key="{node.id}">
      <button class="n" onclick="setOpen(open === node.id ? null : node.id)">{node.id}</button>
      <button class="pick" onclick="pp.props.onPick(node.id)">pick</button>
      <template pp-for="k in (open === node.id ? [1] : [])"><x-tree key="{k}" nodes="{node.kids ?? []}" on-pick="{pp.props.onPick}"></x-tree></template>
    </li></template><script>const [open, setOpen] = pp.state(null);</script></ul>`;

  it("keeps state per level and calls back to the page from any depth", async () => {
    app.mount({
      "src/components/Tree.html": TREE,
      "src/app/index.html": page(["Tree"], `<i id="picked">{picked}</i><x-tree nodes="{nodes}" on-pick="{setPicked}"></x-tree>
        <script>const nodes = [{ id: "a", kids: [{ id: "a1", kids: [{ id: "a1x" }] }] }, { id: "b" }]; const [picked, setPicked] = pp.state("");</script>`),
    });
    await settle();
    expect(texts(".n")).toEqual(["a", "b"]);
    await click(".n", 0);
    expect(texts(".n")).toEqual(["a", "a1", "b"]);
    await click(".n", 1);
    expect(texts(".n")).toEqual(["a", "a1", "a1x", "b"]);
    await click(".pick", 2);
    expect(text("#picked")).toBe("a1x");
    await click(".n", 0);
    expect(texts(".n")).toEqual(["a", "b"]);
    quiet();
  });

  it("keeps nothing of a level once it has closed", async () => {
    app.mount({
      "src/components/Tree.html": `<!-- import Tree from "@/components/Tree.html" -->
        <ul><template pp-for="node in pp.props.nodes"><li key="{node.id}">
          <button class="n" onclick="setOpen(open === node.id ? null : node.id)">{node.id}</button>
          <template pp-for="k in (open === node.id ? [1] : [])"><x-tree key="{k}" nodes="{node.kids ?? []}"><template let="node"><i>{node.id}</i></template></x-tree></template>
          <slot node="{node}" />
        </li></template><script>const [open, setOpen] = pp.state(null);</script></ul>`,
      "src/app/index.html": page(["Tree"], `<x-tree nodes="{nodes}"><template let="node"><b>{node.id}</b></template></x-tree>
        <script>const nodes = [{ id: "a", kids: [{ id: "a1", kids: [{ id: "a1x" }] }] }];</script>`),
    });
    await settle();
    const open = async () => {
      await click(".n", 0);
      await click(".n", 1);
      expect(texts(".n")).toEqual(["a", "a1", "a1x"]);
      await click(".n", 0);
      expect(texts(".n")).toEqual(["a"]);
    };
    await open();
    const waiting = siteCount();
    for (let round = 0; round < 5; round++) await open();
    expect(siteCount()).toBe(waiting);
    quiet();
  });

  it("follows data that grows under it", async () => {
    app.mount({
      "src/components/Tree.html": `<!-- import Tree from "@/components/Tree.html" -->
        <ul><template pp-for="node in pp.props.nodes"><li key="{node.id}"><span class="n">{node.id}</span><x-tree nodes="{node.kids ?? []}"></x-tree></li></template></ul>`,
      "src/app/index.html": page(["Tree"], `<x-tree nodes="{nodes}"></x-tree>
        <button id="grow" onclick="setNodes([{ id: 'a', kids: [{ id: 'a1', kids: [{ id: 'a1x' }] }] }, { id: 'b', kids: [{ id: 'b1' }] }])">g</button>
        <script>const [nodes, setNodes] = pp.state([{ id: "a", kids: [{ id: "a1" }] }, { id: "b" }]);</script>`),
    });
    await settle();
    expect(texts(".n")).toEqual(["a", "a1", "b"]);
    await click("#grow");
    expect(texts(".n")).toEqual(["a", "a1", "a1x", "b", "b1"]);
    quiet();
  });

  it("takes children at every level", async () => {
    // function Nest({ depth, children }) { return <div>{depth > 0 ? <Nest depth={depth - 1}>{children}</Nest> : children}</div> }
    app.mount({
      "src/components/Nest.html": `<!-- import Nest from "@/components/Nest.html" -->
        <div class="nest"><template pp-for="k in (pp.props.depth > 0 ? [1] : [])"><x-nest key="{k}" depth="{pp.props.depth - 1}"><slot /></x-nest></template>
        <template pp-for="k in (pp.props.depth > 0 ? [] : [1])"><div class="leaf" key="{k}"><slot /></div></template></div>`,
      "src/app/index.html": page(["Nest"], `<x-nest depth="{2}"><b>{n}</b></x-nest><button id="b" onclick="setN(n + 1)">b</button><script>const [n, setN] = pp.state(0);</script>`),
    });
    await settle();
    expect($$(".nest").length).toBe(3);
    await click("#b");
    expect(compact(".leaf")).toBe("1");
    quiet();
  });
});

describe("a component chosen by a value", () => {
  it("renders nothing for a value that names no component, and is keyed by its choice", async () => {
    app.mount({
      "src/components/A.html": `<p class="a">A<button class="n" onclick="setN(n + 1)">{n}</button><script>const [n, setN] = pp.state(0);</script></p>`,
      "src/components/B.html": `<p class="b">B</p>`,
      "src/app/index.html": page(["A", "B"], `<x-dynamic is="{kinds[i]}"></x-dynamic><button id="n" onclick="setI(i + 1)">n</button>
        <script>const kinds = ["a", "x-b", null, "A"]; const [i, setI] = pp.state(0);</script>`),
    });
    await settle();
    await click(".n");
    expect(compact(".a")).toBe("A1");
    // The tag is the element of the component it was given.
    expect($("x-dynamic > p.a")).not.toBeNull();
    await click("#n");
    expect($$(".a, .b").map((el) => el.className)).toEqual(["b"]);
    expect($("x-dynamic > p.b")).not.toBeNull();
    await click("#n");
    expect($$(".a, .b")).toEqual([]);
    await click("#n");
    expect(compact(".a")).toBe("A0");
    quiet();
  });

  it("picks a component per row of a list", async () => {
    // {items.map((item) => { const Tag = kinds[item.kind]; return <Tag key={item.id} text={item.text} /> })}
    app.mount({
      "src/components/Note.html": `<p class="item note">{pp.props.text}</p>`,
      "src/components/Alert.html": `<strong class="item alert">{pp.props.text}</strong>`,
      "src/app/index.html": page(["Note", "Alert"], `<template pp-for="item in items"><div class="row" key="{item.id}"><x-dynamic is="{item.kind}" text="{item.text}"></x-dynamic></div></template>
        <button id="flip" onclick="setItems(items.map((it) => ({ ...it, kind: it.kind === 'note' ? 'alert' : 'note' })))">f</button>
        <script>const [items, setItems] = pp.state([{ id: 1, kind: "note", text: "one" }, { id: 2, kind: "alert", text: "two" }]);</script>`),
    });
    await settle();
    expect($$(".item").map((el) => `${el.className}:${el.textContent}`)).toEqual(["item note:one", "item alert:two"]);
    await click("#flip");
    expect($$(".item").map((el) => `${el.className}:${el.textContent}`)).toEqual(["item alert:one", "item note:two"]);
    quiet();
  });
});

describe("refs", () => {
  it("binds a pp-ref written on a tag to the component's root element", async () => {
    app.mount({
      "src/components/Field.html": `<label class="field"><input class="i"></label>`,
      "src/app/index.html": page(["Field"], `<x-field pp-ref="{box}"></x-field><i id="tag">{tag}</i><button id="r" onclick="setTag(box.current.className)">r</button>
        <script>const box = pp.ref(null); const [tag, setTag] = pp.state("");</script>`),
    });
    await settle();
    await click("#r");
    expect(text("#tag")).toBe("field");
    quiet();
  });

  it("exposes an imperative handle through a ref prop", async () => {
    // useImperativeHandle(ref, () => ({ reset }))
    app.mount({
      "src/components/Counter.html": `<p class="c">{n}<button class="inc" onclick="setN(n + 1)">+</button>
        <script>const [n, setN] = pp.state(0); pp.imperativeHandle(pp.props.handle, () => ({ reset: () => setN(0) }), []);</script></p>`,
      "src/app/index.html": page(["Counter"], `<x-counter handle="{handle}"></x-counter><button id="reset" onclick="handle.current.reset()">r</button>
        <script>const handle = pp.ref(null);</script>`),
    });
    await settle();
    await click(".inc");
    await click(".inc");
    expect(compact(".c")).toBe("2+");
    await click("#reset");
    expect(compact(".c")).toBe("0+");
    quiet();
  });
});

// const Row = forwardRef((props, ref) => { const own = useRef(); return <tr ref={mergeRefs(own, ref)} className={cls}>…</tr> })
describe("a ref on a tag whose component's root the parser places", () => {
  const page = (row: string, loop = false) => ({
    "src/components/Row.html": `${row}<td class="own">{where}</td><td><button class="ask" onclick="setWhere(own.current ? own.current.className : 'null')">ask</button></td>
      <script>const own = pp.ref(null); const [where, setWhere] = pp.state("unasked");</script></tr>`,
    "src/app/index.html": `<!-- import Row from "@/components/Row.html" -->
      <main><table><tbody>${
        loop
          ? `<template pp-for="id in ids"><x-row key="{id}" pp-ref="{boxes[id]}"></x-row></template>`
          : `<x-row pp-ref="{box}"></x-row>`
      }</tbody></table>
      <p class="caller">{seen}</p>
      <button id="look" onclick="setSeen(${loop ? "ids.map((id) => boxes[id].current ? boxes[id].current.className : 'null').join(' ')" : "box.current ? box.current.className : 'null'"})">look</button>
      <button id="tick" onclick="setTick(tick + 1)">{tick}</button>
      <script>
        const ids = [1, 2];
        const box = pp.ref(null); const boxes = { 1: pp.ref(null), 2: pp.ref(null) };
        const [seen, setSeen] = pp.state("unasked"); const [tick, setTick] = pp.state(0);
      </script></main>`,
  });

  it("is its writer's, beside the root's own ref", async () => {
    app.mount(page(`<tr class="refbox" pp-ref="{own}">`));
    await settle();
    for (let round = 0; round < 2; round++) {
      await click(".ask");
      await click("#look");
      expect(texts(".own")).toEqual(["refbox"]);
      expect(text(".caller")).toBe("refbox");
      await click("#tick");
    }
    expect($("tr")!.hasAttribute("pp-ref")).toBe(false);
    quiet();
  });

  it("reaches a root that has bindings of its own", async () => {
    app.mount(page(`<tr class="{where === 'never' ? '' : 'refbox'}">`));
    await settle();
    await click("#look");
    expect(text(".caller")).toBe("refbox");
    await click("#tick");
    await click("#look");
    expect(text(".caller")).toBe("refbox");
    quiet();
  });

  it("is its writer's beside the own ref of a root the tag's element holds", async () => {
    app.mount({
      "src/components/Box.html": `<div class="refbox" pp-ref="{own}"><span class="own">{where}</span>
        <button class="ask" onclick="setWhere(own.current ? own.current.className : 'null')">ask</button>
        <script>const own = pp.ref(null); const [where, setWhere] = pp.state("unasked");</script></div>`,
      "src/app/index.html": `<!-- import Box from "@/components/Box.html" -->
        <main><template pp-for="id in ids"><x-box key="{id}" pp-ref="{boxes[id]}"></x-box></template><x-box pp-ref="{box}"></x-box>
        <p class="caller">{seen}</p>
        <button id="look" onclick="setSeen([box, boxes[1], boxes[2]].map((ref) => ref.current ? ref.current.className : 'null').join(' '))">look</button>
        <script>const ids = [1, 2]; const box = pp.ref(null); const boxes = { 1: pp.ref(null), 2: pp.ref(null) };
          const [seen, setSeen] = pp.state("unasked");</script></main>`,
    });
    await settle();
    for (const ask of $$(".ask")) (ask as HTMLElement).click();
    await settle();
    await click("#look");
    expect(texts(".own")).toEqual(["refbox", "refbox", "refbox"]);
    expect(text(".caller")).toBe("refbox refbox refbox");
    expect($$("[pp-ref]").length).toBe(0);
    quiet();
  });

  it("is each row's in a loop", async () => {
    app.mount(page(`<tr class="refbox" pp-ref="{own}">`, true));
    await settle();
    await click("#tick");
    for (const ask of $$(".ask")) (ask as HTMLElement).click();
    await settle();
    await click("#look");
    expect(texts(".own")).toEqual(["refbox", "refbox"]);
    expect(text(".caller")).toBe("refbox refbox");
    quiet();
  });

  it("reaches the row through a component that renders only another component", async () => {
    app.mount({
      "src/components/Row.html": `<tr class="refbox"><td class="own">row</td></tr>`,
      "src/components/Outer.html": `<!-- import Row from "@/components/Row.html" --><x-row></x-row>`,
      "src/app/index.html": `<!-- import Outer from "@/components/Outer.html" -->
        <main><table><tbody><x-outer pp-ref="{box}"></x-outer></tbody></table>
        <p class="caller">{seen}</p>
        <button id="look" onclick="setSeen(box.current ? box.current.localName + '.' + box.current.className : 'null')">look</button>
        <button id="tick" onclick="setTick(tick + 1)">{tick}</button>
        <script>const box = pp.ref(null); const [seen, setSeen] = pp.state("unasked"); const [tick, setTick] = pp.state(0);</script></main>`,
    });
    await settle();
    await click("#look");
    expect(text(".caller")).toBe("tr.refbox");
    await click("#tick");
    await click("#look");
    expect(text(".caller")).toBe("tr.refbox");
    expect($("tbody > x-outer > tr.refbox")).not.toBeNull();
    quiet();
  });
});

// function Panel({ children }) { return <section className="panel">{children}</section> }
describe("what a component with no script places", () => {
  const Panel = { "src/components/Panel.html": `<section class="panel"><slot /></section>` };

  // SHOPFRONT-09: the children are their writer's, and keep rendering in its scope.
  it("updates with the state of the component that wrote it", async () => {
    app.mount({
      ...Panel,
      "src/components/Term.html": `<dt>Panel</dt><dd class="probe">{pp.props.open ? "open" : "closed"}</dd>`,
      "src/app/index.html": `<!-- import Panel from "@/components/Panel.html" -->
        <!-- import Term from "@/components/Term.html" -->
        <main><x-panel><button id="toggle" onclick="setOpen(!open)">toggle</button>
          <dl hidden="{!open}"><x-term open="{open}"></x-term><dd class="plain">{open ? "open" : "closed"}</dd></dl></x-panel>
        <script>const [open, setOpen] = pp.state(true);</script></main>`,
    });
    await settle();
    expect(texts(".probe, .plain")).toEqual(["open", "open"]);
    await click("#toggle");
    expect(texts(".probe, .plain")).toEqual(["closed", "closed"]);
    expect($("dl")!.hasAttribute("hidden")).toBe(true);
    quiet();
  });

  // UI-ACCORDION: the first state change must not take the `open` the
  // browser just set for a stale attribute.
  for (const [shape, row] of Object.entries({
    "a row holding a binding": `<details class="row"><summary>Product</summary><p>{label}</p></details>`,
    "a static row with a handler": `<details class="row" ontoggle="setSeen(seen + 1)"><summary>Product</summary><p>Static body.</p></details>`,
  })) {
    it(`keeps the open state the browser set on ${shape}`, async () => {
      app.mount({
        ...Panel,
        "src/app/index.html": `<!-- import Panel from "@/components/Panel.html" -->
          <main><x-panel>${row}</x-panel><button id="bump" onclick="setN(n + 1)">+</button><span class="out">{n}</span>
          <script>const [n, setN] = pp.state(0); const [seen, setSeen] = pp.state(0); const label = "body";</script></main>`,
      });
      await settle();
      const live = () => $("details.row") as HTMLDetailsElement;
      live().open = true; // the user opened it
      for (const expected of ["1", "2"]) {
        await click("#bump");
        await new Promise((r) => setTimeout(r, 20));
        await settle();
        expect(texts(".out")).toEqual([expected]);
        expect(live().open).toBe(true);
      }
      quiet();
    });
  }

  // LEDGER-18: a loop of row components with scripts, written by the page
  // and placed by a component that has none.
  it("updates row components of a loop the page wrote", async () => {
    app.mount({
      "src/components/Body.html": `<tbody class="placed"><slot /></tbody>`,
      "src/components/Row.html": `<tr><th class="lab">{pp.props.label}</th><template pp-for="c in cells"><td key="{c.k}" class="cell">{c.v}</td></template>
        <script>const cells = pp.props.cells ?? [];</script></tr>`,
      "src/app/index.html": `<!-- import Body from "@/components/Body.html" -->
        <!-- import Row from "@/components/Row.html" -->
        <main><button id="bump" onclick="setTick(tick + 1)">bump</button>
        <table><x-body><template pp-for="row in grid"><x-row key="{row.k}" label="{'t' + tick}" cells="{row.cells}"></x-row></template></x-body></table>
        <script>const [tick, setTick] = pp.state(0);
          const grid = [0, 1].map((r) => ({ k: "r" + r, cells: [0, 1].map((c) => ({ k: "c" + c, v: r * 10 + c + tick })) }));</script></main>`,
    });
    await settle();
    expect(texts(".lab")).toEqual(["t0", "t0"]);
    expect(texts(".cell")).toEqual(["0", "1", "10", "11"]);
    for (const tick of [1, 2]) {
      await click("#bump");
      expect(texts(".lab")).toEqual(["t" + tick, "t" + tick]);
      expect(texts(".cell")).toEqual([0, 1, 10, 11].map((v) => String(v + tick)));
    }
    expect($$("template").length).toBe(0);
    expect($$("tbody").length).toBe(1);
    quiet();
  });

  it("renders sibling loops whose rows are fragments", async () => {
    app.mount({
      "src/components/Pair.html": `<tr class="{pp.props.side} head"><td>{pp.props.row.id}</td></tr><tr class="{pp.props.side} body"><td>{pp.props.row.name} {pp.props.tick}</td></tr>`,
      "src/app/index.html": `<!-- import Pair from "@/components/Pair.html" -->
        <main><table><tbody>
          <template pp-for="row in left"><x-pair key="{row.id}" side="l" row="{row}" tick="{tick}"></x-pair></template>
          <template pp-for="row in right"><x-pair key="{row.id}" side="r" row="{row}" tick="{tick}"></x-pair></template>
        </tbody></table>
        <button id="tick" onclick="setTick(tick + 1)">t</button><button id="drop" onclick="setLeft(left.slice(1))">d</button>
        <script>
          const [tick, setTick] = pp.state(0);
          const [left, setLeft] = pp.state([1, 2, 3].map((id) => ({ id, name: "a" + id })));
          const right = [1, 2, 3].map((id) => ({ id, name: "b" + id }));
        </script></main>`,
    });
    await settle();
    await click("#tick");
    await click("#drop");
    expect(texts(".l.body")).toEqual(["a2 1", "a3 1"]);
    expect(texts(".r.body")).toEqual(["b1 1", "b2 1", "b3 1"]);
    expect(texts(".l.head")).toEqual(["2", "3"]);
    quiet();
  });
});

// function Badge({ label }) { return <span>{label}</span> } — no state, and still its own scope.
describe("the markup of a component with no script", () => {
  const page = (badge: string, use: string) => ({
    "src/components/Badge.html": badge,
    "src/app/index.html": `<!-- import Badge from "@/components/Badge.html" -->
      <main>${use}<button id="next" onclick="setLabel(label + '!')">next</button>
      <script>const secret = "page's"; const rows = [{ id: 1, name: "{secret}" }, { id: 2, name: "Bob" }];
        const [label, setLabel] = pp.state("{secret}");</script></main>`,
  });

  for (const [shape, badge, wrap] of [
    ["an element", `<span class="badge" title="{typeof secret}">{typeof secret}:{pp.props.label}</span>`, (tag: string) => tag],
    [
      "a table row",
      `<tr class="badge" title="{typeof secret}"><td>{typeof secret}:{pp.props.label}</td></tr>`,
      (tag: string) => `<table><tbody>${tag}</tbody></table>`,
    ],
  ] as const) {
    it(`is compiled by that component, not by the one that wrote its tag (${shape})`, async () => {
      app.mount(page(badge, wrap(`<x-badge label="{label}"></x-badge>`)));
      await settle();
      // The page's names are not the badge's, and a prop holding braces is
      // the text it is.
      expect(texts(".badge")).toEqual(["undefined:{secret}"]);
      expect($(".badge")!.getAttribute("title")).toBe("undefined");
      await click("#next");
      expect(texts(".badge")).toEqual(["undefined:{secret}!"]);
      quiet();
    });

    it(`is compiled by that component in every row of a loop (${shape})`, async () => {
      app.mount(
        page(badge, wrap(`<template pp-for="row in rows"><x-badge key="{row.id}" label="{row.name}"></x-badge></template>`)),
      );
      await settle();
      expect(texts(".badge")).toEqual(["undefined:{secret}", "undefined:Bob"]);
      await click("#next");
      expect(texts(".badge")).toEqual(["undefined:{secret}", "undefined:Bob"]);
      quiet();
    });
  }
});
