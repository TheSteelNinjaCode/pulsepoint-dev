import { afterEach, describe, expect, it } from "vitest";

import { click, createAppHarness, settle } from "./fixtures/app-harness.js";

// The order a tree mounts in: a component's script (its render) runs before
// those of the components it writes; its layout effects run once its subtree
// has mounted, child first; effects run after every layout effect, child
// first, the page last. A loop row, children a tag passes, a context provider
// between two components, and a row a later render adds keep it. (React runs
// every render of a commit before any layout effect; here a component's layout
// effects come before its next sibling renders.)

const app = createAppHarness();

declare global {
  // eslint-disable-next-line no-var
  var mountLog: string[];
}

afterEach(() => app.teardown());

const logged = (name: string) => `
  <script>
    const name = ${name};
    mountLog.push("script " + name);
    pp.layoutEffect(() => { mountLog.push("layout " + name); }, []);
    pp.effect(() => { mountLog.push("effect " + name); }, []);
  </script>`;

const files = {
  "src/components/Leaf.html": `<span class="leaf">${logged('"leaf " + pp.props.name')}{pp.props.name}</span>`,
  "src/components/Panel.html": `<section class="panel">${logged('"panel"')}<slot /></section>`,
  "src/components/Themed.html": `<b class="themed">${logged('"themed"')}{pp.context(globalThis.Theme)}</b>`,
};

describe("mount order", () => {
  it("runs scripts parent first, then layout effects and effects child first", async () => {
    globalThis.mountLog = [];
    app.mount({
      ...files,
      "src/app/index.html": `<main>
        <script>
          globalThis.Theme ??= pp.createContext("light");
          mountLog.push("script page");
          pp.layoutEffect(() => { mountLog.push("layout page"); }, []);
          pp.effect(() => { mountLog.push("effect page"); }, []);
        </script>
        <x-leaf name="a"></x-leaf>
        <x-panel><x-leaf name="passed"></x-leaf></x-panel>
        <globalThis.Theme.Provider value="dark"><x-themed></x-themed></globalThis.Theme.Provider>
      </main>`,
    });
    await settle();

    const log = globalThis.mountLog;
    const scripts = log.filter((entry) => entry.startsWith("script"));
    const layouts = log.filter((entry) => entry.startsWith("layout"));
    const effects = log.filter((entry) => entry.startsWith("effect"));
    // Each component once.
    expect(scripts.sort()).toEqual(
      ["script leaf a", "script leaf passed", "script page", "script panel", "script themed"].sort(),
    );
    // A parent's script runs before those of the components it writes.
    const at = (entry: string) => log.indexOf(entry);
    expect(at("script page")).toBeLessThan(at("script leaf a"));
    expect(at("script page")).toBeLessThan(at("script panel"));
    expect(at("script panel")).toBeLessThan(at("script leaf passed"));
    expect(at("script page")).toBeLessThan(at("script themed"));
    // A component's layout effects run once its own subtree has mounted
    // (before its next sibling renders), every one before any effect.
    expect(at("script leaf passed")).toBeLessThan(at("layout leaf passed"));
    expect(at("layout leaf passed")).toBeLessThan(at("layout panel"));
    expect(at("layout themed")).toBeLessThan(at("layout page"));
    expect(Math.max(...layouts.map(at))).toBeLessThan(Math.min(...effects.map(at)));
    // Child first, the page last.
    for (const phase of ["layout", "effect"]) {
      expect(at(`${phase} leaf passed`)).toBeLessThan(at(`${phase} panel`));
      expect(at(`${phase} page`)).toBe(Math.max(...log.filter((e) => e.startsWith(phase)).map(at)));
    }
    expect(document.querySelector(".themed")!.textContent!.trim()).toBe("dark");
  });

  it("mounts loop rows after their parent's script, and a row a later render adds the same way", async () => {
    globalThis.mountLog = [];
    app.mount({
      ...files,
      "src/app/index.html": `<main>
        <script>
          const [names, setNames] = pp.state(["one", "two"]);
          mountLog.push("script page " + names.length);
          pp.effect(() => { mountLog.push("effect page " + names.length); }, [names]);
        </script>
        <button class="add" onclick="setNames([...names, 'three'])">add</button>
        <ul><template pp-for="name in names"><li key="{name}"><x-leaf name="{name}"></x-leaf></li></template></ul>
      </main>`,
    });
    await settle();

    const first = [...globalThis.mountLog];
    const at = (entry: string) => first.indexOf(entry);
    expect(at("script page 2")).toBeLessThan(at("script leaf one"));
    expect(at("script leaf one")).toBeLessThan(at("script leaf two"));
    expect(at("effect leaf one")).toBeLessThan(at("effect page 2"));
    expect(at("effect leaf two")).toBeLessThan(at("effect page 2"));

    globalThis.mountLog = [];
    await click(".add");
    const added = globalThis.mountLog;
    expect(added.filter((entry) => entry.includes("leaf"))).toEqual([
      "script leaf three",
      "layout leaf three",
      "effect leaf three",
    ]);
    expect(added.indexOf("script page 3")).toBeLessThan(added.indexOf("script leaf three"));
    expect(added.indexOf("effect leaf three")).toBeLessThan(added.indexOf("effect page 3"));
  });

  it("mounts a nested element as it connects: its class has no mount method", async () => {
    app.mount({
      ...files,
      "src/app/index.html": `<!-- import Leaf from "@/components/Leaf.html" -->
        <main><x-leaf name="a"></x-leaf><x-leaf name="b"></x-leaf>
        <script>globalThis.mountLog = []; const page = 1;</script></main>`,
    });
    await settle();
    const leaf = document.querySelector("x-leaf")!;
    // The browser's own callbacks mount it, as they do an element a script made.
    const own = Object.getPrototypeOf(leaf);
    expect(Object.getOwnPropertySymbols(own)).toEqual([]);
    expect(Object.getOwnPropertyNames(own).sort()).toEqual(
      ["adoptedCallback", "connectedCallback", "connectedMoveCallback", "constructor", "disconnectedCallback", "props"],
    );
    expect(Array.from(document.querySelectorAll(".leaf"), (el) => el.textContent!.trim())).toEqual(["a", "b"]);
  });
});

