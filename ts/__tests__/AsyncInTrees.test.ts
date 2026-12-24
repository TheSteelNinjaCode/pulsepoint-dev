import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { $, $$, click, createAppHarness, settle, text, texts } from "./fixtures/app-harness.js";

// What arrives later in a growing tree: a promise that settles after its
// component has gone, after its row moved, or after its page was left; the
// newest of several requests; a callback prop called after an await; the
// renders of an async handler; a navigation that starts while another is
// still loading; a server call whose component goes before its answer.
// Each test ends with nothing said in the console.

const app = createAppHarness();
const log = () => (globalThis as any).edgeLog as string[];

interface Gate {
  promise: Promise<any>;
  resolve(value?: unknown): void;
}

const gate = (): Gate => {
  let resolve!: (value?: unknown) => void;
  const promise = new Promise((done) => (resolve = done));
  return { promise, resolve };
};

/** The gates a page's scripts wait on, by name, made as they are first asked for. */
const gates = new Map<string, Gate>();
const gateOf = (name: string): Gate => {
  if (!gates.has(name)) gates.set(name, gate());
  return gates.get(name)!;
};
const release = async (name: string, value?: unknown) => {
  gateOf(name).resolve(value);
  await settle();
};

beforeEach(() => {
  (globalThis as any).edgeLog = [];
  gates.clear();
  (globalThis as any).waitFor = (name: string) => gateOf(String(name)).promise;
});

afterEach(() => {
  try {
    expect(app.console.join("\n")).toBe("");
  } finally {
    app.teardown();
    vi.unstubAllGlobals();
    (globalThis as any).edgeLog = [];
  }
});

describe("a promise that settles after its component has gone", () => {
  const LATE = `<p class="late">{value}<script>
    const [value, setValue] = pp.state("waiting");
    pp.effect(() => { waitFor(pp.props.gate ?? "a").then((v) => { edgeLog.push("settled " + v); setValue(v); }); }, []);
  </script></p>`;

  it("sets nothing, renders nothing and says nothing", async () => {
    app.mount({
      "src/components/Late.html": LATE,
      "src/app/index.html": `<main>
        <button class="hide" onclick="setShow(false)">hide</button>
        <template pp-for="k in (show ? [1] : [])"><x-late></x-late></template>
        <script>edgeLog.push("page"); const [show, setShow] = pp.state(true);</script>
      </main>`,
    });
    await settle();
    await click(".hide");
    expect($(".late")).toBeNull();
    const renders = log().filter((entry) => entry === "page").length;

    await release("a", "late");
    expect(log()).toContain("settled late");
    expect($(".late")).toBeNull();
    expect(log().filter((entry) => entry === "page").length).toBe(renders);
  });

  it("does not reach the row that took its key afterwards", async () => {
    app.mount({
      "src/components/Late.html": LATE,
      "src/app/index.html": `<main>
        <button class="drop" onclick="setRows([])">drop</button>
        <button class="again" onclick="setRows([{ id: 'a', gate: 'second' }])">again</button>
        <template pp-for="row in rows"><x-late key="{row.id}" gate="{row.gate}"></x-late></template>
        <script>const [rows, setRows] = pp.state([{ id: "a", gate: "first" }]);</script>
      </main>`,
    });
    await settle();
    await click(".drop");
    await click(".again");
    expect(text(".late")).toBe("waiting");

    await release("first", "old");
    expect(text(".late")).toBe("waiting");
    await release("second", "new");
    expect(text(".late")).toBe("new");
  });

  it("lands in its own row after the rows were reordered", async () => {
    app.mount({
      "src/components/Late.html": LATE,
      "src/app/index.html": `<main>
        <button class="flip" onclick="setRows([...rows].reverse())">flip</button>
        <ul><template pp-for="row in rows"><li key="{row}" class="row"><b>{row}</b> <x-late gate="{row}"></x-late></li></template></ul>
        <script>const [rows, setRows] = pp.state(["a", "b", "c"]);</script>
      </main>`,
    });
    await settle();
    await click(".flip");
    await release("a", "for a");
    await release("c", "for c");
    expect(texts(".row")).toEqual(["c for c", "b waiting", "a for a"]);
  });

  it("is dropped when its parent removes the component in the same turn", async () => {
    app.mount({
      "src/components/Late.html": LATE,
      "src/app/index.html": `<main>
        <p class="state">{show ? "shown" : "hidden"}</p>
        <template pp-for="k in (show ? [1] : [])"><x-late></x-late></template>
        <script>
          const [show, setShow] = pp.state(true);
          pp.effect(() => { waitFor("a").then(() => setShow(false)); }, []);
        </script>
      </main>`,
    });
    await settle();
    await release("a", "late");
    expect(text(".state")).toBe("hidden");
    expect($(".late")).toBeNull();
  });

  it("is dropped when the element was taken out by a script", async () => {
    app.mount({
      "src/components/Late.html": LATE,
      "src/app/index.html": `<main><div class="box"><x-late></x-late></div></main>`,
    });
    await settle();
    $("x-late").remove();
    await settle();
    await release("a", "late");
    expect($(".late")).toBeNull();
  });
});

