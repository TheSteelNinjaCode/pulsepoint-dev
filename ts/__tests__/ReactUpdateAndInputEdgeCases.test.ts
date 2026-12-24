import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { $, click, createAppHarness, settle, text } from "./fixtures/app-harness.js";

// React edge cases around when updates commit (automatic batching), which
// component instance survives a branch swap, and controlled inputs whose DOM
// text is legitimately different from state for a moment (IME composition,
// partially typed numbers). Written through the dev router like
// ReactComponentPatterns.test.ts; each `it` names the React behavior.

const app = createAppHarness();

beforeEach(() => {
  (window as any).__log = [];
  (window as any).__renders = 0;
});

afterEach(() => {
  app.teardown();
  delete (window as any).__log;
  delete (window as any).__renders;
});

const log = () => (window as any).__log as string[];
const renders = () => (window as any).__renders as number;
const expectQuietConsole = () => expect(app.console).toEqual([]);

describe("automatic batching outside the event handler's own tick", () => {
  const batchedPage = (trigger: string) => `
    <main>
      <button id="go" onclick="${trigger}">go</button>
      <output id="o">{a},{b},{c}</output>
      <script>
        const [a, setA] = pp.state(0);
        const [b, setB] = pp.state(0);
        const [c, setC] = pp.state(0);
        window.__renders++;
        pp.effect(() => { window.__log.push(a + "," + b + "," + c); });
        async function afterAwait() {
          await Promise.resolve();
          setA(1); setB(2); setC(3);
        }
        function afterTimeout() {
          setTimeout(() => { setA(1); setB(2); setC(3); }, 0);
        }
        async function afterTwoAwaits() {
          await Promise.resolve();
          setA(1);
          await new Promise((resolve) => setTimeout(resolve, 0));
          setB(2); setC(3);
        }
      </script>
    </main>`;

  it("commits several setters called after an await as one render", async () => {
    app.mount({ "src/app/index.html": batchedPage("afterAwait()") });
    await settle();
    const before = renders();

    await click("#go");
    await settle();

    expect(text("#o")).toBe("1,2,3");
    expect(renders() - before).toBe(1);
    expect(log()).toEqual(["0,0,0", "1,2,3"]);
    expectQuietConsole();
  });

  it("commits several setters called in a setTimeout callback as one render", async () => {
    app.mount({ "src/app/index.html": batchedPage("afterTimeout()") });
    await settle();
    const before = renders();

    await click("#go");
    await settle();

    expect(text("#o")).toBe("1,2,3");
    expect(renders() - before).toBe(1);
    expect(log()).toEqual(["0,0,0", "1,2,3"]);
    expectQuietConsole();
  });

  it("commits once per tick when an async handler sets state across two awaits", async () => {
    app.mount({ "src/app/index.html": batchedPage("afterTwoAwaits()") });
    await settle();
    const before = renders();

    await click("#go");
    await settle();

    expect(text("#o")).toBe("1,2,3");
    expect(renders() - before).toBe(2);
    expect(log()).toEqual(["0,0,0", "1,0,0", "1,2,3"]);
    expectQuietConsole();
  });

  it("applies functional updaters queued after an await in order, in one render", async () => {
    app.mount({
      "src/app/index.html": `
        <main>
          <button id="go" onclick="bumpThrice()">go</button>
          <output id="o">{n}</output>
          <script>
            const [n, setN] = pp.state(0);
            window.__renders++;
            async function bumpThrice() {
              await Promise.resolve();
              setN((v) => v + 1); setN((v) => v + 1); setN((v) => v + 1);
            }
          </script>
        </main>`,
    });
    await settle();
    const before = renders();

    await click("#go");

    expect(text("#o")).toBe("3");
    expect(renders() - before).toBe(1);
    expectQuietConsole();
  });

  it("batches a parent and a child update made after an await into one render each", async () => {
    app.mount({
      "src/components/Kid.html": `<div class="kid">{pp.props.label}:{own}
        <button class="kid-go" onclick="go()">go</button>
        <script>
          const [own, setOwn] = pp.state(0);
          window.__log.push("kid render");
          async function go() {
            await Promise.resolve();
            setOwn(1);
            pp.props.onLabel("B");
          }
        </script></div>`,
      "src/app/index.html": `<!-- import Kid from "@/components/Kid.html" -->
        <main><x-kid label="{label}" on-label="{setLabel}"></x-kid>
        <script>const [label, setLabel] = pp.state("A"); window.__log.push("page render");</script></main>`,
    });
    await settle();
    log().length = 0;

    await click(".kid-go");

    expect(text(".kid")).toBe("B:1 go");
    expect(log().filter((entry) => entry === "page render")).toHaveLength(1);
    // The parent's render refreshes the child's props; the child's own update
    // must not add a second, intermediate child render on top of that.
    expect(log().filter((entry) => entry === "kid render").length).toBeLessThanOrEqual(2);
    expectQuietConsole();
  });
});

