import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { $, $$, click, createAppHarness, settle, text, texts, type } from "./fixtures/app-harness.js";

// Children as a tree grows: the same children placed in every row of a
// holder's loop, passed on under a loop or a condition, renamed from one
// named slot to another, placed twice, and render props inside render props.
// Each test ends with nothing said in the console.

const app = createAppHarness();
const log = () => (globalThis as any).edgeLog as string[];

beforeEach(() => {
  (globalThis as any).edgeLog = [];
});

afterEach(() => {
  try {
    expect(app.console.join("\n")).toBe("");
  } finally {
    app.teardown();
    (globalThis as any).edgeLog = [];
  }
});

const PILL = {
  "src/components/Pill.html": `<span class="pill">{pp.props.text}:{n}<button class="pill-inc" onclick="setN(n + 1)">+</button><script>
    const [n, setN] = pp.state(0);
    pp.effect(() => { edgeLog.push("pill in"); return () => edgeLog.push("pill out"); }, []);
  </script></span>`,
};
const FRAME = {
  "src/components/Frame.html": `<div class="frame" data-label="{pp.props.label ?? ''}"><span class="frame-n">{n}</span><button class="frame-inc" onclick="setN(n + 1)">+</button><slot /><script>const [n, setN] = pp.state(0);</script></div>`,
};

describe("children placed in every row of the holder's loop", () => {
  const FILES = {
    ...PILL,
    "src/components/Repeat.html": `<ul class="repeat">
      <template pp-for="n in pp.props.times"><li key="{n}" class="rep" data-n="{n}"><slot /></li></template>
    </ul>`,
    "src/app/index.html": `<main>
      <button class="page-inc" onclick="setCount(count + 1)">+</button>
      <button class="more" onclick="setTimes([...times, times.length + 1])">more</button>
      <button class="fewer" onclick="setTimes(times.slice(1))">fewer</button>
      <button class="flip" onclick="setTimes([...times].reverse())">flip</button>
      <x-repeat times="{times}"><b class="kid">{count}</b><x-pill text="{'p' + count}"></x-pill></x-repeat>
      <script>
        const [count, setCount] = pp.state(0);
        const [times, setTimes] = pp.state([1, 2]);
      </script>
    </main>`,
  };

  it("renders the children once per row and writes the page's state into each", async () => {
    app.mount(FILES);
    await settle();
    expect(texts(".kid")).toEqual(["0", "0"]);
    await click(".page-inc");
    expect(texts(".kid")).toEqual(["1", "1"]);
    expect(texts(".pill")).toEqual(["p1:0+", "p1:0+"]);
  });

  it("keeps each row's copy of a component apart, through rows added, removed and moved", async () => {
    app.mount(FILES);
    await settle();
    await click(".pill-inc", 1);
    expect(texts(".pill")).toEqual(["p0:0+", "p0:1+"]);
    await click(".more");
    expect(texts(".pill")).toEqual(["p0:0+", "p0:1+", "p0:0+"]);
    await click(".flip");
    expect($$(".rep").map((li) => li.dataset.n)).toEqual(["3", "2", "1"]);
    expect(texts(".pill")).toEqual(["p0:0+", "p0:1+", "p0:0+"]);
    await click(".fewer");
    expect(texts(".pill")).toEqual(["p0:1+", "p0:0+"]);
    await click(".page-inc");
    expect(texts(".kid")).toEqual(["1", "1"]);
    expect(texts(".pill")).toEqual(["p1:1+", "p1:0+"]);
  });
});

describe("children passed on inside the holder's loop", () => {
  const FILES = {
    ...PILL,
    ...FRAME,
    "src/components/Repeat.html": `<ul class="repeat">
      <template pp-for="n in pp.props.times"><li key="{n}" class="rep"><x-frame label="{n}"><slot /></x-frame></li></template>
    </ul>`,
    "src/app/index.html": `<main>
      <button class="page-inc" onclick="setCount(count + 1)">+</button>
      <button class="more" onclick="setTimes([...times, times.length + 1])">more</button>
      <button class="flip" onclick="setTimes([...times].reverse())">flip</button>
      <x-repeat times="{times}"><b class="kid">{count}</b><x-pill text="{'p' + count}"></x-pill></x-repeat>
      <script>
        const [count, setCount] = pp.state(0);
        const [times, setTimes] = pp.state([1, 2]);
      </script>
    </main>`,
  };

  it("gives every row's inner component the page's children, kept current", async () => {
    app.mount(FILES);
    await settle();
    expect(texts(".frame .kid")).toEqual(["0", "0"]);
    await click(".page-inc");
    expect(texts(".frame .kid")).toEqual(["1", "1"]);
    await click(".more");
    expect(texts(".frame .kid")).toEqual(["1", "1", "1"]);
    expect($$(".frame").map((f) => f.dataset.label)).toEqual(["1", "2", "3"]);
  });

  it("keeps the state of each row's frame and of the component among its children through a reorder", async () => {
    app.mount(FILES);
    await settle();
    await click(".frame-inc", 0);
    await click(".pill-inc", 1);
    await click(".flip");
    expect($$(".frame").map((f) => f.dataset.label)).toEqual(["2", "1"]);
    expect(texts(".frame-n")).toEqual(["0", "1"]);
    expect(texts(".pill")).toEqual(["p0:1+", "p0:0+"]);
    await click(".page-inc");
    expect(texts(".pill")).toEqual(["p1:1+", "p1:0+"]);
  });
});