describe("the newest of several requests", () => {
  const FILES = {
    "src/components/Profile.html": `<p class="profile">{name}<script>
      const [name, setName] = pp.state("…");
      pp.effect(() => {
        let live = true;
        edgeLog.push("load " + pp.props.id);
        waitFor("user" + pp.props.id).then((loaded) => { if (live) setName(loaded); });
        return () => { live = false; edgeLog.push("drop " + pp.props.id); };
      }, [pp.props.id]);
    </script></p>`,
    "src/app/index.html": `<main>
      <button class="next" onclick="setId(id + 1)">next</button>
      <button class="skip" onclick="setId(id + 1); setId((now) => now + 1)">skip</button>
      <x-profile id="{id}"></x-profile>
      <script>const [id, setId] = pp.state(1);</script>
    </main>`,
  };

  it("is the one shown, whichever answer comes last", async () => {
    app.mount(FILES);
    await settle();
    await click(".next");
    await click(".next");
    expect(log()).toEqual(["load 1", "drop 1", "load 2", "drop 2", "load 3"]);

    await release("user3", "Cy");
    await release("user1", "Ada");
    await release("user2", "Bo");
    expect(text(".profile")).toBe("Cy");
  });

  it("is the only one asked for when two changes come in one handler", async () => {
    app.mount(FILES);
    await settle();
    await click(".skip");
    expect(log()).toEqual(["load 1", "drop 1", "load 3"]);
    await release("user3", "Cy");
    expect(text(".profile")).toBe("Cy");
  });
});

describe("a callback prop called after an await", () => {
  const page = (saver: string) => ({
    "src/components/Saver.html": saver,
    "src/app/index.html": `<main>
      <button class="inc" onclick="setCount(count + 1)">+</button>
      <button class="hide" onclick="setShow(false)">hide</button>
      <p class="said">{said}</p>
      <template pp-for="k in (show ? [1] : [])"><x-saver on-saved="{() => setSaid('saved at ' + count)}"></x-saver></template>
      <script>
        const [count, setCount] = pp.state(0);
        const [said, setSaid] = pp.state("");
        const [show, setShow] = pp.state(true);
      </script>
    </main>`,
  });
  const READ_AFTER = `<button class="save" onclick="save()">save<script>
    async function save() { await waitFor("a"); pp.props.onSaved(); }
  </script></button>`;
  const HELD_BEFORE = `<button class="save" onclick="save()">save<script>
    async function save() { const done = pp.props.onSaved; await waitFor("a"); done(); }
  </script></button>`;

  for (const [how, saver] of [["read after the await", READ_AFTER], ["held from before it", HELD_BEFORE]] as const) {
    it(`calls the parent's newest function, ${how}`, async () => {
      app.mount(page(saver));
      await settle();
      await click(".save");
      await click(".inc");
      await click(".inc");
      await release("a");
      expect(text(".said")).toBe("saved at 2");
    });

    it(`still reaches the parent when the child has gone meanwhile, ${how}`, async () => {
      app.mount(page(saver));
      await settle();
      await click(".save");
      await click(".inc");
      await click(".hide");
      expect($(".save")).toBeNull();
      await release("a");
      expect(text(".said")).toBe("saved at 1");
    });
  }
});

