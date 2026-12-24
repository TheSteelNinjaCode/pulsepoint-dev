import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { $, $$, click, createAppHarness, settle, text, texts } from "./fixtures/app-harness.js";

// React edge cases around deep trees, refs on changing lists, context read by
// late mounts, external stores, key types, async effect races and stale
// closures. Written through the dev router like
// ReactComponentPatterns.test.ts; each `it` names the React behavior.

const app = createAppHarness();

beforeEach(() => {
  (window as any).__log = [];
});

afterEach(() => {
  app.teardown();
  delete (window as any).__log;
  vi.useRealTimers();
});

const log = () => (window as any).__log as string[];
const expectQuietConsole = () => expect(app.console).toEqual([]);

describe("deep trees", () => {
  // Recursive components are refused by the router on purpose ("stops
  // recursive imports" in settings/__tests__/app-router.test.ts): components
  // expand on the server, which cannot know where the data ends. What React
  // apps get from recursion, PulsePoint gets from depth, so depth must hold.

  it("renders and updates a chain of 40 nested components", async () => {
    const files: Record<string, string> = {};
    for (let level = 1; level <= 40; level++) {
      files[`src/components/L${level}.html`] =
        level === 40
          ? `<div class="leaf">{pp.props.value}</div>`
          : `<!-- import L${level + 1} from "./L${level + 1}.html" --><div class="l${level}"><x-l${level + 1} value="{pp.props.value}"></x-l${level + 1}></div>`;
    }
    app.mount({
      ...files,
      "src/app/index.html": `<!-- import L1 from "@/components/L1.html" -->
        <main><button id="inc" onclick="setN(n + 1)">+</button><x-l1 value="{n}"></x-l1>
        <script>const [n, setN] = pp.state(0);</script></main>`,
    });
    await settle();
    expect(text(".leaf")).toBe("0");

    await click("#inc");

    expect(text(".leaf")).toBe("1");
    expectQuietConsole();
  });

  it("keeps page-owned children current through 35 levels of slot pass-through", async () => {
    const files: Record<string, string> = {};
    for (let level = 1; level <= 35; level++) {
      files[`src/components/W${level}.html`] =
        level === 35
          ? `<section class="w35"><slot /></section>`
          : `<!-- import W${level + 1} from "./W${level + 1}.html" --><div class="w${level}"><x-w${level + 1}><slot /></x-w${level + 1}></div>`;
    }
    app.mount({
      ...files,
      "src/app/index.html": `<!-- import W1 from "@/components/W1.html" -->
        <main><x-w1><button id="inc" onclick="setN(n + 1)">{n}</button></x-w1>
        <script>const [n, setN] = pp.state(0);</script></main>`,
    });
    await settle();
    expect($(".w35 #inc")).not.toBeNull();

    await click("#inc");
    await click("#inc");

    expect(text("#inc")).toBe("2");
    expectQuietConsole();
  });
});

describe("refs on a list whose rows come and go", () => {
  it("attaches a callback ref per row and runs its cleanup for removed rows only", async () => {
    app.mount({
      "src/app/index.html": `
        <main>
          <ul><template pp-for="item in items"><li key="{item}" data-id="{item}" pp-ref="rowRef">{item}</li></template></ul>
          <button id="drop-b" onclick="setItems(items.filter((i) => i !== 'b'))">drop b</button>
          <button id="add-d" onclick="setItems([...items, 'd'])">add d</button>
          <script>
            const [items, setItems] = pp.state(["a", "b", "c"]);
            window.__rows ??= new Map();
            const rowRef = pp.memo(() => (node) => {
              if (!node) return;
              const id = node.dataset.id;
              window.__rows.set(id, node);
              window.__log.push("attach " + id);
              return () => {
                window.__rows.delete(id);
                window.__log.push("detach " + id);
              };
            }, []);
          </script>
        </main>`,
    });
    await settle();
    const rows = (window as any).__rows as Map<string, HTMLElement>;
    expect([...rows.keys()]).toEqual(["a", "b", "c"]);

    await click("#drop-b");
    expect([...rows.keys()].sort()).toEqual(["a", "c"]);

    await click("#add-d");
    expect([...rows.keys()].sort()).toEqual(["a", "c", "d"]);

    // Each tracked node is the live row, and surviving rows were never re-attached.
    for (const [id, node] of rows) {
      expect(node.isConnected).toBe(true);
      expect(node).toBe($(`li[data-id="${id}"]`));
    }
    expect(log()).toEqual(["attach a", "attach b", "attach c", "detach b", "attach d"]);
    delete (window as any).__rows;
    expectQuietConsole();
  });
});