describe("swapping what renders in one spot", () => {
  const counter = (name: string) => `<div class="${name.toLowerCase()}">${name}:{n}
    <button class="inc-${name.toLowerCase()}" onclick="setN(n + 1)">+</button>
    <script>
      const [n, setN] = pp.state(0);
      pp.effect(() => {
        window.__log.push("${name} mount");
        return () => window.__log.push("${name} unmount");
      }, []);
    </script></div>`;

  it("unmounts A and mounts B fresh when a branch switches component type", async () => {
    app.mount({
      "src/components/A.html": counter("A"),
      "src/components/B.html": counter("B"),
      "src/app/index.html": `<!-- import { A, B } from "@/components" -->
        <main><button id="swap" onclick="setShowA(!showA)">swap</button>
        <template pp-for="k in (showA ? [1] : [])"><x-a key="{k}"></x-a></template>
        <template pp-for="k in (showA ? [] : [1])"><x-b key="{k}"></x-b></template>
        <script>const [showA, setShowA] = pp.state(true);</script></main>`,
    });
    await settle();
    await click(".inc-a");
    expect(text(".a")).toBe("A:1 +");

    await click("#swap");
    expect($(".a")).toBeNull();
    expect(text(".b")).toBe("B:0 +");

    await click("#swap");
    // React keeps no state for a type that left the tree.
    expect(text(".a")).toBe("A:0 +");
    expect(log()).toEqual(["A mount", "A unmount", "B mount", "B unmount", "A mount"]);
    expectQuietConsole();
  });

  it("keeps state when the same component stays in place and only its props change", async () => {
    // React: cond ? <Counter label="A" /> : <Counter label="B" /> keeps one instance.
    app.mount({
      "src/components/Tally.html": `<div class="tally">{pp.props.label}:{n}
        <button class="inc" onclick="setN(n + 1)">+</button>
        <script>
          const [n, setN] = pp.state(0);
          pp.effect(() => {
            window.__log.push("mount");
            return () => window.__log.push("unmount");
          }, []);
        </script></div>`,
      "src/app/index.html": `<!-- import Tally from "@/components/Tally.html" -->
        <main><button id="swap" onclick="setMode(mode === 'A' ? 'B' : 'A')">swap</button>
        <x-tally label="{mode === 'A' ? 'Apples' : 'Bananas'}"></x-tally>
        <script>const [mode, setMode] = pp.state("A");</script></main>`,
    });
    await settle();
    await click(".inc");
    await click(".inc");
    const node = $(".tally");

    await click("#swap");

    expect(text(".tally")).toBe("Bananas:2 +");
    expect($(".tally")).toBe(node);
    expect(log()).toEqual(["mount"]);
    expectQuietConsole();
  });

  it("resets state when the same component moves between two separate slots", async () => {
    // React: {a && <Counter />}{!a && <Counter />} are two positions, so two instances.
    app.mount({
      "src/components/A.html": counter("A"),
      "src/app/index.html": `<!-- import A from "@/components/A.html" -->
        <main><button id="swap" onclick="setFirst(!first)">swap</button>
        <section id="slot-1"><template pp-for="k in (first ? [1] : [])"><x-a key="{k}"></x-a></template></section>
        <section id="slot-2"><template pp-for="k in (first ? [] : [1])"><x-a key="{k}"></x-a></template></section>
        <script>const [first, setFirst] = pp.state(true);</script></main>`,
    });
    await settle();
    await click(".inc-a");
    expect(text("#slot-1")).toBe("A:1 +");

    await click("#swap");

    expect(text("#slot-1")).toBe("");
    expect(text("#slot-2")).toBe("A:0 +");
    expect(log()).toEqual(["A mount", "A unmount", "A mount"]);
    expectQuietConsole();
  });
});