describe("children passed on under a condition", () => {
  const FILES = {
    ...PILL,
    ...FRAME,
    "src/components/Maybe.html": `<div class="maybe">
      <button class="maybe-toggle" onclick="setOpen(!open)">{open ? "hide" : "show"}</button>
      <template pp-for="x in open ? [1] : []"><x-frame key="f" label="in"><slot /></x-frame></template>
      <script>const [open, setOpen] = pp.state(false);</script>
    </div>`,
    "src/app/index.html": `<main>
      <button class="page-inc" onclick="setCount(count + 1)">+</button>
      <x-maybe><b class="kid">{count}</b><x-pill text="{'p' + count}"></x-pill></x-maybe>
      <script>const [count, setCount] = pp.state(0);</script>
    </main>`,
  };

  it("builds them in the inner component each time it is shown, current each time", async () => {
    app.mount(FILES);
    await settle();
    expect($$(".kid")).toHaveLength(0);
    await click(".page-inc");
    await click(".maybe-toggle");
    expect(text(".frame .kid")).toBe("1");
    expect(text(".frame .pill")).toBe("p1:0+");
    await click(".pill-inc");
    await click(".page-inc");
    expect(text(".frame .kid")).toBe("2");
    expect(text(".frame .pill")).toBe("p2:1+");
    await click(".maybe-toggle");
    expect($$(".kid")).toHaveLength(0);
    expect(log()).toEqual(["pill in", "pill out"]);
    await click(".page-inc");
    await click(".maybe-toggle");
    expect(text(".frame .kid")).toBe("3");
    expect(text(".frame .pill")).toBe("p3:0+");
  });
});

describe("a named slot passed on under another name", () => {
  it("places the page's heading in the card's title, and the rest in its body", async () => {
    app.mount({
      "src/components/Card.html": `<section class="card"><header class="card-title"><slot name="title" /></header><div class="card-body"><slot /></div></section>`,
      "src/components/Outer.html": `<div class="outer">
        <button class="outer-inc" onclick="setN(n + 1)">{n}</button>
        <x-card><h2 slot="title" class="h">#{n} <slot name="heading" /></h2><slot /></x-card>
        <script>const [n, setN] = pp.state(0);</script>
      </div>`,
      "src/app/index.html": `<main>
        <button class="page-inc" onclick="setCount(count + 1)">+</button>
        <x-outer><em slot="heading" class="heading">head {count}</em><p class="body">body {count}</p></x-outer>
        <script>const [count, setCount] = pp.state(0);</script>
      </main>`,
    });
    await settle();
    expect(text(".card-title .h")).toBe("#0 head 0");
    expect(text(".card-body .body")).toBe("body 0");
    await click(".page-inc");
    await click(".outer-inc");
    expect(text(".card-title .h")).toBe("#1 head 1");
    expect(text(".card-body .body")).toBe("body 1");
  });
});

describe("children placed twice", () => {
  it("renders them at both places, each copy with its own state", async () => {
    app.mount({
      ...PILL,
      "src/components/Twice.html": `<div class="twice"><div class="first"><slot /></div><div class="second"><slot /></div></div>`,
      "src/app/index.html": `<main>
        <button class="page-inc" onclick="setCount(count + 1)">+</button>
        <x-twice><b class="kid">{count}</b><x-pill text="{'p' + count}"></x-pill></x-twice>
        <script>const [count, setCount] = pp.state(0);</script>
      </main>`,
    });
    await settle();
    expect(texts(".kid")).toEqual(["0", "0"]);
    await click(".pill-inc", 1);
    await click(".page-inc");
    expect(texts(".kid")).toEqual(["1", "1"]);
    expect(text(".first .pill")).toBe("p1:0+");
    expect(text(".second .pill")).toBe("p1:1+");
  });
});

