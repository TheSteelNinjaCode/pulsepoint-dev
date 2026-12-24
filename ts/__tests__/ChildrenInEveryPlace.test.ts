import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { $, $$, click, createAppHarness, settle, text, texts, type } from "./fixtures/app-harness.js";

// Children in the places React puts them without a second thought:
// `{open && children}` with nothing around them, `actions={items.map(…)}`,
// shapes handed to a chart, a slot a wrapper only passes on. And what a
// form's own machinery does around controlled fields: a reset, an attribute
// with no value. Each test ends with nothing said in the console.

const app = createAppHarness();
const log = () => (globalThis as any).edgeLog as string[];

beforeEach(() => {
  (globalThis as any).edgeLog = [];
});

afterEach((context) => {
  try {
    if (process.env.PP_DUMP && context.task.result?.state === "fail") {
      process.stdout.write(`\nDUMP ${context.task.name}\nCONSOLE ${JSON.stringify(app.console, null, 1)}\nBODY ${document.body.innerHTML.replace(/\s+/g, " ")}\n`);
    }
    expect(app.console.join("\n")).toBe("");
  } finally {
    app.teardown();
    (globalThis as any).edgeLog = [];
    (globalThis as any).Tone = undefined;
  }
});

const SVG = "http://www.w3.org/2000/svg";

const COUNT = {
  "src/components/Count.html": `<button class="count" onclick="setN(n + 1)">{pp.props.label ?? ''}{n}<script>
    const [n, setN] = pp.state(0);
    pp.effect(() => { edgeLog.push("in " + (pp.props.label ?? "")); return () => edgeLog.push("out " + (pp.props.label ?? "")); }, []);
  </script></button>`,
};