describe("context read by a consumer that mounts later", () => {
  it("gives a newly mounted consumer the provider's current value, not its first", async () => {
    (globalThis as any).LateCtx = null;
    app.mount({
      "src/components/Late.html": `<span class="late">{v}<script>const v = pp.context(globalThis.LateCtx);</script></span>`,
      "src/app/index.html": `<!-- import Late from "@/components/Late.html" -->
        <main>
          <button id="bump" onclick="setV(v + 1)">bump</button>
          <button id="show" onclick="setShown(!shown)">show</button>
          <globalThis.LateCtx.Provider value="{v}">
            <div><template pp-for="k in (shown ? [1] : [])"><x-late key="{k}"></x-late></template></div>
          </globalThis.LateCtx.Provider>
          <script>globalThis.LateCtx ??= pp.createContext(-1); const [v, setV] = pp.state(1); const [shown, setShown] = pp.state(false);</script>
        </main>`,
    });
    await settle();
    await click("#bump");
    await click("#bump");

    await click("#show");
    expect(text(".late")).toBe("3");

    await click("#bump");
    expect(text(".late")).toBe("4");

    await click("#show");
    await click("#bump");
    await click("#show");
    expect(text(".late")).toBe("5");
    delete (globalThis as any).LateCtx;
    expectQuietConsole();
  });
});