describe("IME composition in a controlled input", () => {
  const composing = (input: HTMLInputElement, value: string, type: string) => {
    input.value = value;
    input.setSelectionRange(value.length, value.length);
    const event =
      type === "input"
        ? new InputEvent("input", { bubbles: true, isComposing: true, data: value })
        : new CompositionEvent(type, { bubbles: true, data: value });
    input.dispatchEvent(event);
  };

  const imePage = `
    <main>
      <input id="ime" value="{text}" oninput="setText(event.target.value)" />
      <output id="o">{text}</output>
      <output id="tick">{tick}</output>
      <button id="tick-btn" onclick="setTick(tick + 1)">tick</button>
      <script>
        const [text, setText] = pp.state("");
        const [tick, setTick] = pp.state(0);
      </script>
    </main>`;

  it("keeps the composing text, caret, and node while each step rerenders", async () => {
    app.mount({ "src/app/index.html": imePage });
    await settle();
    const input = $<HTMLInputElement>("#ime");
    input.focus();

    input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true, data: "" }));
    for (const step of ["n", "ni", "nih", "niha", "nihao"]) {
      composing(input, step, "input");
      await settle();
      expect(input.value).toBe(step);
      expect(input.selectionStart).toBe(step.length);
    }

    composing(input, "你好", "input");
    composing(input, "你好", "compositionend");
    await settle();

    expect($("#ime")).toBe(input);
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe("你好");
    expect(input.selectionStart).toBe(2);
    expect(text("#o")).toBe("你好");
    expectQuietConsole();
  });

  it("does not overwrite composing text when an unrelated update rerenders mid-composition", async () => {
    app.mount({ "src/app/index.html": imePage });
    await settle();
    const input = $<HTMLInputElement>("#ime");
    input.focus();

    input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true, data: "" }));
    composing(input, "ka", "input");
    await settle();

    (document.getElementById("tick-btn") as HTMLButtonElement).click();
    await settle();

    expect(text("#tick")).toBe("1");
    expect(input.value).toBe("ka");
    expect(input.selectionStart).toBe(2);
    expect(document.activeElement).toBe(input);
    expectQuietConsole();
  });
});

describe("partially typed numbers in a controlled number input", () => {
  // React compares a number input's DOM text loosely against the state value
  // (node.value != value) so "1.0" survives a state of 1. Overwriting it with
  // "1" would eat the user's trailing zero mid-typing.
  const numberPage = `
    <main>
      <input id="num" type="number" value="{amount}"
        oninput="setAmount(event.target.value === '' ? null : Math.min(Number(event.target.value), 5000))" />
      <output id="o">{String(amount)}</output>
      <button id="tick-btn" onclick="setTick(tick + 1)">tick</button>
      <script>
        const [amount, setAmount] = pp.state(null);
        const [tick, setTick] = pp.state(0);
      </script>
    </main>`;

  const typeNumber = async (input: HTMLInputElement, value: string) => {
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
  };

  it.each([
    ["1.0", "1"],
    ["1.50", "1.5"],
    ["0.0", "0"],
    ["01", "1"],
    ["1e3", "1000"],
  ])("keeps the typed text %s while state holds the equal number %s", async (typed, state) => {
    app.mount({ "src/app/index.html": numberPage });
    await settle();
    const input = $<HTMLInputElement>("#num");
    input.focus();

    await typeNumber(input, typed);
    expect(text("#o")).toBe(state);
    expect(input.value).toBe(typed);

    // Still the user's text after an unrelated rerender, focused or not.
    await click("#tick-btn");
    expect(input.value).toBe(typed);
    input.blur();
    await click("#tick-btn");
    expect(input.value).toBe(typed);
    expectQuietConsole();
  });

  it("still writes state back when it differs from the typed number", async () => {
    app.mount({ "src/app/index.html": numberPage });
    await settle();
    const input = $<HTMLInputElement>("#num");

    await typeNumber(input, "9000");
    await click("#tick-btn");

    expect(text("#o")).toBe("5000");
    expect(input.value).toBe("5000");
    expectQuietConsole();
  });

  it("clears to empty when the field is emptied, not to 0", async () => {
    app.mount({ "src/app/index.html": numberPage });
    await settle();
    const input = $<HTMLInputElement>("#num");

    await typeNumber(input, "12");
    await typeNumber(input, "");
    await click("#tick-btn");

    expect(text("#o")).toBe("null");
    expect(input.value).toBe("");
    expectQuietConsole();
  });
});