describe("what a <slot> holds itself", () => {
  it("keeps the state of a component in the fallback while its holder renders", async () => {
    app.mount({
      ...PILL,
      "src/components/Box.html": `<div class="box"><slot><x-pill text="{'fallback ' + pp.props.n}"></x-pill></slot></div>`,
      "src/app/index.html": `<main>
        <button class="page-inc" onclick="setCount(count + 1)">+</button>
        <x-box n="{count}"></x-box>
        <script>const [count, setCount] = pp.state(0);</script>
      </main>`,
    });
    await settle();
    await click(".pill-inc");
    await click(".page-inc");
    expect(text(".box .pill")).toBe("fallback 1:1+");
    expect(log()).toEqual(["pill in"]);
  });
});

describe("a render prop inside a render prop", () => {
  const EACH = {
    "src/components/Each.html": `<ol class="each">
      <template pp-for="(item, i) in pp.props.items"><li key="{pp.props.by ? item[pp.props.by] : item}"><slot item="{item}" index="{i}" /></li></template>
    </ol>`,
  };

  it("lets the inner children read the outer row, the inner row and the page", async () => {
    app.mount({
      ...EACH,
      "src/components/Groups.html": `<div class="groups">
        <template pp-for="g in pp.props.groups"><section key="{g.name}"><slot group="{g}" /></section></template>
      </div>`,
      "src/app/index.html": `<main>
        <button class="tick" onclick="setSuffix(suffix + '.')">tick</button>
        <button class="grow" onclick="setGroups(groups.map((g) => ({ ...g, items: [...g.items, g.name + g.items.length] })))">grow</button>
        <button class="flip" onclick="setGroups([...groups].reverse())">flip</button>
        <x-groups groups="{groups}">
          <template let="group"><x-each items="{group.items}">
            <template let="item, index"><span class="cell">{group.name}/{item}/{index}{suffix}</span></template>
          </x-each></template>
        </x-groups>
        <script>
          const [groups, setGroups] = pp.state([{ name: "a", items: ["a0"] }, { name: "b", items: ["b0", "b1"] }]);
          const [suffix, setSuffix] = pp.state("");
        </script>
      </main>`,
    });
    await settle();
    expect(texts(".cell")).toEqual(["a/a0/0", "b/b0/0", "b/b1/1"]);
    await click(".tick");
    expect(texts(".cell")).toEqual(["a/a0/0.", "b/b0/0.", "b/b1/1."]);
    await click(".grow");
    expect(texts(".cell")).toEqual(["a/a0/0.", "a/a1/1.", "b/b0/0.", "b/b1/1.", "b/b2/2."]);
    await click(".flip");
    expect(texts(".cell")).toEqual(["b/b0/0.", "b/b1/1.", "b/b2/2.", "a/a0/0.", "a/a1/1."]);
  });

  it("hands the row to the children of a component written in the render prop", async () => {
    app.mount({
      ...EACH,
      ...FRAME,
      ...PILL,
      "src/app/index.html": `<main>
        <button class="tick" onclick="setSuffix(suffix + '.')">tick</button>
        <button class="flip" onclick="setItems([...items].reverse())">flip</button>
        <x-each items="{items}">
          <template let="item, index"><x-frame label="{item}"><b class="in">{index}{item}{suffix}</b><x-pill text="{item + suffix}"></x-pill></x-frame></template>
        </x-each>
        <script>
          const [items, setItems] = pp.state(["a", "b", "c"]);
          const [suffix, setSuffix] = pp.state("");
        </script>
      </main>`,
    });
    await settle();
    expect(texts(".in")).toEqual(["0a", "1b", "2c"]);
    await click(".frame-inc", 0);
    await click(".pill-inc", 2);
    await click(".tick");
    expect(texts(".in")).toEqual(["0a.", "1b.", "2c."]);
    await click(".flip");
    expect(texts(".in")).toEqual(["0c.", "1b.", "2a."]);
    expect(texts(".frame-n")).toEqual(["0", "0", "1"]);
    expect(texts(".pill")).toEqual(["c.:1+", "b.:0+", "a.:0+"]);
  });
});