describe("an external store read with pp.effect and pp.state", () => {
  const createStore = (initial: number) => {
    let value = initial;
    const listeners = new Set<() => void>();
    return {
      listeners,
      get: () => value,
      set: (next: number) => {
        value = next;
        listeners.forEach((listener) => listener());
      },
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
  };

  it("sees every change and leaves one subscription when a component rerenders often", async () => {
    const store = createStore(0);
    (window as any).__store = store;
    app.mount({
      "src/app/index.html": `
        <main>
          <output id="store">{value}</output>
          <button id="tick" onclick="setTick(tick + 1)">{tick}</button>
          <script>
            const [tick, setTick] = pp.state(0);
            const [value, setValue] = pp.state(() => window.__store.get());
            pp.effect(() => {
              const read = () => setValue(window.__store.get());
              read();
              return window.__store.subscribe(read);
            }, []);
          </script>
        </main>`,
    });
    await settle();

    for (let i = 1; i <= 5; i++) {
      await click("#tick");
      store.set(i);
      await settle();
      expect(text("#store")).toBe(String(i));
    }

    expect(store.listeners.size).toBe(1);
    delete (window as any).__store;
    expectQuietConsole();
  });

});

describe("key types", () => {
  it("treats number and string spellings of a key as the same row", async () => {
    app.mount({
      "src/components/Row.html": `<li class="row">{pp.props.label}:{n}<button class="inc" onclick="setN(n + 1)">+</button>
        <script>const [n, setN] = pp.state(0);</script></li>`,
      "src/app/index.html": `<!-- import Row from "@/components/Row.html" -->
        <main><ul><template pp-for="item in items"><x-row key="{item.id}" label="{item.label}"></x-row></template></ul>
        <button id="stringify" onclick="setItems(items.map((item) => ({ ...item, id: String(item.id) })))">stringify</button>
        <script>const [items, setItems] = pp.state([{ id: 1, label: "one" }, { id: 2, label: "two" }]);</script></main>`,
    });
    await settle();
    await click(".inc", 1);
    const nodes = $$(".row");

    await click("#stringify");

    expect(texts(".row")).toEqual(["one:0+", "two:1+"]);
    expect($$(".row")).toEqual(nodes);
    expectQuietConsole();
  });

  it("warns when a number key and its string spelling collide", async () => {
    app.mount({
      "src/app/index.html": `
        <main><ul><template pp-for="item in items"><li key="{item}">{String(item)}</li></template></ul>
        <script>const [items] = pp.state([1, "1"]);</script></main>`,
    });
    await settle();

    expect(app.console.some((line) => /duplicate key/i.test(line))).toBe(true);
  });
});

describe("async effect races", () => {
  const racePage = `
    <main>
      <input id="q" value="{query}" oninput="setQuery(event.target.value)" />
      <output id="result">{result}</output>
      <script>
        const [query, setQuery] = pp.state("a");
        const [result, setResult] = pp.state("");
        pp.effect(() => {
          let ignore = false;
          const controller = new AbortController();
          window.__requests.push({ query, signal: controller.signal });
          window.__fetch(query, controller.signal).then((data) => {
            if (!ignore) setResult(data);
          });
          return () => {
            ignore = true;
            controller.abort();
          };
        }, [query]);
      </script>
    </main>`;

  it("shows the latest query's response when an older one resolves last", async () => {
    const pending = new Map<string, (data: string) => void>();
    (window as any).__requests = [];
    (window as any).__fetch = (query: string) =>
      new Promise<string>((resolve) => pending.set(query, resolve));
    app.mount({ "src/app/index.html": racePage });
    await settle();

    const input = $<HTMLInputElement>("#q");
    for (const value of ["ab", "abc"]) {
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await settle();
    }

    pending.get("abc")!("result for abc");
    await settle();
    pending.get("a")!("result for a");
    pending.get("ab")!("result for ab");
    await settle();

    expect(text("#result")).toBe("result for abc");
    const requests = (window as any).__requests as { query: string; signal: AbortSignal }[];
    expect(requests.map((request) => [request.query, request.signal.aborted])).toEqual([
      ["a", true],
      ["ab", true],
      ["abc", false],
    ]);
    delete (window as any).__requests;
    delete (window as any).__fetch;
    expectQuietConsole();
  });

  it("aborts the in-flight request when the component unmounts", async () => {
    (window as any).__requests = [];
    (window as any).__fetch = () => new Promise<string>(() => {});
    app.mount({ "src/app/index.html": racePage });
    await settle();

    app.teardown();

    const requests = (window as any).__requests as { signal: AbortSignal }[];
    expect(requests).toHaveLength(1);
    expect(requests[0].signal.aborted).toBe(true);
    delete (window as any).__requests;
    delete (window as any).__fetch;
  });
});

describe("stale closures in long-lived callbacks", () => {
  const intervalPage = (update: string) => `
    <main>
      <output id="n">{n}</output>
      <script>
        const [n, setN] = pp.state(0);
        pp.effect(() => {
          const id = setInterval(() => ${update}, 1000);
          return () => clearInterval(id);
        }, []);
      </script>
    </main>`;

  const tick = async (times: number) => {
    for (let i = 0; i < times; i++) {
      vi.advanceTimersByTime(1000);
      await settle();
    }
  };

  it("keeps reading the first render's state in an interval set up once", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    app.mount({ "src/app/index.html": intervalPage("setN(n + 1)") });
    await settle();

    await tick(3);

    // React: the interval closed over n = 0, so every tick sets 1.
    expect(text("#n")).toBe("1");
    expectQuietConsole();
  });

  it("counts every tick with a functional updater, and clears the interval on unmount", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    app.mount({ "src/app/index.html": intervalPage("setN((value) => value + 1)") });
    await settle();

    await tick(3);
    expect(text("#n")).toBe("3");
    expect(vi.getTimerCount()).toBe(1);

    app.teardown();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("reads current state in an interval whose effect depends on it", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    app.mount({
      "src/app/index.html": `
        <main>
          <output id="n">{n}</output>
          <script>
            const [n, setN] = pp.state(0);
            pp.effect(() => {
              const id = setInterval(() => setN(n + 1), 1000);
              return () => clearInterval(id);
            }, [n]);
          </script>
        </main>`,
    });
    await settle();

    await tick(3);

    expect(text("#n")).toBe("3");
    expectQuietConsole();
  });
});
