import { afterEach, describe, expect, it } from "vitest";

import {
  $,
  $$,
  click,
  createAppHarness,
  settle,
  text,
  texts,
  type,
} from "./fixtures/app-harness.js";

// React component patterns, written as the `.html` pages and components an app
// would contain and served through the dev router, so each case exercises the
// whole server contract (boundary ids, owner templates, event owners) rather
// than hand-written markup. Each `it` names the React shape it mirrors.
//
// Every case also asserts a silent console: several of the regressions these
// guard against rendered the right text while logging a failed expression.

const app = createAppHarness();

afterEach(() => app.teardown());

const expectQuietConsole = () => expect(app.console).toEqual([]);

describe("props", () => {
  it("re-renders a child when a parent state prop changes, keeping the child's own state", async () => {
    // <Child label={name} />
    app.mount({
      "src/components/Child.html": `<div class="child"><span class="p">{label}</span><span class="own">{n}</span><button class="inc" onclick="setN(n + 1)">+</button>
        <script>const label = pp.props.label; const [n, setN] = pp.state(0);</script></div>`,
      "src/app/index.html": `<!-- import Child from "@/components/Child.html" -->
        <main><button id="rename" onclick="setName('B')">r</button><x-child label="{name}"></x-child>
        <script>const [name, setName] = pp.state('A');</script></main>`,
    });
    await click(".inc");
    await click("#rename");
    expect(text(".p")).toBe("B");
    expect(text(".own")).toBe("1");
    expectQuietConsole();
  });

  it("reads pp.props directly in markup, like props.x in JSX", async () => {
    // function Label(props) { return <b>{props.text.toUpperCase()}</b> }
    app.mount({
      "src/components/Label.html": `<p class="lbl"><b>{pp.props.text.toUpperCase()}</b></p>`,
      "src/app/index.html": `<!-- import Label from "@/components/Label.html" -->
        <main><x-label text="{word}"></x-label><button id="b" onclick="setWord('two')">b</button>
        <script>const [word, setWord] = pp.state('one');</script></main>`,
    });
    expect(text(".lbl")).toBe("ONE");
    await click("#b");
    expect(text(".lbl")).toBe("TWO");
    expectQuietConsole();
  });

  it("keeps a script-less component's markup out of the parent's scope", async () => {
    // A component never sees its parent's variables, only its props.
    app.mount({
      "src/components/Probe.html": `<p class="probe"><span>{typeof secret}</span>/<span>{pp.props.shown}</span></p>`,
      "src/app/index.html": `<!-- import Probe from "@/components/Probe.html" -->
        <main><x-probe shown="yes"></x-probe><script>const secret = 'page only';</script></main>`,
    });
    expect(text(".probe")).toBe("undefined/yes");
    expectQuietConsole();
  });

  it("converts prop types, kebab-case names, and missing props", () => {
    app.mount({
      "src/components/Types.html": `<div class="ty">{typeof count}:{count}|{typeof active}:{String(active)}|{title}|{fallback}|{String(disabled)}
        <script>const { count, active, title, disabled } = pp.props; const fallback = pp.props.missingProp ?? 'dflt';</script></div>`,
      "src/app/index.html": `<!-- import Types from "@/components/Types.html" -->
        <main><x-types count="{5}" active="{false}" title="Hello" disabled></x-types></main>`,
    });
    expect(text(".ty")).toBe("number:5|boolean:false|Hello|dflt|true");
    expectQuietConsole();
  });

  it("falls back to a default for undefined and null props", () => {
    // function D({ size = 'md' }) — `??` also covers null
    app.mount({
      "src/components/D.html": `<span class="d">{size}<script>const size = pp.props.size ?? 'md';</script></span>`,
      "src/app/index.html": `<!-- import D from "@/components/D.html" -->
        <main><x-d size="{undefined}"></x-d><x-d size="{null}"></x-d><x-d size="{'lg'}"></x-d><x-d></x-d></main>`,
    });
    expect(texts(".d")).toEqual(["md", "md", "lg", "md"]);
    expectQuietConsole();
  });

  it("passes a new object prop through to the child", async () => {
    app.mount({
      "src/components/Show.html": `<div class="show">{user.name}-{user.age}<script>const user = pp.props.user;</script></div>`,
      "src/app/index.html": `<!-- import Show from "@/components/Show.html" -->
        <main><button id="b" onclick="setUser({ ...user, age: user.age + 1 })">b</button><x-show user="{user}"></x-show>
        <script>const [user, setUser] = pp.state({ name: 'Ann', age: 30 });</script></main>`,
    });
    await click("#b");
    expect(text(".show")).toBe("Ann-31");
    expectQuietConsole();
  });

  it("interpolates a prop mixing literal text and expressions", async () => {
    app.mount({
      "src/components/M.html": `<span class="m">{pp.props.title}</span>`,
      "src/app/index.html": `<!-- import M from "@/components/M.html" -->
        <main><x-m title="Hello {name}!"></x-m><button id="b" onclick="setName('Bo')">b</button>
        <script>const [name, setName] = pp.state('Al');</script></main>`,
    });
    expect(text(".m")).toBe("Hello Al!");
    await click("#b");
    expect(text(".m")).toBe("Hello Bo!");
    expectQuietConsole();
  });

  it("initializes state from a prop once and ignores later prop changes", async () => {
    // const [v] = useState(props.init)
    app.mount({
      "src/components/S.html": `<div><span class="s">{v}</span><span class="p">{pp.props.init}</span><script>const [v] = pp.state(pp.props.init);</script></div>`,
      "src/app/index.html": `<!-- import S from "@/components/S.html" -->
        <main><x-s init="{init}"></x-s><button id="b" onclick="setInit(init + 1)">b</button>
        <script>const [init, setInit] = pp.state(1);</script></main>`,
    });
    await click("#b");
    expect(text(".s")).toBe("1");
    expect(text(".p")).toBe("2");
    expectQuietConsole();
  });

  it("toggles a boolean attribute the component writes from a prop", async () => {
    app.mount({
      "src/components/Btn.html": `<button class="bt" type="button" disabled="{pp.props.disabled}">go</button>`,
      "src/app/index.html": `<!-- import Btn from "@/components/Btn.html" -->
        <main><x-btn disabled="{busy}"></x-btn><button id="t" onclick="setBusy(!busy)">t</button>
        <script>const [busy, setBusy] = pp.state(true);</script></main>`,
    });
    expect($<HTMLButtonElement>(".bt").disabled).toBe(true);
    await click("#t");
    expect($<HTMLButtonElement>(".bt").disabled).toBe(false);
    expectQuietConsole();
  });

  it("merges a class prop into its own classes and keeps it bound", async () => {
    // <span className={`tag base ${className ?? ""}`}>
    app.mount({
      "src/components/Tag.html": `<span class="tag base {pp.props.class ?? ''}">{txt}<script>const txt = pp.props.txt;</script></span>`,
      "src/app/index.html": `<!-- import Tag from "@/components/Tag.html" -->
        <main><x-tag txt="{a}" class="extra {a}"></x-tag><x-tag txt="b"></x-tag><button id="b" onclick="setA('z')">b</button>
        <script>const [a, setA] = pp.state('q');</script></main>`,
    });
    expect($(".tag").className.trim()).toBe("tag base extra q");
    await click("#b");
    expect(texts(".tag")).toEqual(["z", "b"]);
    expect($(".tag").className.trim()).toBe("tag base extra z");
    expectQuietConsole();
  });
});