describe("children three components deep, each with a loop of its own", () => {
  it("renders a loop in children of a component in a loop row in children", async () => {
    app.mount({
      ...FRAME,
      ...PILL,
      "src/components/Card.html": `<section class="card"><h3 class="card-title">{pp.props.title}</h3><slot /></section>`,
      "src/app/index.html": `<main>
        <button class="tick" onclick="setSuffix(suffix + '.')">tick</button>
        <button class="add" onclick="setGroups(groups.map((g, i) => i === 0 ? { ...g, items: [...g.items, 'new'] } : g))">add</button>
        <button class="flip" onclick="setGroups([...groups].reverse())">flip</button>
        <x-frame label="all">
          <template pp-for="group in groups">
            <x-card key="{group.name}" title="{group.name + suffix}">
              <template pp-for="(item, i) in group.items">
                <x-pill key="{item}" text="{group.name + i + item + suffix}"></x-pill>
              </template>
            </x-card>
          </template>
        </x-frame>
        <script>
          const [groups, setGroups] = pp.state([{ name: "a", items: ["x"] }, { name: "b", items: ["y", "z"] }]);
          const [suffix, setSuffix] = pp.state("");
        </script>
      </main>`,
    });
    await settle();
    expect(texts(".pill")).toEqual(["a0x:0+", "b0y:0+", "b1z:0+"]);
    await click(".pill-inc", 1);
    await click(".tick");
    expect(texts(".card-title")).toEqual(["a.", "b."]);
    expect(texts(".pill")).toEqual(["a0x.:0+", "b0y.:1+", "b1z.:0+"]);
    await click(".add");
    expect(texts(".pill")).toEqual(["a0x.:0+", "a1new.:0+", "b0y.:1+", "b1z.:0+"]);
    await click(".flip");
    expect(texts(".pill")).toEqual(["b0y.:1+", "b1z.:0+", "a0x.:0+", "a1new.:0+"]);
    await click(".frame-inc");
    expect(text(".frame-n")).toBe("1");
    expect(texts(".pill")).toEqual(["b0y.:1+", "b1z.:0+", "a0x.:0+", "a1new.:0+"]);
  });
});

describe("children beside text of the component placing them", () => {
  it("stand where the <slot> is written, with no white space added around them", async () => {
    app.mount({
      "src/components/Tag.html": `<span class="tag">(<slot />)</span>`,
      "src/components/Quote.html": `<q class="quote"><x-tag>“<slot />”</x-tag></q>`,
      "src/app/index.html": `<main>
        <button class="page-inc" onclick="setCount(count + 1)">+</button>
        <x-tag>word</x-tag><x-tag><b>{count}</b></x-tag><x-tag>{count} of {count + 1}</x-tag><x-quote>said {count}</x-quote>
        <script>const [count, setCount] = pp.state(1);</script>
      </main>`,
    });
    await settle();
    expect($$(".tag").map((tag) => tag.textContent)).toEqual(["(word)", "(1)", "(1 of 2)", "(“said 1”)"]);
    await click(".page-inc");
    expect($$(".tag").map((tag) => tag.textContent)).toEqual(["(word)", "(2)", "(2 of 3)", "(“said 2”)"]);
  });
});

describe("text-only children", () => {
  it("follows several bindings in bare text passed two tags down", async () => {
    app.mount({
      ...FRAME,
      "src/components/Wrap.html": `<div class="wrap"><x-frame label="w"><slot /></x-frame></div>`,
      "src/app/index.html": `<main>
        <button class="page-inc" onclick="setCount(count + 1)">+</button>
        <x-wrap>{count} and {count * 2}</x-wrap>
        <script>const [count, setCount] = pp.state(1);</script>
      </main>`,
    });
    await settle();
    expect(text(".frame")).toBe("0+1 and 2");
    await click(".page-inc");
    await click(".frame-inc");
    expect(text(".frame")).toBe("1+2 and 4");
  });
});

describe("a controlled field among children passed three tags down", () => {
  it("writes the page's state from the field, and the state back into it", async () => {
    app.mount({
      ...FRAME,
      "src/components/Wrap.html": `<div class="wrap"><x-frame label="w"><slot /></x-frame></div>`,
      "src/components/Outer.html": `<div class="outer"><x-wrap><slot /></x-wrap></div>`,
      "src/app/index.html": `<main>
        <p class="said">{name}</p>
        <x-outer><input class="field" value="{name}" oninput="setName(event.target.value.toUpperCase())"></x-outer>
        <script>const [name, setName] = pp.state("");</script>
      </main>`,
    });
    await settle();
    await type(".field", "ada");
    expect(text(".said")).toBe("ADA");
    expect($<HTMLInputElement>(".field").value).toBe("ADA");
    await click(".frame-inc");
    expect($<HTMLInputElement>(".field").value).toBe("ADA");
  });
});