describe("an async handler", () => {
  it("renders once for the state it sets between two awaits", async () => {
    app.mount({
      "src/app/index.html": `<main>
        <button class="run" onclick="run()">run</button>
        <p class="out">{a}/{b}</p>
        <script>
          edgeLog.push("render");
          const [a, setA] = pp.state(0);
          const [b, setB] = pp.state(0);
          async function run() {
            setA(1); setB(1);
            await waitFor("a");
            setA(2); setB(2);
            await waitFor("b");
            setA((now) => now + 1); setB((now) => now + 1);
          }
        </script>
      </main>`,
    });
    await settle();
    await click(".run");
    expect(text(".out")).toBe("1/1");
    await release("a");
    expect(text(".out")).toBe("2/2");
    await release("b");
    expect(text(".out")).toBe("3/3");
    expect(log().length).toBe(4);
  });

  it("adds up the updates of promises that settle together", async () => {
    app.mount({
      "src/components/Adder.html": `<button class="add" onclick="add()">add<script>
        async function add() { await waitFor("a"); pp.props.onAdd(); }
      </script></button>`,
      "src/app/index.html": `<main>
        <p class="total">{total}</p>
        <template pp-for="n in [1, 2, 3]"><x-adder key="{n}" on-add="{() => setTotal((now) => now + n)}"></x-adder></template>
        <script>edgeLog.push("render"); const [total, setTotal] = pp.state(0);</script>
      </main>`,
    });
    await settle();
    for (const button of $$(".add")) button.click();
    await settle();
    const before = log().length;
    await release("a");
    expect(text(".total")).toBe("6");
    expect(log().length).toBe(before + 1);
  });

  it("an effect written as an async function runs, is said once, and what it returns is no cleanup", async () => {
    app.mount({
      "src/components/Loader.html": `<p class="loader">{value}<script>
        const [value, setValue] = pp.state("waiting");
        pp.effect(async () => { setValue(await waitFor("a")); }, []);
      </script></p>`,
      "src/app/index.html": `<main>
        <button class="hide" onclick="setShow(false)">hide</button>
        <template pp-for="k in (show ? [1] : [])"><x-loader></x-loader></template>
        <script>const [show, setShow] = pp.state(true);</script>
      </main>`,
    });
    await settle();
    await release("a", "loaded");
    expect(text(".loader")).toBe("loaded");
    await click(".hide");
    expect($(".loader")).toBeNull();
    expect(app.console.splice(0)).toEqual([
      expect.stringMatching(/^warn: \[PP-WARN\] effect for <x-loader> \(src\/components\/Loader\.html\) returned a Promise\./),
    ]);
  });
});

describe("a navigation that starts while another is loading", () => {
  const LAYOUT = `<div class="shell"><p class="title">{title}</p><globalThis.Shell.Provider value="{shell}"><slot /></globalThis.Shell.Provider><script>
    globalThis.Shell ??= pp.createContext(null);
    const [title, setTitle] = pp.state("none");
    const shell = pp.memo(() => ({ setTitle }), []);
  </script></div>`;
  const page = (name: string) => `<main class="${name}">${name}<script>edgeLog.push("ran ${name}");</script></main>`;
  const FILES = {
    "src/app/layout.html": LAYOUT,
    "src/app/index.html": page("home"),
    "src/app/slow/index.html": page("slow"),
    "src/app/fast/index.html": page("fast"),
    "src/app/late/index.html": `<main class="late">{value}<script>
      const shell = pp.context(globalThis.Shell);
      const [value, setValue] = pp.state("waiting");
      pp.effect(() => { waitFor("a").then((v) => { setValue(v); shell.setTitle("told " + v); }); }, []);
    </script></main>`,
  };

  it("shows the page asked for last, and never runs the one left loading", async () => {
    app.mount(FILES);
    await settle();
    const held = gate();
    const slow = app.navigate("/slow", {}, held.promise).catch(() => {});
    await settle();
    await app.navigate("/fast");
    expect(text("main")).toBe("fast");

    held.resolve();
    await slow;
    await settle();
    expect(text("main")).toBe("fast");
    expect(window.location.pathname).toBe("/fast");
    expect(log()).toEqual(["ran home", "ran fast"]);
  });

  it("shows the page once when it is asked for twice while loading", async () => {
    app.mount(FILES);
    await settle();
    const held = gate();
    const first = app.navigate("/slow", {}, held.promise).catch(() => {});
    await settle();
    const second = app.navigate("/slow", {}, held.promise).catch(() => {});
    await settle();
    held.resolve();
    await first;
    await second;
    await settle();
    expect(texts("main")).toEqual(["slow"]);
    expect(log()).toEqual(["ran home", "ran slow"]);
  });

  it("drops what a left page sets later, while the kept layout hears what it is told", async () => {
    app.mount(FILES, "/late");
    await settle();
    expect(text(".late")).toBe("waiting");
    await app.navigate("/fast");
    expect(text("main")).toBe("fast");

    await release("a", "late");
    expect(text("main")).toBe("fast");
    expect(text(".title")).toBe("told late");
  });

  it("goes back to the page on screen when Back comes after a navigation was replaced", async () => {
    app.mount(FILES);
    await settle();
    await app.navigate("/fast");
    const held = gate();
    const slow = app.navigate("/slow", {}, held.promise).catch(() => {});
    await settle();
    await app.navigate("/late");
    held.resolve();
    await slow;
    await settle();
    expect(text("main")).toBe("waiting");
    await app.back();
    expect(window.location.pathname).toBe("/fast");
    expect(text("main")).toBe("fast");
    expect(log()).not.toContain("ran slow");
  });
});