describe("callback props", () => {
  it("calls pp.props callbacks from inline handlers with the latest parent state", async () => {
    // <button onClick={() => props.onPick()}>
    app.mount({
      "src/components/Btn.html": `<button class="cb" onclick="pp.props.onPick()">pick</button>`,
      "src/app/index.html": `<!-- import Btn from "@/components/Btn.html" -->
        <main><output id="o">{count}</output><x-btn on-pick="{pick}"></x-btn>
        <script>const [count, setCount] = pp.state(0); function pick() { setCount(count + 1); }</script></main>`,
    });
    for (let i = 0; i < 3; i++) await click(".cb");
    expect(text("#o")).toBe("3");
    expectQuietConsole();
  });

  it("keeps the public API on pp inside inline handlers", async () => {
    app.mount({
      "src/components/Api.html": `<button class="api" onclick="window.__ppApi = [typeof pp.rpc, typeof pp.redirect, typeof pp.props]">a</button>`,
      "src/app/index.html": `<!-- import Api from "@/components/Api.html" --><main><x-api></x-api></main>`,
    });
    await click(".api");
    expect((window as any).__ppApi).toEqual(["function", "function", "object"]);
    delete (window as any).__ppApi;
    expectQuietConsole();
  });

  it("calls a callback prop from a function in the child's script", async () => {
    app.mount({
      "src/components/Btn.html": `<div><button class="cb" onclick="go()">pick</button><script>function go() { pp.props.onPick(1); }</script></div>`,
      "src/app/index.html": `<!-- import Btn from "@/components/Btn.html" -->
        <main><output id="o">{count}</output><x-btn on-pick="{pick}"></x-btn>
        <script>const [count, setCount] = pp.state(0); function pick(d) { setCount(count + d); }</script></main>`,
    });
    for (let i = 0; i < 3; i++) await click(".cb");
    expect(text("#o")).toBe("3");
    expectQuietConsole();
  });

  it("drills a callback through three levels", async () => {
    app.mount({
      "src/components/L3.html": `<button class="l3" onclick="pp.props.onHit()">hit</button>`,
      "src/components/L2.html": `<!-- import L3 from "./L3.html" --><div class="l2"><x-l3 on-hit="{pp.props.onHit}"></x-l3></div>`,
      "src/components/L1.html": `<!-- import L2 from "./L2.html" --><div class="l1"><x-l2 on-hit="{onHit}"></x-l2><script>const { onHit } = pp.props;</script></div>`,
      "src/app/index.html": `<!-- import L1 from "@/components/L1.html" -->
        <main><output id="o">{n}</output><x-l1 on-hit="{() => setN(n + 1)}"></x-l1><script>const [n, setN] = pp.state(0);</script></main>`,
    });
    for (let i = 0; i < 3; i++) await click(".l3");
    expect(text("#o")).toBe("3");
    expectQuietConsole();
  });

  it("lifts state up: one child writes it, a sibling reads it", async () => {
    app.mount({
      "src/components/In.html": `<div><input class="in" value="{pp.props.value}" oninput="pp.props.onChange(event.target.value)" /></div>`,
      "src/components/Out.html": `<p class="out">{pp.props.value.toUpperCase()}</p>`,
      "src/app/index.html": `<!-- import In from "@/components/In.html" --><!-- import Out from "@/components/Out.html" -->
        <main><x-in value="{text}" on-change="{setText}"></x-in><x-out value="{text}"></x-out>
        <script>const [text, setText] = pp.state('ab');</script></main>`,
    });
    await type(".in", "abc");
    expect(text(".out")).toBe("ABC");
    expectQuietConsole();
  });

  it("controls an input from the parent and resets it", async () => {
    app.mount({
      "src/components/Field.html": `<div><input class="fld" value="{pp.props.value}" oninput="(e) => pp.props.onChange(e.target.value)" /></div>`,
      "src/app/index.html": `<!-- import Field from "@/components/Field.html" -->
        <main><x-field value="{text}" on-change="{setText}"></x-field><output id="o">{text}</output><button id="clr" onclick="setText('')">c</button>
        <script>const [text, setText] = pp.state('x');</script></main>`,
    });
    await type(".fld", "xy");
    expect(text("#o")).toBe("xy");
    await click("#clr");
    expect($<HTMLInputElement>(".fld").value).toBe("");
    expectQuietConsole();
  });

  it("controls a checkbox and a select through props", async () => {
    app.mount({
      "src/components/Check.html": `<label><input type="checkbox" class="ck" checked="{pp.props.on}" onchange="pp.props.onToggle(event.target.checked)" /></label>`,
      "src/components/Pick.html": `<span><select class="sel" value="{pp.props.value}" onchange="pp.props.onPick(event.target.value)"><option value="a">A</option><option value="b">B</option></select></span>`,
      "src/app/index.html": `<!-- import Check from "@/components/Check.html" --><!-- import Pick from "@/components/Pick.html" -->
        <main><x-check on="{on}" on-toggle="{setOn}"></x-check><x-pick value="{choice}" on-pick="{setChoice}"></x-pick>
        <output id="o">{String(on)}:{choice}</output>
        <script>const [on, setOn] = pp.state(false); const [choice, setChoice] = pp.state('b');</script></main>`,
    });
    expect($<HTMLSelectElement>(".sel").value).toBe("b");
    await click(".ck");
    expect(text("#o")).toBe("true:b");
    const select = $<HTMLSelectElement>(".sel");
    select.value = "a";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    expect(text("#o")).toBe("true:a");
    expectQuietConsole();
  });

  it("commits a child's own update and its parent callback from one click", async () => {
    app.mount({
      "src/components/C.html": `<div><button class="both" onclick="go()">{n}</button><script>const [n, setN] = pp.state(0); function go() { setN(n + 1); pp.props.onTick(); }</script></div>`,
      "src/app/index.html": `<!-- import C from "@/components/C.html" -->
        <main><output id="o">{total}</output><x-c on-tick="{() => setTotal(t => t + 1)}"></x-c><x-c on-tick="{() => setTotal(t => t + 10)}"></x-c>
        <script>const [total, setTotal] = pp.state(0);</script></main>`,
    });
    await click(".both", 1);
    await click(".both", 0);
    expect(texts(".both")).toEqual(["1", "1"]);
    expect(text("#o")).toBe("11");
    expectQuietConsole();
  });

  it("lets a child effect report to its parent on mount without looping", async () => {
    (window as any).__mounts = 0;
    app.mount({
      "src/components/Reporter.html": `<i class="rep"><script>pp.effect(() => { window.__mounts++; pp.props.onReady(pp.props.name); }, []);</script></i>`,
      "src/app/index.html": `<!-- import Reporter from "@/components/Reporter.html" -->
        <main><x-reporter name="a" on-ready="{ready}"></x-reporter><x-reporter name="b" on-ready="{ready}"></x-reporter><output id="o">{seen.join(',')}</output>
        <script>const [seen, setSeen] = pp.state([]); function ready(n) { setSeen(s => [...s, n]); }</script></main>`,
    });
    await settle();
    await settle();
    expect(text("#o")).toBe("a,b");
    expect((window as any).__mounts).toBe(2);
    delete (window as any).__mounts;
    expectQuietConsole();
  });
});