describe("a <slot> that is a loop's row", () => {
  // function Details({ children }) { const [open, setOpen] = useState(true); return <div><button />{open && children}</div> }
  const DETAILS = {
    ...COUNT,
    "src/components/Details.html": `<div class="details"><button class="tog" onclick="setOpen(!open)">t</button><template pp-for="k in (open ? [1] : [])"><slot>nothing here</slot></template><script>const [open, setOpen] = pp.state(pp.props.open ?? true);</script></div>`,
  };

  it("shows what the <slot> holds itself when the tag passes nothing", async () => {
    app.mount({ ...DETAILS, "src/app/index.html": `<main><x-details></x-details></main>` });
    await settle();
    expect(text(".details")).toBe("tnothing here");
    await click(".tog");
    expect(text(".details")).toBe("t");
    await click(".tog");
    expect(text(".details")).toBe("tnothing here");
  });

  it("mounts the children's components when shown and unmounts them when not, as {open && children} does", async () => {
    app.mount({
      ...DETAILS,
      "src/app/index.html": `<main><button class="rename" onclick="setName('b')">r</button><x-details><x-count label="{name}"></x-count><i class="said">{name}</i></x-details><script>const [name, setName] = pp.state("a");</script></main>`,
    });
    await settle();
    await click(".count");
    expect(text(".count")).toBe("a1");
    await click(".rename");
    expect([text(".count"), text(".said")]).toEqual(["b1", "b"]);
    await click(".tog");
    expect($$(".count")).toHaveLength(0);
    await click(".tog");
    // A new component: its state starts over, and it reads the page's newest state.
    expect([text(".count"), text(".said")]).toEqual(["b0", "b"]);
    expect(log()).toEqual(["in a", "out b", "in b"]);
  });

  it("starts closed and shows the children the first time it opens", async () => {
    app.mount({ ...DETAILS, "src/app/index.html": `<main><x-details open="{false}"><b class="kid">kid</b></x-details></main>` });
    await settle();
    expect($$(".kid")).toHaveLength(0);
    await click(".tog");
    expect(text(".kid")).toBe("kid");
  });

  it("gives every row of a list its own copy of the children", async () => {
    app.mount({
      ...COUNT,
      "src/components/Times.html": `<div class="times"><template pp-for="n in pp.props.of"><slot /></template></div>`,
      "src/app/index.html": `<main><button class="more" onclick="setOf([...of, of.length])">m</button><x-times of="{of}"><x-count></x-count></x-times><script>const [of, setOf] = pp.state([0, 1]);</script></main>`,
    });
    await settle();
    await click(".count", 1);
    expect(texts(".count")).toEqual(["0", "1"]);
    await click(".more");
    expect(texts(".count")).toEqual(["0", "1", "0"]);
  });

  it("places a named slot the same way", async () => {
    app.mount({
      "src/components/Panel.html": `<section class="panel"><slot /><template pp-for="k in (pp.props.footed ? [1] : [])"><slot name="foot" /></template></section>`,
      "src/app/index.html": `<main><button class="foot-on" onclick="setFooted(!footed)">f</button><x-panel footed="{footed}">body<em slot="foot" class="foot">foot</em></x-panel><script>const [footed, setFooted] = pp.state(false);</script></main>`,
    });
    await settle();
    expect(text(".panel")).toBe("body");
    await click(".foot-on");
    expect(text(".panel")).toBe("bodyfoot");
    expect($(".foot").hasAttribute("slot")).toBe(false);
  });

  it("holds table rows under a <tbody>", async () => {
    app.mount({
      "src/components/Body.html": `<table><tbody class="body"><template pp-for="k in (pp.props.shown ? [1] : [])"><slot /></template></tbody></table>`,
      "src/app/index.html": `<main><button class="show" onclick="setShown(!shown)">s</button><x-body shown="{shown}"><tr class="r"><td>one</td></tr><tr class="r"><td>two</td></tr></x-body><script>const [shown, setShown] = pp.state(true);</script></main>`,
    });
    await settle();
    expect(texts(".body .r")).toEqual(["one", "two"]);
    await click(".show");
    expect($$(".r")).toHaveLength(0);
    await click(".show");
    expect(texts(".body .r")).toEqual(["one", "two"]);
  });

  it("is a row among the children a component passes on", async () => {
    // function Wrap({ show, children }) { return <Box>{show && children}</Box> }
    app.mount({
      "src/components/Box.html": `<div class="box"><slot /></div>`,
      "src/components/Wrap.html": `<x-box><template pp-for="k in (pp.props.show ? [1] : [])"><slot /></template></x-box>`,
      "src/app/index.html": `<main><button class="show" onclick="setShow(!show)">s</button><x-wrap show="{show}"><i class="kid">{n}</i></x-wrap><button class="inc" onclick="setN(n + 1)">i</button><script>const [show, setShow] = pp.state(true); const [n, setN] = pp.state(0);</script></main>`,
    });
    await settle();
    expect(text(".box .kid")).toBe("0");
    await click(".inc");
    expect(text(".box .kid")).toBe("1");
    await click(".show");
    expect($$(".kid")).toHaveLength(0);
    await click(".inc");
    await click(".show");
    expect(text(".box .kid")).toBe("2");
  });

  it("gives each row's children the value of the provider written around the <slot>, among children passed on", async () => {
    app.mount({
      "src/components/Box.html": `<div class="box"><slot /></div>`,
      "src/components/Tones.html": `<x-box><template pp-for="tone in pp.props.tones"><globalThis.Tone.Provider key="{tone}" value="{tone}"><slot /></globalThis.Tone.Provider></template><script>globalThis.Tone ??= pp.createContext("none");</script></x-box>`,
      "src/components/ToneName.html": `<span class="tone-name">{tone}<script>const tone = pp.context(globalThis.Tone);</script></span>`,
      "src/app/index.html": `<main><button class="more" onclick="setTones([...tones, 'c'])">m</button><x-tones tones="{tones}"><x-tone-name></x-tone-name></x-tones><script>globalThis.Tone ??= pp.createContext("none"); const [tones, setTones] = pp.state(["a", "b"]);</script></main>`,
    });
    await settle();
    expect(texts(".tone-name")).toEqual(["a", "b"]);
    await click(".more");
    expect(texts(".tone-name")).toEqual(["a", "b", "c"]);
  });

  it("stands among an <svg>'s shapes as SVG's <g>", async () => {
    app.mount({
      "src/components/Layer.html": `<svg class="layer"><template pp-for="k in (pp.props.shown ? [1] : [])"><slot /></template></svg>`,
      "src/app/index.html": `<main><button class="show" onclick="setShown(!shown)">s</button><x-layer shown="{shown}"><circle class="dot" r="3"></circle></x-layer><script>const [shown, setShown] = pp.state(true);</script></main>`,
    });
    await settle();
    expect($(".dot").namespaceURI).toBe(SVG);
    expect($(".dot").parentElement!.localName).toBe("g");
    await click(".show");
    expect($$(".dot")).toHaveLength(0);
  });
});