describe("a navigation a page or the reader starts in the middle of another", () => {
  const page = (name: string, script = "") => `<main class="${name}">${name}<script>edgeLog.push("ran ${name}");${script}</script></main>`;
  const FILES = {
    "src/app/layout.html": `<div class="shell"><p class="path">{path}</p><slot /><script>const path = pp.pathname();</script></div>`,
    "src/app/index.html": page("home"),
    "src/app/fast/index.html": page("fast"),
    "src/app/slow/index.html": page("slow"),
    "src/app/slow/loading.html": `<p class="loading">loading slow</p>`,
    "src/app/guarded/index.html": page("guarded", ` pp.effect(() => { pp.redirect("/fast"); }, []);`),
    "src/app/moved/index.html": page("moved", ` pp.redirect("/fast");`),
    "src/app/sent/index.html": page("sent", ` pp.effect(() => { pp.redirect("/fast", { replace: true }); }, []);`),
    "src/app/passed/index.html": page("passed", ` pp.redirect("/fast", { replace: true });`),
    "src/app/form/index.html": `<main class="form">form<button class="save" onclick="pp.redirect('/fast?saved=1#top', { replace: true })">save</button><button class="go" onclick="pp.redirect('/fast', { replace: false })">go</button></main>`,
  };
  const done = () =>
    new Promise<void>((resolve) => document.addEventListener("pp:navigation:complete", () => resolve(), { once: true }));
  /**
   * Mounts the app on the newest entry of the history, so the entries a test
   * counts are the ones it made: a test before it that ended on Back left
   * entries ahead, which the next push would take away.
   */
  const mountLast = async () => {
    history.pushState(null, "", "/");
    app.mount(FILES);
    await settle();
  };

  it("goes back to the entry before when Back comes while a page is loading", async () => {
    app.mount(FILES);
    await settle();
    await app.navigate("/fast");
    const held = gate();
    const slow = app.navigate("/slow", {}, held.promise).catch(() => {});
    await settle();
    expect(text(".loading")).toBe("loading slow");

    await app.back();
    expect([window.location.pathname, text("main"), text(".path")]).toEqual(["/", "home", "/"]);
    held.resolve();
    await slow;
    await settle();
    expect([window.location.pathname, text("main"), $(".loading")]).toEqual(["/", "home", null]);
    expect(log()).toEqual(["ran home", "ran fast", "ran home"]);
  });

  it("takes the loading file away with the navigation it stood for", async () => {
    app.mount(FILES);
    await settle();
    const held = gate();
    const slow = app.navigate("/slow", {}, held.promise).catch(() => {});
    await settle();
    expect(text(".loading")).toBe("loading slow");
    await app.navigate("/fast");
    expect([text("main"), $(".loading")]).toEqual(["fast", null]);
    held.resolve();
    await slow;
    await settle();
    expect([text("main"), text(".path"), $(".loading")]).toEqual(["fast", "/fast", null]);
  });

  it.each(["guarded", "moved"])("ends on the page a page sends the reader on to as it mounts (%s)", async (first) => {
    app.mount(FILES);
    await settle();
    const arrived = done();
    await app.navigate("/" + first);
    await arrived;
    await settle();
    await settle();
    expect([window.location.pathname, text("main"), text(".path")]).toEqual(["/fast", "fast", "/fast"]);
    expect(log()).toEqual(["ran home", "ran " + first, "ran fast"]);
  });

  // `pp.redirect(url, { replace: true })`: the page takes the entry's place.
  it.each(["sent", "passed"])("leaves no entry behind when a page sends the reader on in its own place (%s)", async (first) => {
    await mountLast();
    const entries = history.length;
    const arrived = done();
    await app.navigate("/" + first);
    await arrived;
    await settle();
    await settle();
    expect([window.location.pathname, text("main"), text(".path")]).toEqual(["/fast", "fast", "/fast"]);
    expect(history.length).toBe(entries + 1);

    // Back is the page before the one that sent the reader on, which never runs again.
    await app.back();
    expect([window.location.pathname, text("main"), text(".path")]).toEqual(["/", "home", "/"]);
    expect(log()).toEqual(["ran home", "ran " + first, "ran fast", "ran home"]);
  });

  it("puts the page a handler replaces with in the place of the one on screen", async () => {
    await mountLast();
    await app.navigate("/form");
    const entries = history.length;
    const arrived = done();
    click(".save");
    await arrived;
    await settle();
    expect([window.location.pathname, window.location.search, window.location.hash, text("main"), text(".path")]).toEqual([
      "/fast",
      "?saved=1",
      "#top",
      "fast",
      "/fast",
    ]);
    expect(history.length).toBe(entries);

    await app.back();
    expect([window.location.pathname, text("main")]).toEqual(["/", "home"]);
  });

  it("adds an entry when replace is false, as with no option", async () => {
    await mountLast();
    await app.navigate("/form");
    const entries = history.length;
    const arrived = done();
    click(".go");
    await arrived;
    await settle();
    expect([window.location.pathname, history.length]).toEqual(["/fast", entries + 1]);

    await app.back();
    expect([window.location.pathname, $("main")!.className]).toEqual(["/form", "form"]);
  });

  it("replaces the entry the reader is on when the page asked for before it is still loading", async () => {
    await mountLast();
    await app.navigate("/form");
    const entries = history.length;
    const held = gate();
    const slow = app.navigate("/slow", {}, held.promise).catch(() => {});
    await settle();
    expect(text(".loading")).toBe("loading slow");

    // `/slow` has no entry yet: the one replaced is `/form`'s. Both pages are
    // answered together, the one asked for first before the other.
    const sent = (globalThis as any).pp.redirect("/fast", { replace: true });
    held.resolve();
    await slow;
    await sent;
    await settle();
    expect([window.location.pathname, text("main"), $(".loading"), history.length]).toEqual(["/fast", "fast", null, entries]);
    expect(log()).not.toContain("ran slow");

    await app.back();
    expect([window.location.pathname, text("main")]).toEqual(["/", "home"]);
  });
});