describe("a root element that handles its own events", () => {
  it("submits a form component through its own handler and a callback prop (the /my-test case)", async () => {
    app.mount({
      "src/components/Form.html": `<form onsubmit="handleSubmit(event)">
        <input class="in" type="text" value="{userName}" oninput="(e) => setUserName(e.target.value)" />
        <button class="go" type="submit">Submit</button>
        <script>const [userName, setUserName] = pp.state(pp.props.userName ?? "Guest");
          function handleSubmit(e) { e.preventDefault(); pp.props.onSave?.(userName); }</script></form>`,
      "src/app/index.html": `<!-- import Form from "@/components/Form.html" -->
        <main><output id="o">{saved}</output><x-form user-name="John" on-save="{save}"></x-form><x-form on-save="{save}"></x-form>
        <script>const [saved, setSaved] = pp.state(''); function save(v) { setSaved(v); }</script></main>`,
    });
    expect($$<HTMLInputElement>(".in").map((i) => i.value)).toEqual(["John", "Guest"]);
    await type(".in", "Zed", 1);
    await click(".go", 1);
    expect(text("#o")).toBe("Zed");
    await click(".go", 0);
    expect(text("#o")).toBe("John");
    expectQuietConsole();
  });

  it("resolves each instance of a root-handling component in a loop, also after a reorder", async () => {
    app.mount({
      "src/components/Tile.html": `<button class="tile" onclick="setN(n + 1)">{pp.props.name}:{n}<script>const [n, setN] = pp.state(0);</script></button>`,
      "src/app/index.html": `<!-- import Tile from "@/components/Tile.html" -->
        <main><template pp-for="name in names"><x-tile key="{name}" name="{name}"></x-tile></template><button id="rev" onclick="setNames([...names].reverse())">r</button>
        <script>const [names, setNames] = pp.state(['a', 'b', 'c']);</script></main>`,
    });
    await click(".tile", 2);
    expect(texts(".tile")).toEqual(["a:0", "b:0", "c:1"]);
    await click("#rev");
    await click(".tile", 0);
    expect(texts(".tile")).toEqual(["c:2", "b:0", "a:0"]);
    await click("#rev");
    await click(".tile", 0);
    expect(texts(".tile")).toEqual(["a:1", "b:0", "c:2"]);
    expectQuietConsole();
  });

  it("keeps the parent's handlers on children slotted into a form that owns onsubmit", async () => {
    app.mount({
      "src/components/F.html": `<form class="f" onsubmit="sub(event)"><slot /><span class="fc">{c}</span>
        <script>const [c, setC] = pp.state(0); function sub(e) { e.preventDefault(); setC(c + 1); }</script></form>`,
      "src/app/index.html": `<!-- import F from "@/components/F.html" -->
        <main><x-f><button id="pb" type="button" onclick="setP(p + 1)">{p}</button><button id="sb" type="submit">s</button></x-f>
        <script>const [p, setP] = pp.state(0);</script></main>`,
    });
    await click("#pb");
    expect(text("#pb")).toBe("1");
    await click("#sb");
    expect(text(".fc")).toBe("1");
    expectQuietConsole();
  });

  it("runs a page root's handler in the page scope and a layout root's in the layout scope", async () => {
    app.mount({
      "src/app/layout.html": `<div id="lay" onclick="setHits(hits + 1)"><output id="hits">{hits}</output><slot /><script>const [hits, setHits] = pp.state(0);</script></div>`,
      "src/app/index.html": `<main onclick="setN(n + 1)"><span id="v">{n}</span><script>const [n, setN] = pp.state(0);</script></main>`,
    });
    await click("#v");
    expect(text("#v")).toBe("1");
    expect(text("#hits")).toBe("1");
    expectQuietConsole();
  });
});