describe("a named slot filled from a loop, further", () => {
  const CARD = {
    "src/components/Card.html": `<section class="card"><div class="card-body"><slot /></div><footer class="card-foot" data-filled="{pp.props.actions === true}"><slot name="actions">none</slot></footer></section>`,
    "src/components/Chip.html": `<button class="chip" onclick="pp.props.onPick(pp.props.label)">{pp.props.label}</button>`,
  };

  it("places components the rows are, each with its record and its callback", async () => {
    app.mount({
      ...CARD,
      "src/app/index.html": `<main><x-card>body<template pp-for="action in actions"><x-chip slot="actions" key="{action}" label="{action}" on-pick="{(label) => setPicked(label)}"></x-chip></template></x-card><p class="picked">{picked}</p><script>const [actions] = pp.state(["a", "b"]); const [picked, setPicked] = pp.state("-");</script></main>`,
    });
    await settle();
    expect(texts(".card-foot .chip")).toEqual(["a", "b"]);
    expect($(".card-foot").getAttribute("data-filled")).toBe("true");
    await click(".chip", 1);
    expect(text(".picked")).toBe("b");
  });

  it("keeps the order of what fills the slot: an element, the loop's rows, an element", async () => {
    app.mount({
      ...CARD,
      "src/app/index.html": `<main><button class="more" onclick="setActions([...actions, 'c'])">m</button><x-card><b slot="actions" class="act">first</b><template slot="actions" pp-for="action in actions"><b key="{action}" class="act">{action}</b></template><b slot="actions" class="act">last</b>body</x-card><script>const [actions, setActions] = pp.state(["a", "b"]);</script></main>`,
    });
    await settle();
    expect(texts(".card-foot .act")).toEqual(["first", "a", "b", "last"]);
    await click(".more");
    expect(texts(".card-foot .act")).toEqual(["first", "a", "b", "c", "last"]);
    expect(text(".card-body")).toBe("body");
  });

  it("shows nothing in the slot for an empty list, which is still given", async () => {
    app.mount({
      ...CARD,
      "src/app/index.html": `<main><button class="more" onclick="setActions(['z'])">m</button><x-card>body<template slot="actions" pp-for="action in actions"><b key="{action}" class="act">{action}</b></template></x-card><script>const [actions, setActions] = pp.state([]);</script></main>`,
    });
    await settle();
    expect(text(".card-foot")).toBe("");
    await click(".more");
    expect(texts(".card-foot .act")).toEqual(["z"]);
  });
});