describe("a server call whose component goes before its answer", () => {
  const answers = new Map<string, Gate>();
  const answerOf = (name: string) => {
    if (!answers.has(name)) answers.set(name, gate());
    return answers.get(name)!;
  };

  beforeEach(() => {
    answers.clear();
    vi.stubGlobal("fetch", async (_url: string, request: RequestInit) => {
      const name = (request.headers as Record<string, string>)["X-PP-Function"];
      // The request for the page's token, which a call makes first.
      if (name === undefined) return new Response("", { status: 200 });
      const stopped = new Promise<never>((_, reject) => {
        request.signal?.addEventListener("abort", () => reject(Object.assign(new Error("stopped"), { name: "AbortError" })));
      });
      // The headers come first, then the body: a call can be stopped in either wait.
      await Promise.race([answerOf(name + ":headers").promise, answerOf(name).promise, stopped]);
      const body = new ReadableStream<Uint8Array>({
        async start(controller) {
          controller.enqueue(new TextEncoder().encode(JSON.stringify(await answerOf(name).promise)));
          controller.close();
        },
      });
      return new Response(body, { status: 200, headers: { "Content-Type": "application/json" } });
    });
  });

  const ORDERS = `<section class="orders"><button class="load" onclick="load()">load</button><p class="status">{status}</p><script>
    const [status, setStatus] = pp.state("idle");
    async function load() {
      setStatus("loading");
      const answer = await pp.rpc(pp.props.fn ?? "orders", {});
      edgeLog.push("answered " + answer.total);
      setStatus("loaded " + answer.total);
      pp.props.onLoaded?.(answer.total);
    }
  </script></section>`;

  it("shows the answer while the component is there", async () => {
    app.mount({ "src/components/Orders.html": ORDERS, "src/app/index.html": `<main><x-orders></x-orders></main>` });
    await settle();
    await click(".load");
    expect(text(".status")).toBe("loading");
    answerOf("orders").resolve({ total: 3 });
    await settle();
    expect(text(".status")).toBe("loaded 3");
  });

  it("runs none of the script after the await once the row holding it is gone", async () => {
    app.mount({
      "src/components/Orders.html": ORDERS,
      "src/app/index.html": `<main>
        <button class="drop" onclick="setRows(rows.filter((row) => row !== 'b'))">drop</button>
        <p class="heard">{heard}</p>
        <template pp-for="row in rows"><x-orders key="{row}" fn="{row}" on-loaded="{(total) => setHeard(heard + row + total)}"></x-orders></template>
        <script>const [rows, setRows] = pp.state(["a", "b"]); const [heard, setHeard] = pp.state("");</script>
      </main>`,
    });
    await settle();
    await click(".load", 0);
    await click(".load", 1);
    await click(".drop");
    answerOf("b").resolve({ total: 2 });
    await settle();
    answerOf("a").resolve({ total: 1 });
    await settle();
    expect(log()).toEqual(["answered 1"]);
    expect(texts(".status")).toEqual(["loaded 1"]);
    expect(text(".heard")).toBe("a1");
  });

  it("hands on no answer whose body was still on its way when the component went", async () => {
    app.mount({
      "src/components/Orders.html": ORDERS,
      "src/app/index.html": `<main>
        <button class="hide" onclick="setShow(false)">hide</button>
        <template pp-for="k in (show ? [1] : [])"><x-orders></x-orders></template>
        <script>const [show, setShow] = pp.state(true);</script>
      </main>`,
    });
    await settle();
    await click(".load");
    answerOf("orders:headers").resolve();
    await settle();
    await click(".hide");
    answerOf("orders").resolve({ total: 9 });
    await settle();
    expect(log()).toEqual([]);
  });

  it("stops the call of a page that was left", async () => {
    app.mount({
      "src/components/Orders.html": ORDERS,
      "src/app/layout.html": `<div class="shell"><x-orders fn="kept"></x-orders><slot /></div>`,
      "src/app/index.html": `<main><x-orders fn="left"></x-orders></main>`,
      "src/app/next/index.html": `<main class="next">next</main>`,
    });
    await settle();
    await click(".load", 0);
    await click(".load", 1);
    const rpc = globalThis.fetch;
    await app.navigate("/next");
    vi.stubGlobal("fetch", rpc);
    answerOf("left").resolve({ total: 1 });
    answerOf("kept").resolve({ total: 2 });
    await settle();
    expect(log()).toEqual(["answered 2"]);
    expect(texts(".status")).toEqual(["loaded 2"]);
  });

  it("keeps the call of a row that only moved", async () => {
    app.mount({
      "src/components/Orders.html": ORDERS,
      "src/app/index.html": `<main>
        <button class="flip" onclick="setRows([...rows].reverse())">flip</button>
        <template pp-for="row in rows"><x-orders key="{row}" fn="{row}"></x-orders></template>
        <script>const [rows, setRows] = pp.state(["a", "b"]);</script>
      </main>`,
    });
    await settle();
    await click(".load", 0);
    await click(".flip");
    answerOf("a").resolve({ total: 1 });
    await settle();
    expect(texts(".status")).toEqual(["idle", "loaded 1"]);
  });
});