describe("children", () => {
  it("keeps slot content in the parent's scope across child and parent re-renders", async () => {
    app.mount({
      "src/components/Panel.html": `<section class="panel"><h2 class="ph">{open ? 'open' : 'closed'}</h2>
        <button class="tog" onclick="setOpen(!open)">t</button><div class="body"><slot /></div>
        <script>const [open, setOpen] = pp.state(false);</script></section>`,
      "src/app/index.html": `<!-- import Panel from "@/components/Panel.html" -->
        <main><x-panel><p id="msg">{msg}</p><button id="chg" onclick="setMsg(msg + '!')">c</button></x-panel>
        <script>const [msg, setMsg] = pp.state('hi');</script></main>`,
    });
    await click(".tog");
    await click("#chg");
    expect(text("#msg")).toBe("hi!");
    expect(text(".ph")).toBe("open");
    await click(".tog");
    await click("#chg");
    expect(text("#msg")).toBe("hi!!");
    expectQuietConsole();
  });

  it("passes children through to another component", async () => {
    // function Outer({ children }) { return <Inner>{children}</Inner> }
    app.mount({
      "src/components/Inner.html": `<div class="inner"><span class="il">{tag}</span><slot /><script>const tag = pp.props.tag;</script></div>`,
      "src/components/Outer.html": `<!-- import Inner from "./Inner.html" --><div class="outer"><x-inner tag="{title}"><slot /></x-inner><script>const title = pp.props.title;</script></div>`,
      "src/app/index.html": `<!-- import Outer from "@/components/Outer.html" -->
        <main><x-outer title="T"><b id="kid">{v}</b><button id="bump" onclick="setV(v + 1)">b</button></x-outer>
        <script>const [v, setV] = pp.state(1);</script></main>`,
    });
    expect(text(".il")).toBe("T");
    expect(text("#kid")).toBe("1");
    await click("#bump");
    expect(text("#kid")).toBe("2");
    expect($("template")).toBeNull();
    expectQuietConsole();
  });

  it("passes children through next to markup of the component's own", async () => {
    // <Inner><h3>{title}: {n}</h3>{children}</Inner>
    app.mount({
      "src/components/Inner.html": `<div class="inner"><slot /><script>const x = 0;</script></div>`,
      "src/components/Outer.html": `<!-- import Inner from "./Inner.html" --><div class="outer"><x-inner><h3 id="oh">{title}:{n}</h3><button id="on" onclick="setN(n + 1)">n</button><slot /></x-inner>
        <script>const title = pp.props.title; const [n, setN] = pp.state(0);</script></div>`,
      "src/app/index.html": `<!-- import Outer from "@/components/Outer.html" -->
        <main><x-outer title="T"><b id="kid">{v}</b><button id="bump" onclick="setV(v + 1)">b</button></x-outer>
        <script>const [v, setV] = pp.state(1);</script></main>`,
    });
    expect(text("#oh")).toBe("T:0");
    expect(text("#kid")).toBe("1");
    await click("#bump");
    await click("#on");
    expect(text("#kid")).toBe("2");
    expect(text("#oh")).toBe("T:1");
    expect($("template")).toBeNull();
    expectQuietConsole();
  });

  it("passes children through three components", async () => {
    app.mount({
      "src/components/C3.html": `<div class="c3"><slot /></div>`,
      "src/components/C2.html": `<!-- import C3 from "./C3.html" --><div class="c2"><x-c3><slot /></x-c3></div>`,
      "src/components/C1.html": `<!-- import C2 from "./C2.html" --><div class="c1"><x-c2><i class="c1own">{k}</i><slot /></x-c2><script>const [k] = pp.state('c1');</script></div>`,
      "src/app/index.html": `<!-- import C1 from "@/components/C1.html" -->
        <main><x-c1><button id="deep" onclick="setN(n + 1)">{n}</button></x-c1><script>const [n, setN] = pp.state(0);</script></main>`,
    });
    expect(text(".c1own")).toBe("c1");
    await click("#deep");
    expect(text(".c3 #deep")).toBe("1");
    expectQuietConsole();
  });

  it("gives a component passed as children its props from the page", async () => {
    app.mount({
      "src/components/Badge.html": `<b class="bd">{pp.props.text}</b>`,
      "src/components/Card.html": `<article class="card"><h2 class="ct">{title}</h2><slot /><script>const title = pp.props.title;</script></article>`,
      "src/app/index.html": `<!-- import Badge from "@/components/Badge.html" --><!-- import Card from "@/components/Card.html" -->
        <main><x-card title="{title}"><x-badge text="{count}"></x-badge></x-card><button id="b" onclick="{setCount(count + 1); setTitle('T' + (count + 1))}">b</button>
        <script>const [count, setCount] = pp.state(0); const [title, setTitle] = pp.state('T0');</script></main>`,
    });
    await click("#b");
    expect(text(".bd")).toBe("1");
    expect(text(".ct")).toBe("T1");
    expectQuietConsole();
  });

  it("reads the page's loop variable in children of a looped component", async () => {
    // users.map(u => <Card key={u.id} title={u.name}><p>{u.bio}</p></Card>)
    app.mount({
      "src/components/Card.html": `<article class="card"><h3 class="ct">{pp.props.title}</h3><slot /></article>`,
      "src/app/index.html": `<!-- import Card from "@/components/Card.html" -->
        <main><template pp-for="u in users"><x-card key="{u.id}" title="{u.name}"><p class="bio">{u.bio}</p><button class="pick" onclick="setPicked(u.name)">p</button></x-card></template>
        <output id="o">{picked}</output><button id="ren" onclick="setUsers(users.map(u => ({ ...u, bio: u.bio + '!' })))">r</button>
        <script>const [users, setUsers] = pp.state([{ id: 1, name: 'Ann', bio: 'a' }, { id: 2, name: 'Bob', bio: 'b' }, { id: 3, name: 'Cy', bio: 'c' }]);
        const [picked, setPicked] = pp.state('');</script></main>`,
    });
    expect(texts(".ct")).toEqual(["Ann", "Bob", "Cy"]);
    await click(".pick", 1);
    expect(text("#o")).toBe("Bob");
    await click("#ren");
    expect(texts(".bio")).toEqual(["a!", "b!", "c!"]);
    expectQuietConsole();
  });

  it("renders a loop that lives in the children, in the page's scope", async () => {
    app.mount({
      "src/components/Box.html": `<section class="box"><slot /></section>`,
      "src/app/index.html": `<!-- import Box from "@/components/Box.html" -->
        <main><x-box><ul><template pp-for="m in msgs"><li class="m" key="{m}">{m}</li></template></ul></x-box>
        <button id="add" onclick="setMsgs([...msgs, 'm' + msgs.length])">a</button>
        <script>const [msgs, setMsgs] = pp.state(['m0']);</script></main>`,
    });
    await click("#add");
    await click("#add");
    expect(texts(".m")).toEqual(["m0", "m1", "m2"]);
    expectQuietConsole();
  });

  it("repeats children inside the child's own loop and keeps them current", async () => {
    // rows.map(r => <li key={r}>{children}</li>)
    app.mount({
      "src/components/Rep.html": `<ul class="rep"><template pp-for="i in rows"><li class="ri" key="{i}"><slot /></li></template><script>const rows = [1, 2];</script></ul>`,
      "src/app/index.html": `<!-- import Rep from "@/components/Rep.html" -->
        <main><x-rep><em class="e">{w}</em></x-rep><button id="b" onclick="setW('z')">b</button><script>const [w, setW] = pp.state('y');</script></main>`,
    });
    expect(texts(".e")).toEqual(["y", "y"]);
    await click("#b");
    expect(texts(".e")).toEqual(["z", "z"]);
    expectQuietConsole();
  });

  it("keeps children current while the component hides and shows them", async () => {
    app.mount({
      "src/components/Tabs.html": `<div class="tabs"><button class="sw" onclick="setA(!a)">sw</button><div class="a" hidden="{!a}"><slot /></div><script>const [a, setA] = pp.state(true);</script></div>`,
      "src/app/index.html": `<!-- import Tabs from "@/components/Tabs.html" -->
        <main><x-tabs><i id="k">{k}</i></x-tabs><button id="kb" onclick="setK(k + 1)">k</button><script>const [k, setK] = pp.state(0);</script></main>`,
    });
    await click(".sw");
    await click("#kb");
    await click(".sw");
    expect(text("#k")).toBe("1");
    expectQuietConsole();
  });
});