describe("shapes written where HTML is, placed in a component's <svg>", () => {
  const CHART = {
    "src/components/Chart.html": `<figure class="chart"><svg class="plot" viewBox="0 0 10 10"><slot /></svg><figcaption class="cap"><slot name="caption">no caption</slot></figcaption></figure>`,
  };

  it("draws a loop of shapes, each with its values and its handler, and follows the list", async () => {
    app.mount({
      ...CHART,
      "src/app/index.html": `<main><button class="more" onclick="setPoints([...points, 9])">m</button><x-chart><template pp-for="p in points"><circle key="{p}" class="dot" cx="{p}" r="1" onclick="setPicked(p)"></circle></template><span slot="caption" class="picked">{picked}</span></x-chart><script>const [points, setPoints] = pp.state([1, 2]); const [picked, setPicked] = pp.state(0);</script></main>`,
    });
    await settle();
    expect($$(".plot .dot").map((dot) => [dot.namespaceURI, dot.getAttribute("cx")])).toEqual([[SVG, "1"], [SVG, "2"]]);
    // An SVG element has no `click()` of its own.
    $$(".dot")[1].dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await settle();
    expect(text(".picked")).toBe("2");
    // The caption is HTML, placed where HTML is.
    expect($(".picked").namespaceURI).toBe("http://www.w3.org/1999/xhtml");
    await click(".more");
    expect($$(".plot .dot").map((dot) => dot.getAttribute("cx"))).toEqual(["1", "2", "9"]);
  });

  it("keeps SVG's own spelling of names, and HTML inside a <foreignObject> as HTML", async () => {
    app.mount({
      ...CHART,
      "src/app/index.html": `<main><x-chart><linearGradient id="g" gradientUnits="userSpaceOnUse"><stop offset="0"></stop></linearGradient><foreignObject width="5" height="5"><p class="note">{note}</p></foreignObject><text class="label" textLength="{len}">{note}</text></x-chart><button class="set" onclick="setNote('b'); setLen(7)">s</button><script>const [note, setNote] = pp.state("a"); const [len, setLen] = pp.state(4);</script></main>`,
    });
    await settle();
    const gradient = $(".plot").firstElementChild!;
    expect([gradient.localName, gradient.namespaceURI, gradient.getAttribute("gradientUnits")]).toEqual(["linearGradient", SVG, "userSpaceOnUse"]);
    expect([$(".note").namespaceURI, $(".note").parentElement!.localName]).toEqual(["http://www.w3.org/1999/xhtml", "foreignObject"]);
    expect([$(".label").getAttribute("textLength"), text(".label"), text(".note")]).toEqual(["4", "a", "a"]);
    await click(".set");
    expect([$(".label").getAttribute("textLength"), text(".label"), text(".note")]).toEqual(["7", "b", "b"]);
  });

  it("hands a ref the SVG element", async () => {
    app.mount({
      ...CHART,
      "src/app/index.html": `<main><x-chart><rect pp-ref="box" class="box" width="2" height="2"></rect></x-chart><button class="read" onclick="setSaid(box.current.namespaceURI + ' ' + box.current.localName)">r</button><p class="said">{said}</p><script>const box = pp.ref(null); const [said, setSaid] = pp.state("");</script></main>`,
    });
    await settle();
    await click(".read");
    expect(text(".said")).toBe(`${SVG} rect`);
  });
});