it("mounts a deep tree without one browser callback inside another", async () => {
  // A browser runs only some forty callbacks inside one another (Chrome's
  // limit is 44), whatever stack is left, so a component that mounted inside
  // its parent's `connectedCallback` would end the tree there.
  let running = 0;
  let deepest = 0;
  const define = customElements.define;
  customElements.define = function (name, element, options) {
    const connected = element.prototype.connectedCallback;
    if (connected !== undefined) {
      element.prototype.connectedCallback = function (this: HTMLElement) {
        deepest = Math.max(deepest, ++running);
        try {
          connected.call(this);
        } finally {
          running--;
        }
      };
    }
    define.call(customElements, name, element, options);
  };
  try {
    const depth = 120;
    app.mount({
      "src/components/DeepLevel.html": `<div class="deep">
        <script>
          const [n, setN] = pp.state(0);
          pp.layoutEffect(() => { mountLog.push(pp.props.at); }, []);
        </script>
        <button onclick="setN(n + 1)">{n}</button><slot />
      </div>`,
      "src/app/index.html": `<!-- import DeepLevel from "@/components/DeepLevel.html" -->
        <main>
          <script>globalThis.mountLog = [];</script>
          ${Array.from({ length: depth }, (_, at) => `<x-deep-level at="${at}">`).join("")}<i id="leaf">leaf</i>${"</x-deep-level>".repeat(depth)}
        </main>`,
    });
    await settle();

    expect(document.querySelectorAll(".deep").length).toBe(depth);
    expect(document.getElementById("leaf")?.textContent).toBe("leaf");
    // Child first, as in a shallow tree.
    expect(globalThis.mountLog.map(Number)).toEqual(Array.from({ length: depth }, (_, at) => depth - 1 - at));
    expect(deepest).toBeLessThanOrEqual(2);
    const buttons = document.querySelectorAll<HTMLButtonElement>(".deep > button");
    buttons[depth - 1].click();
    await settle();
    expect(buttons[depth - 1].textContent).toBe("1");
    expect(app.console).toEqual([]);
  } finally {
    customElements.define = define;
  }
});

it("ends a component that renders itself forever at 200 levels, and says which", async () => {
  app.mount({
    "src/components/Endless.html": `<div class="endless">{pp.props.at}
      <template pp-for="next in [pp.props.at + 1]"><x-endless key="{next}" at="{next}"></x-endless></template>
    </div>`,
    "src/app/index.html": `<main><x-endless at="{1}"></x-endless><p id="beside">{said}</p><script>const said = "still here";</script></main>`,
  });
  await settle();

  // The page is a component too.
  expect(document.querySelectorAll(".endless").length).toBe(199);
  expect(document.getElementById("beside")?.textContent).toBe("still here");
  expect(app.console).toHaveLength(1);
  expect(app.console[0]).toContain("[PP-ERROR] Component <x-endless> was not mounted");
  expect(app.console[0]).toContain("src/components/Endless.html");
});