describe("composition (a component whose root is another component)", () => {
  it("forwards its props into the inner component with pp.props", async () => {
    // function Primary(props) { return <Base text={props.label} onPress={props.onPress} /> }
    app.mount({
      "src/components/Base.html": `<button class="base" onclick="clicked()">{text}<script>const text = pp.props.text; function clicked() { pp.props.onPress?.(text); }</script></button>`,
      "src/components/Primary.html": `<!-- import Base from "./Base.html" --><x-base text="{pp.props.label}" on-press="{pp.props.onPress}"></x-base>`,
      "src/app/index.html": `<!-- import Primary from "@/components/Primary.html" -->
        <main><output id="o">{got}</output><x-primary label="Go" on-press="{take}"></x-primary>
        <script>const [got, setGot] = pp.state(''); function take(v) { setGot(v); }</script></main>`,
    });
    expect(text(".base")).toBe("Go");
    await click(".base");
    expect(text("#o")).toBe("Go");
    expectQuietConsole();
  });

  it("reads its own props, not an ancestor's, when it has no bindings of its own", () => {
    app.mount({
      "src/components/Panel.html": `<section class="pn"><h4 class="pt">{pp.props.title}</h4><slot /></section>`,
      "src/components/Tile.html": `<!-- import Panel from "./Panel.html" --><x-panel title="{pp.props.title}"><slot /></x-panel>`,
      "src/app/layout.html": `<div id="lay"><slot /></div>`,
      "src/app/index.html": `<!-- import Tile from "@/components/Tile.html" --><main><x-tile title="tile's"><em>x</em></x-tile></main>`,
    });
    expect(text(".pt")).toBe("tile's");
    expectQuietConsole();
  });

  it("keeps children from a page loop current through a wrapper, across the wrapper's own renders", async () => {
    // xs.map(x => <Tile key={x} title={x}><em>{x}{suffix}</em></Tile>), Tile = <div><Panel>{children}</Panel></div>
    app.mount({
      "src/components/Panel.html": `<section class="pn"><h4 class="pt">{pp.props.title}</h4><slot /></section>`,
      "src/components/Tile.html": `<!-- import Panel from "./Panel.html" --><div class="tw"><button class="tb" onclick="setK(k + 1)">{k}</button><x-panel title="{pp.props.title}"><slot /></x-panel>
        <script>const [k, setK] = pp.state(0);</script></div>`,
      "src/app/index.html": `<!-- import Tile from "@/components/Tile.html" -->
        <main><template pp-for="x in xs"><x-tile key="{x}" title="{x}"><em class="body">{x}{suffix}</em></x-tile></template>
        <button id="b" onclick="setSuffix(suffix + '?')">b</button><script>const xs = ['a', 'b', 'c']; const [suffix, setSuffix] = pp.state('.');</script></main>`,
    });
    expect(texts(".pt")).toEqual(["a", "b", "c"]);
    await click("#b");
    expect(texts(".body")).toEqual(["a.?", "b.?", "c.?"]);
    // The wrapper re-renders from its own markup: the children must not roll back.
    await click(".tb", 1);
    expect(texts(".body")).toEqual(["a.?", "b.?", "c.?"]);
    await click("#b");
    await click(".tb", 1);
    expect(texts(".body")).toEqual(["a.??", "b.??", "c.??"]);
    expect(texts(".tb")).toEqual(["0", "2", "0"]);
    expectQuietConsole();
  });

  it("forwards a pp-ref on the wrapper to the inner component's root", async () => {
    app.mount({
      "src/components/Base.html": `<div class="base-root">base</div>`,
      "src/components/Wrap.html": `<!-- import Base from "./Base.html" --><x-base></x-base>`,
      "src/app/index.html": `<!-- import Wrap from "@/components/Wrap.html" -->
        <main><x-wrap pp-ref="r"></x-wrap><output id="o">{cls}</output>
        <script>const r = pp.ref(null); const [cls, setCls] = pp.state(''); pp.effect(() => { setCls(r.current?.className ?? 'null'); }, []);</script></main>`,
    });
    await settle();
    expect(text("#o")).toBe("base-root");
    expectQuietConsole();
  });
});