describe("a slot a wrapper only passes on", () => {
  // function Fancy({ title, children }) { return <Base title={title}>{children}</Base> }
  const BASE = {
    "src/components/Base.html": `<section class="base" data-titled="{pp.props.title === true}" data-filled="{pp.props.children === true}"><header class="head"><slot name="title">untitled</slot></header><div class="body"><slot>empty</slot></div></section>`,
    "src/components/Fancy.html": `<x-base><slot name="title" slot="title" /><slot /></x-base>`,
  };

  it("is filled for the inner component when the wrapper was given it", async () => {
    app.mount({ ...BASE, "src/app/index.html": `<main><x-fancy><b slot="title">T</b>body</x-fancy></main>` });
    await settle();
    expect([$(".base").getAttribute("data-titled"), $(".base").getAttribute("data-filled"), text(".head"), text(".body")]).toEqual(["true", "true", "T", "body"]);
  });

  it("is not filled, and shows the inner component's own fallback, when the wrapper was given nothing", async () => {
    app.mount({ ...BASE, "src/app/index.html": `<main><x-fancy></x-fancy></main>` });
    await settle();
    expect([$(".base").getAttribute("data-titled"), $(".base").getAttribute("data-filled"), text(".head"), text(".body")]).toEqual(["false", "false", "untitled", "empty"]);
  });

  it("is filled by what the wrapper's own <slot> holds", async () => {
    app.mount({
      ...BASE,
      "src/components/Fancy.html": `<x-base><slot name="title" slot="title">fancy title</slot><slot>fancy body</slot></x-base>`,
      "src/app/index.html": `<main><x-fancy></x-fancy></main>`,
    });
    await settle();
    expect([$(".base").getAttribute("data-titled"), $(".base").getAttribute("data-filled"), text(".head"), text(".body")]).toEqual(["true", "true", "fancy title", "fancy body"]);
  });
});

describe("a form reset around controlled and uncontrolled fields", () => {
  const FORM = `<main><form class="form">
      <input class="name" name="name" value="{name}" oninput="setName(event.target.value)">
      <input class="free" name="free" value="start">
      <textarea class="note" name="note" value="{note}" oninput="setNote(event.target.value)"></textarea>
      <input class="agree" type="checkbox" name="agree" checked="{agree}" onchange="setAgree(event.target.checked)">
      <select class="size" name="size" value="{size}" onchange="setSize(event.target.value)"><option value="s">S</option><option value="m">M</option><option value="l">L</option></select>
      <button class="reset" type="reset">reset</button>
      <button class="clear" type="button" onclick="clearAll()">clear</button>
    </form>
    <script>
      const [name, setName] = pp.state("ann");
      const [note, setNote] = pp.state("n");
      const [agree, setAgree] = pp.state(true);
      const [size, setSize] = pp.state("m");
      const clearAll = () => { setName(""); setNote(""); setAgree(false); setSize("s"); };
    </script></main>`;
  const shown = () => [($(".name") as HTMLInputElement).value, ($(".free") as HTMLInputElement).value, ($(".note") as HTMLTextAreaElement).value, ($(".agree") as HTMLInputElement).checked, ($(".size") as HTMLSelectElement).value];
  const reset = async () => {
    ($(".form") as HTMLFormElement).reset();
    await new Promise((done) => setTimeout(done, 0));
    await settle();
  };

  it("puts the uncontrolled field back on its default and leaves the controlled ones on their state", async () => {
    app.mount({ "src/app/index.html": FORM });
    await settle();
    await type(".name", "bob");
    await type(".free", "typed");
    await type(".note", "more");
    expect(shown()).toEqual(["bob", "typed", "more", true, "m"]);
    await reset();
    expect(shown()).toEqual(["bob", "start", "more", true, "m"]);
  });

  it("shows the state a handler sets beside the reset", async () => {
    app.mount({ "src/app/index.html": FORM });
    await settle();
    await click(".clear");
    expect(shown()).toEqual(["", "start", "", false, "s"]);
    await reset();
    expect(shown()).toEqual(["", "start", "", false, "s"]);
  });

  it("changes nothing when the reset is cancelled", async () => {
    app.mount({ "src/app/index.html": FORM.replace(`<form class="form">`, `<form class="form" onreset="event.preventDefault()">`) });
    await settle();
    await type(".free", "typed");
    ($(".form") as HTMLFormElement).dispatchEvent(new Event("reset", { bubbles: true, cancelable: true }));
    await new Promise((done) => setTimeout(done, 0));
    await settle();
    expect(shown()).toEqual(["ann", "typed", "n", true, "m"]);
  });
});