describe("lists and keys", () => {
  it("keeps per-key child state through reverse and removal", async () => {
    app.mount({
      "src/components/Row.html": `<li class="row">{name}:{n}<button class="inc" onclick="setN(n + 1)">+</button>
        <script>const name = pp.props.name; const [n, setN] = pp.state(0);</script></li>`,
      "src/app/index.html": `<!-- import Row from "@/components/Row.html" -->
        <main><button id="rev" onclick="setItems([...items].reverse())">rev</button><button id="drop" onclick="setItems(items.slice(1))">drop</button>
        <ul><template pp-for="item in items"><x-row key="{item}" name="{item}"></x-row></template></ul>
        <script>const [items, setItems] = pp.state(['a', 'b', 'c']);</script></main>`,
    });
    await click(".inc", 0);
    await click("#rev");
    expect(texts(".row")).toEqual(["c:0+", "b:0+", "a:1+"]);
    await click("#drop");
    expect(texts(".row")).toEqual(["b:0+", "a:1+"]);
    expectQuietConsole();
  });

  it("updates keyed rows' props in place, and prepends and appends without disturbing state", async () => {
    app.mount({
      "src/components/Row.html": `<li class="row"><span>{pp.props.label}</span>:<span>{n}</span><button class="inc" onclick="setN(n + 1)">+</button><script>const [n, setN] = pp.state(0);</script></li>`,
      "src/app/index.html": `<!-- import Row from "@/components/Row.html" -->
        <main><ul><template pp-for="i in items"><x-row key="{i.id}" label="{i.label}"></x-row></template></ul>
        <button id="ren" onclick="setItems(items.map(i => i.id === 2 ? { ...i, label: 'TWO' } : i))">r</button>
        <button id="pre" onclick="setItems([{ id: 0, label: 'zero' }, ...items])">p</button>
        <button id="app" onclick="setItems([...items, { id: 9, label: 'nine' }])">a</button>
        <script>const [items, setItems] = pp.state([{ id: 1, label: 'one' }, { id: 2, label: 'two' }, { id: 3, label: 'three' }]);</script></main>`,
    });
    const rows = () => texts(".row").map((row) => row.replace("+", ""));
    await click(".inc", 1);
    await click("#ren");
    expect(rows()).toEqual(["one:0", "TWO:1", "three:0"]);
    await click("#pre");
    await click("#app");
    expect(rows()).toEqual(["zero:0", "one:0", "TWO:1", "three:0", "nine:0"]);
    expectQuietConsole();
  });

  it("removes the right item through a per-row callback after a reorder", async () => {
    app.mount({
      "src/components/Item.html": `<li class="it">{pp.props.label}<button class="rm" onclick="pp.props.onRemove()">x</button></li>`,
      "src/app/index.html": `<!-- import Item from "@/components/Item.html" -->
        <main><button id="rev" onclick="setItems([...items].reverse())">rev</button>
        <ul><template pp-for="item in items"><x-item key="{item.id}" label="{item.label}" on-remove="{() => setItems(items.filter(i => i.id !== item.id))}"></x-item></template></ul>
        <script>const [items, setItems] = pp.state([{ id: 1, label: 'one' }, { id: 2, label: 'two' }, { id: 3, label: 'three' }, { id: 4, label: 'four' }]);</script></main>`,
    });
    await click("#rev");
    await click(".rm", 1);
    expect(texts(".it")).toEqual(["fourx", "twox", "onex"]);
    await click(".rm", 2);
    expect(texts(".it")).toEqual(["fourx", "twox"]);
    expectQuietConsole();
  });

  it("keeps focus in a looped child input while the parent re-renders the list", async () => {
    app.mount({
      "src/components/Field.html": `<label class="f"><input class="fi" value="{pp.props.value}" oninput="pp.props.onChange(pp.props.id, event.target.value)" /></label>`,
      "src/app/index.html": `<!-- import Field from "@/components/Field.html" -->
        <main><template pp-for="f in fields"><x-field key="{f.id}" id="{f.id}" value="{f.value}" on-change="{update}"></x-field></template><output id="o">{fields.map(f => f.value).join('|')}</output>
        <script>const [fields, setFields] = pp.state([{ id: 'a', value: '' }, { id: 'b', value: '' }, { id: 'c', value: '' }]);
        function update(id, value) { setFields(fields.map(f => f.id === id ? { ...f, value } : f)); }</script></main>`,
    });
    const input = $$<HTMLInputElement>(".fi")[1];
    input.focus();
    await type(".fi", "hi", 1);
    expect(text("#o")).toBe("|hi|");
    expect($$(".fi")[1]).toBe(input);
    expect(document.activeElement).toBe(input);
    expectQuietConsole();
  });

  it("mounts three or more keyed component rows written directly in a component root without warnings", () => {
    app.mount({
      "src/components/T.html": `<div class="t">{label}{n}<script>const label = pp.props.label; const [n] = pp.state(0);</script></div>`,
      "src/app/index.html": `<!-- import T from "@/components/T.html" -->
        <main><template pp-for="item in items"><x-t key="{item}" label="{item}"></x-t></template><script>const [items] = pp.state(['a', 'b', 'c', 'd']);</script></main>`,
    });
    expect(texts(".t")).toEqual(["a0", "b0", "c0", "d0"]);
    expectQuietConsole();
  });

  it("mounts <tr> components with their own state in a keyed table loop", async () => {
    app.mount({
      "src/components/Row.html": `<tr class="tr"><td>{pp.props.name}</td><td><button class="sel" onclick="setOn(!on)">{on ? 'on' : 'off'}</button></td><script>const [on, setOn] = pp.state(false);</script></tr>`,
      "src/app/index.html": `<!-- import Row from "@/components/Row.html" -->
        <main><table><tbody><template pp-for="n in names"><x-row key="{n}" name="{n}"></x-row></template></tbody></table>
        <button id="rev" onclick="setNames([...names].reverse())">r</button><script>const [names, setNames] = pp.state(['a', 'b', 'c']);</script></main>`,
    });
    await click(".sel", 0);
    await click("#rev");
    expect(texts(".tr")).toEqual(["coff", "boff", "aon"]);
    expect($("tbody > script")).toBeNull();
    expectQuietConsole();
  });

  it("unmounts a conditional child with its effect cleanup and remounts it fresh", async () => {
    (window as any).__log = [];
    app.mount({
      "src/components/Kid.html": `<div class="kid">{n}<button class="inc" onclick="setN(n + 1)">+</button>
        <script>const [n, setN] = pp.state(0); pp.effect(() => { window.__log.push('mount'); return () => window.__log.push('unmount'); }, []);</script></div>`,
      "src/app/index.html": `<!-- import Kid from "@/components/Kid.html" -->
        <main><button id="tog" onclick="setShow(!show)">t</button><template pp-for="k in (show ? [1] : [])"><x-kid key="{k}"></x-kid></template>
        <script>const [show, setShow] = pp.state(true);</script></main>`,
    });
    await settle();
    await click(".inc");
    await click("#tog");
    expect($(".kid")).toBeNull();
    await click("#tog");
    expect(text(".kid")).toBe("0+");
    expect((window as any).__log).toEqual(["mount", "unmount", "mount"]);
    delete (window as any).__log;
    expectQuietConsole();
  });

  it("runs every nested effect cleanup when a subtree unmounts", async () => {
    (window as any).__cleanups = [];
    app.mount({
      "src/components/Leaf.html": `<i class="leaf"><script>pp.effect(() => () => window.__cleanups.push('leaf:' + pp.props.n), []);</script></i>`,
      "src/components/Branch.html": `<!-- import Leaf from "./Leaf.html" --><div class="br"><x-leaf n="1"></x-leaf><x-leaf n="2"></x-leaf><script>pp.effect(() => () => window.__cleanups.push('branch'), []);</script></div>`,
      "src/app/index.html": `<!-- import Branch from "@/components/Branch.html" -->
        <main><template pp-for="k in (show ? [1] : [])"><x-branch key="{k}"></x-branch></template><button id="h" onclick="setShow(false)">h</button>
        <script>const [show, setShow] = pp.state(true);</script></main>`,
    });
    await settle();
    await click("#h");
    expect([...(window as any).__cleanups].sort()).toEqual(["branch", "leaf:1", "leaf:2"]);
    delete (window as any).__cleanups;
    expectQuietConsole();
  });

  it("gives each list item a distinct, stable pp.id", async () => {
    app.mount({
      "src/components/Opt.html": `<label class="opt"><input type="checkbox" id="{uid}" /><span class="for">{uid}</span><script>const uid = pp.id();</script></label>`,
      "src/app/index.html": `<!-- import Opt from "@/components/Opt.html" -->
        <main><template pp-for="o in opts"><x-opt key="{o}"></x-opt></template><button id="b" onclick="setX(x + 1)">{x}</button>
        <script>const opts = ['a', 'b', 'c']; const [x, setX] = pp.state(0);</script></main>`,
    });
    const ids = texts(".for");
    expect(new Set(ids).size).toBe(3);
    await click("#b");
    expect(texts(".for")).toEqual(ids);
    expectQuietConsole();
  });
});