describe("an attribute whose binding has no value, in every place a binding is written", () => {
  it("is absent at the first render and comes and goes with the value, in a body, a loop row and passed children", async () => {
    app.mount({
      "src/components/Box.html": `<div class="box"><slot /></div>`,
      "src/app/index.html": `<main>
        <a class="own" href="{link}" title="{tip}" aria-hidden="{hidden}" alt="{empty}">own</a>
        <template pp-for="row in rows"><a key="{row}" class="row" href="{link}">row</a></template>
        <x-box><a class="kid" href="{link}" data-n="{zero}">kid</a></x-box>
        <button class="set" onclick="setLink('/x')">s</button><button class="unset" onclick="setLink(null)">u</button>
        <script>const [link, setLink] = pp.state(undefined); const tip = null; const hidden = false; const empty = ""; const zero = 0; const rows = [1];</script>
      </main>`,
    });
    await settle();
    const hrefs = () => [".own", ".row", ".kid"].map((at) => $(at).getAttribute("href"));
    expect(hrefs()).toEqual([null, null, null]);
    expect([$(".own").hasAttribute("title"), $(".own").getAttribute("aria-hidden"), $(".own").getAttribute("alt"), $(".kid").getAttribute("data-n")]).toEqual([false, "false", "", "0"]);
    await click(".set");
    expect(hrefs()).toEqual(["/x", "/x", "/x"]);
    await click(".unset");
    expect(hrefs()).toEqual([null, null, null]);
  });

  it("leaves text around a binding as the attribute, the value written as nothing", async () => {
    app.mount({
      "src/app/index.html": `<main><p class="p {extra}" id="p">x</p><script>const extra = undefined;</script></main>`,
    });
    await settle();
    expect($("#p").getAttribute("class")).toBe("p ");
  });
});

describe("aria- and data- props handed down and spread", () => {
  it("writes them on the element through two components, and keeps other props as written", async () => {
    app.mount({
      "src/components/Field.html": `<input class="field" {...rest}><script>const { label, ...rest } = pp.props;</script>`,
      "src/components/Labeled.html": `<label class="labeled">{pp.props.label}<x-field {...pp.props}></x-field></label>`,
      "src/app/index.html": `<main><x-labeled label="Name" aria-label="{name}" aria-describedby="hint" data-kind="text" data-long-name="x" maxlength="5" placeholder="p"></x-labeled><button class="set" onclick="setName('b')">s</button><script>const [name, setName] = pp.state("a");</script></main>`,
    });
    await settle();
    const field = $(".field");
    expect([field.getAttribute("aria-label"), field.getAttribute("aria-describedby"), field.getAttribute("data-kind"), field.getAttribute("data-long-name"), field.getAttribute("maxlength"), field.getAttribute("placeholder")]).toEqual(["a", "hint", "text", "x", "5", "p"]);
    await click(".set");
    expect(field.getAttribute("aria-label")).toBe("b");
  });
});

describe("a layout that shows its page only sometimes", () => {
  const LAYOUT = {
    "src/app/layout.html": `<div class="root"><button id="tog" onclick="setOpen(!open)">{open ? 'open' : 'closed'}</button><a id="to-b" href="/b">b</a>
      <template pp-for="k in (open ? [1] : [])"><slot /></template>
      <script>const [open, setOpen] = pp.state(true); pp.effect(() => { edgeLog.push("layout in"); return () => edgeLog.push("layout out"); }, []);</script>
    </div>`,
    "src/app/index.html": `<main class="page">home</main>`,
    "src/app/b/index.html": `<main class="page">b</main>`,
  };

  it("places the page with nothing of its own around it, and stays through navigations open or closed", async () => {
    app.mount(LAYOUT);
    await settle();
    expect(text(".page")).toBe("home");
    await app.navigate("/b");
    expect(text(".page")).toBe("b");
    await click("#tog");
    expect($$(".page")).toHaveLength(0);
    await app.navigate("/");
    expect(text("#tog")).toBe("closed");
    await click("#tog");
    expect(text(".page")).toBe("home");
    expect(log()).toEqual(["layout in"]);
  });
});