describe("state and effects across components", () => {
  it("batches several updates from one handler into one render", async () => {
    (window as any).__renders = 0;
    app.mount({
      "src/app/index.html": `<main><button id="b" onclick="go()">{a}-{b}-{c}</button>
        <script>window.__renders++; const [a, setA] = pp.state(0); const [b, setB] = pp.state(0); const [c, setC] = pp.state(0);
        function go() { setA(1); setB(2); setC(x => x + 3); setC(x => x + 3); }</script></main>`,
    });
    const before = (window as any).__renders;
    await click("#b");
    expect(text("#b")).toBe("1-2-6");
    expect((window as any).__renders - before).toBe(1);
    delete (window as any).__renders;
    expectQuietConsole();
  });

  it("recomputes a memo derived from a prop only when that prop changes", async () => {
    (window as any).__memo = 0;
    app.mount({
      "src/components/Sum.html": `<div><span class="sum">{total}</span><button class="own" onclick="setX(x + 1)">{x}</button>
        <script>const [x, setX] = pp.state(0); const total = pp.memo(() => { window.__memo++; return pp.props.items.reduce((a, b) => a + b, 0); }, [pp.props.items]);</script></div>`,
      "src/app/index.html": `<!-- import Sum from "@/components/Sum.html" -->
        <main><x-sum items="{items}"></x-sum><button id="add" onclick="setItems([...items, 10])">add</button>
        <script>const [items, setItems] = pp.state([1, 2]);</script></main>`,
    });
    await click(".own");
    expect((window as any).__memo).toBe(1);
    await click("#add");
    expect(text(".sum")).toBe("13");
    expect((window as any).__memo).toBe(2);
    delete (window as any).__memo;
    expectQuietConsole();
  });

  it("re-runs a child effect only when its prop dependency changes", async () => {
    (window as any).__seen = [];
    app.mount({
      "src/components/Watch.html": `<div class="w">{id}<script>const id = pp.props.id; pp.effect(() => { window.__seen.push(id); }, [id]);</script></div>`,
      "src/app/index.html": `<!-- import Watch from "@/components/Watch.html" -->
        <main><button id="n" onclick="setId(id + 1)">n</button><button id="o" onclick="setOther(other + 1)">o</button>
        <x-watch id="{id}"></x-watch><span>{other}</span>
        <script>const [id, setId] = pp.state(1); const [other, setOther] = pp.state(0);</script></main>`,
    });
    await settle();
    await click("#o");
    await click("#n");
    expect((window as any).__seen).toEqual([1, 2]);
    delete (window as any).__seen;
    expectQuietConsole();
  });

  it("keeps a fragment component's instances independent", async () => {
    app.mount({
      "src/components/Frag.html": `<dt class="ft">{n}</dt><dd><button class="fb" onclick="setN(n + 1)">+</button></dd><script>const [n, setN] = pp.state(0);</script>`,
      "src/app/index.html": `<!-- import Frag from "@/components/Frag.html" --><main><dl><x-frag></x-frag><x-frag></x-frag></dl></main>`,
    });
    await click(".fb", 1);
    expect(texts(".ft")).toEqual(["0", "1"]);
    expectQuietConsole();
  });

  it("keeps the same component in a layout and its page separate", async () => {
    app.mount({
      "src/components/Counter.html": `<div class="ctr"><button class="cb" onclick="setN(n + 1)">{n}</button><script>const [n, setN] = pp.state(0);</script></div>`,
      "src/app/layout.html": `<!-- import Counter from "@/components/Counter.html" --><div id="lay"><x-counter></x-counter><slot /></div>`,
      "src/app/index.html": `<!-- import Counter from "@/components/Counter.html" --><main><x-counter></x-counter></main>`,
    });
    await click(".cb", 1);
    await click(".cb", 1);
    await click(".cb", 0);
    expect(texts(".cb")).toEqual(["1", "2"]);
    expectQuietConsole();
  });

  it("shows an error boundary's fallback when a child throws after a prop change, and recovers", async () => {
    app.mount({
      "src/components/Bomb.html": `<p class="bomb">{label}<script>if (pp.props.explode) throw new Error('boom'); const label = 'ok';</script></p>`,
      "src/app/index.html": `<!-- import Bomb from "@/components/Bomb.html" -->
        <main><p id="st">{error ? 'fallback: ' + error.message : 'healthy'}</p><x-bomb explode="{explode}"></x-bomb>
        <button id="b" onclick="setExplode(true)">b</button><button id="fix" onclick="{setExplode(false); reset()}">f</button>
        <script>const [error, reset] = pp.errorBoundary(); const [explode, setExplode] = pp.state(false);</script></main>`,
    });
    expect(text("#st")).toBe("healthy");
    await click("#b");
    expect(text("#st")).toBe("fallback: boom");
    await click("#fix");
    expect(text("#st")).toBe("healthy");
    expect(text(".bomb")).toBe("ok");
  });
});

describe("context", () => {
  it("reaches a consumer in another component file and survives unrelated re-renders", async () => {
    (globalThis as any).ThemeCtx = null;
    app.mount({
      "src/components/Leaf.html": `<span class="leaf">{theme}<script>const theme = pp.context(globalThis.ThemeCtx);</script></span>`,
      "src/components/Mid.html": `<!-- import Leaf from "./Leaf.html" --><div class="mid"><x-leaf></x-leaf><span class="mn">{n}</span><button class="mb" onclick="setN(n + 1)">+</button><script>const [n, setN] = pp.state(0);</script></div>`,
      "src/app/index.html": `<!-- import Mid from "@/components/Mid.html" -->
        <main><button id="sw" onclick="setTheme(theme === 'dark' ? 'light' : 'dark')">s</button>
        <globalThis.ThemeCtx.Provider value="{theme}"><x-mid></x-mid></globalThis.ThemeCtx.Provider>
        <script>globalThis.ThemeCtx ??= pp.createContext('none'); const [theme, setTheme] = pp.state('dark');</script></main>`,
    });
    await settle();
    expect(text(".leaf")).toBe("dark");
    await click(".mb");
    await click("#sw");
    expect(text(".leaf")).toBe("light");
    expect(text(".mn")).toBe("1");
    delete (globalThis as any).ThemeCtx;
    expectQuietConsole();
  });

  it("reaches a consumer passed as children of a component under the provider", async () => {
    (globalThis as any).CountCtx = null;
    app.mount({
      "src/components/Reader.html": `<span class="rd">{v}<script>const v = pp.context(globalThis.CountCtx);</script></span>`,
      "src/components/Shell.html": `<section class="shell"><slot /></section>`,
      "src/app/index.html": `<!-- import Reader from "@/components/Reader.html" --><!-- import Shell from "@/components/Shell.html" -->
        <main><button id="sw" onclick="setV(v + 1)">s</button>
        <globalThis.CountCtx.Provider value="{v}"><x-shell><x-reader></x-reader></x-shell></globalThis.CountCtx.Provider>
        <script>globalThis.CountCtx ??= pp.createContext(-1); const [v, setV] = pp.state(1);</script></main>`,
    });
    await settle();
    expect(text(".rd")).toBe("1");
    await click("#sw");
    expect(text(".rd")).toBe("2");
    delete (globalThis as any).CountCtx;
    expectQuietConsole();
  });

  it("lets an inner provider shadow an outer one", async () => {
    (globalThis as any).LevelCtx = null;
    app.mount({
      "src/components/R.html": `<span class="r">{v}<script>const v = pp.context(globalThis.LevelCtx);</script></span>`,
      "src/app/index.html": `<!-- import R from "@/components/R.html" -->
        <main><globalThis.LevelCtx.Provider value="{'outer'}"><x-r></x-r><globalThis.LevelCtx.Provider value="{inner}"><x-r></x-r></globalThis.LevelCtx.Provider></globalThis.LevelCtx.Provider>
        <button id="b" onclick="setInner('inner2')">b</button>
        <script>globalThis.LevelCtx ??= pp.createContext('none'); const [inner, setInner] = pp.state('inner');</script></main>`,
    });
    await settle();
    expect(texts(".r")).toEqual(["outer", "inner"]);
    await click("#b");
    expect(texts(".r")).toEqual(["outer", "inner2"]);
    delete (globalThis as any).LevelCtx;
    expectQuietConsole();
  });

  it("shares a value and an updater with sibling consumers", async () => {
    (globalThis as any).StoreCtx = null;
    app.mount({
      "src/components/Show.html": `<b class="show">{store.count}<script>const store = pp.context(globalThis.StoreCtx);</script></b>`,
      "src/components/Inc.html": `<button class="incb" onclick="store.inc()">+<script>const store = pp.context(globalThis.StoreCtx);</script></button>`,
      "src/app/index.html": `<!-- import Show from "@/components/Show.html" --><!-- import Inc from "@/components/Inc.html" -->
        <main><globalThis.StoreCtx.Provider value="{store}"><div><x-show></x-show></div><div><x-inc></x-inc></div></globalThis.StoreCtx.Provider>
        <script>globalThis.StoreCtx ??= pp.createContext(null); const [count, setCount] = pp.state(0);
        const store = pp.memo(() => ({ count, inc: () => setCount(c => c + 1) }), [count]);</script></main>`,
    });
    await settle();
    await click(".incb");
    await click(".incb");
    expect(text(".show")).toBe("2");
    delete (globalThis as any).StoreCtx;
    expectQuietConsole();
  });
});

describe("refs", () => {
  it("attaches a pp-ref written on a component tag to its root", async () => {
    app.mount({
      "src/components/Box.html": `<div class="box">box</div>`,
      "src/app/index.html": `<!-- import Box from "@/components/Box.html" -->
        <main><x-box pp-ref="boxRef"></x-box><output id="o">{tag}</output>
        <script>const boxRef = pp.ref(null); const [tag, setTag] = pp.state(''); pp.effect(() => { setTag(boxRef.current?.className ?? 'null'); }, []);</script></main>`,
    });
    await settle();
    expect(text("#o")).toBe("box");
    expectQuietConsole();
  });

  it("exposes an imperative handle through a ref passed as a prop", async () => {
    // useImperativeHandle(props.api, () => ({ reset }))
    app.mount({
      "src/components/Ctr.html": `<div class="ctr"><b class="cv">{n}</b><button class="ci" onclick="setN(n + 1)">+</button>
        <script>const [n, setN] = pp.state(5); pp.imperativeHandle(pp.props.api, () => ({ reset: () => setN(0) }), []);</script></div>`,
      "src/app/index.html": `<!-- import Ctr from "@/components/Ctr.html" -->
        <main><x-ctr api="{api}"></x-ctr><button id="rs" onclick="api.current.reset()">reset</button><script>const api = pp.ref(null);</script></main>`,
    });
    await settle();
    await click(".ci");
    expect(text(".cv")).toBe("6");
    await click("#rs");
    expect(text(".cv")).toBe("0");
    expectQuietConsole();
  });
});
