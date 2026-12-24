import { describe, expect, it, beforeEach, vi } from "vitest";
import { hasSsrMarkup, instantiateApps } from "../ComponentTemplates.js";
import { planHeaders, registerClient, resetClientCode, resolveRegistry } from "../ClientCode.js";
import { registerNativeComponents } from "../NativeComponents.js";
import { PPUtilities } from "../pp-utilities.js";
import { resetPulsePointInstance } from "../test-reset.js";
import { $$, createAppHarness, settle } from "./fixtures/app-harness.js";

describe("SSR markup swap", () => {
  beforeEach(() => {
    resetPulsePointInstance();
    resetClientCode();
    document.body.innerHTML = "";
    document.body.removeAttribute("style");
    document.body.removeAttribute("inert");
    document.body.removeAttribute("aria-busy");
  });

  it("detects and atomically replaces the <!--pp-ssr--> range while preserving siblings", () => {
    const app = {
      components: {
        "src/app/layout.rs": { template: "<header>Top</header><slot />", imports: {} },
        "src/app/page.rs": { template: "<main><h1>Live</h1></main>", imports: {} },
      },
      route: [
        { component: "src/app/layout.rs" },
        { component: "src/app/page.rs" },
      ],
    };

    document.body.innerHTML =
      `<!--pp-ssr--><header>Top</header><main><h1>SSR</h1></main><!--/pp-ssr-->` +
      `<script type="application/json" pp-app>${JSON.stringify(app)}</script>` +
      `<div id="keep-me">sibling</div>`;

    expect(hasSsrMarkup(document.body)).toBe(true);

    instantiateApps(document.body, registerNativeComponents);

    expect(hasSsrMarkup(document.body)).toBe(false);
    expect(document.body.querySelector("script[pp-app]")).toBeNull();
    expect(document.body.querySelector("h1")?.textContent).toBe("Live");
    expect(document.body.querySelector("#keep-me")?.textContent).toBe("sibling");
  });

  it("adopts nested layout and page nodes and binds a compiled click exactly once", () => {
    let clicks = 0;
    registerClient({ handlers: { "save()": () => { clicks++; } } });
    const app = {
      components: {
        shell: { template: "<header>Title</header><section><slot /></section><footer>End</footer>" },
        page: { template: '<main><button pp-onclick="{save()}">Save</button><i>new</i><input></main>' },
      },
      route: [{ component: "shell" }, { component: "page" }],
    };
    document.body.innerHTML = '<!--pp-ssr--><header>Title</header><section><main><button>Save</button><b>old</b><input></main></section><footer>End</footer><!--/pp-ssr-->' +
      '<script type="application/json" pp-app>' + JSON.stringify(app) + '</script>';
    const original = Array.from(document.querySelectorAll("header,section,main,button,input,footer"));
    const input = document.querySelector("input")!;
    input.value = "typed before mount";
    instantiateApps(document.body, registerNativeComponents);
    for (const element of original) expect(document.querySelector(element.localName), element.localName).toBe(element);
    expect(document.querySelector("i")?.textContent).toBe("new");
    expect(input.value).toBe("typed before mount");
    document.querySelector("button")!.click();
    expect(clicks).toBe(1);
  });

  it("resolves only reachable registry entries and keeps inline composition local", () => {
    const shared = { template: "<x-child></x-child>", imports: { "x-child": "child" } };
    registerClient({ registry: "v1", components: {
      shared, child: { template: "cached", imports: { "x-parent": "shared" } }, unused: { template: "unused" },
    } });
    const make = () => ({ registry: "v1", components: { page: { template: "", imports: { "x-parent": "shared" } } }, route: [{component:"page"}] });
    const first = make();
    expect(resolveRegistry(first)).toBe(true);
    expect(Object.keys(first.components)).toEqual(["page", "shared", "child"]);
    expect(Reflect.get(first.components, "shared")).toBe(shared);
    const second = make();
    Object.assign(second.components, {child: {template: "per request"}});
    expect(resolveRegistry(second)).toBe(true);
    expect(Reflect.get(second.components, "child").template).toBe("per request");
    expect(resolveRegistry({...make(), registry:"v2"})).toBe(false);
    resetClientCode();
    expect(resolveRegistry(make())).toBe(false);
  });

  it("adopts a projected button for each cached component with independent state", async () => {
    registerClient({
      registry: "build",
      components: { counter: { template: '<button pp-onclick="{increment()}">{count}</button><script pp-script="count-script"></script>' } },
      scripts: { "count-script": pp => {
        const [count, set] = pp.state(1);
        return {count, increment: () => set(count + 1)};
      }},
      expressions: { count: scope => scope.count },
      handlers: { "increment()": scope => scope.increment() },
    });
    const app = {
      registry: "build",
      components: { page: { template: "<main><x-clicks></x-clicks><x-clicks></x-clicks></main>", imports: { "x-clicks": "counter" } } },
      route: [{ component: "page" }],
    };
    document.body.innerHTML = '<!--pp-ssr--><main>' +
      '<x-clicks pp-ssr><button></button></x-clicks>'.repeat(2) + '</main><!--/pp-ssr-->' +
      '<script type="application/json" pp-app>' + JSON.stringify(app) + '</script>';
    const buttons = Array.from(document.querySelectorAll("button"));
    instantiateApps(document.body, registerNativeComponents);
    expect(document.querySelector("button")).toBe(buttons[0]);
    expect(document.querySelectorAll("button")[1]).toBe(buttons[1]);
    expect(buttons.map(b => b.textContent)).toEqual(["1", "1"]);
    buttons[0].click();
    await vi.waitFor(() => expect(buttons.map(b => b.textContent)).toEqual(["2", "1"]));
  });

  it("learns only fixed runs and rejects missing or malformed navigation values", () => {
    const key = "a".repeat(32);
    const route = [{ component: "page" }];
    const full = { template: "<b>🦀</b>", plan: [key, 3, 2, 4] as [string, ...number[]] };
    expect(resolveRegistry({ components: { page: full }, route })).toBe(true);
    expect(planHeaders()).toEqual({ "X-PP-Plans": key });
    const fixed = "b".repeat(32);
    expect(resolveRegistry({ components: { page: { template: "hello", plan: [fixed, 5] } }, route })).toBe(true);
    const repeated = { template: "", plan: [fixed] as [string], values: [] };
    expect(resolveRegistry({ components: { page: repeated }, route })).toBe(true);
    expect(repeated.template).toBe("hello");
    const page = { template: "", plan: [key] as [string], values: ["Lin &amp; Kai"] };
    expect(resolveRegistry({ components: { page }, route })).toBe(true);
    expect(page.template).toBe("<b>Lin &amp; Kai</b>");
    expect(resolveRegistry({ components: { page: { template: "", plan: [key], values: [] } }, route })).toBe(false);
    resetClientCode();
    expect(resolveRegistry({ components: { page: { template: "", plan: [key], values: ["X"] } }, route })).toBe(false);
  });

  it("hydrates projected leaves on visibility or first click and cancels disconnected work", async () => {
    const wake: Array<() => void> = [];
    const disconnect = vi.fn();
    vi.stubGlobal("IntersectionObserver", class {
      constructor(cb: (entries: { isIntersecting: boolean }[]) => void) {
        wake.push(() => cb([{ isIntersecting: true }]));
      }
      observe() {}
      disconnect = disconnect;
    });
    try {
      let mounts = 0;
      let clicks = 0;
      registerClient({
        scripts: { visible: () => { mounts++; return {}; } },
        handlers: { "choose()": () => { clicks++; } },
      });
      const app = {
        components: {
          page: { template: '<main data-pp-hydrate="visible">' + '<x-waiter></x-waiter>'.repeat(3) + '</main>', imports: { "x-waiter": "waiter" } },
          waiter: { template: '<button pp-onclick="{choose()}">Go</button><script pp-script="visible"></script>' },
        },
        route: [{ component: "page" }],
      };
      document.body.innerHTML = '<!--pp-ssr--><main data-pp-hydrate="visible">' +
        '<x-waiter pp-ssr><button>Go</button></x-waiter>'.repeat(3) + '</main><!--/pp-ssr-->' +
        '<script type="application/json" pp-app>' + JSON.stringify(app).replaceAll("</script", "<\\/script") + '</script>';
      const buttons = document.querySelectorAll("button");
      instantiateApps(document.body, registerNativeComponents);
      expect(mounts).toBe(0);
      expect(wake).toHaveLength(3);
      wake[0]();
      wake[0]();
      expect(mounts).toBe(1);
      buttons[1].click();
      expect(clicks).toBe(1);
      expect(mounts).toBe(2);
      document.querySelectorAll("x-waiter")[2].remove();
      await Promise.resolve();
      wake[2]();
      expect(mounts).toBe(2);
      expect(disconnect).toHaveBeenCalledTimes(3);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("renders data-pp-hydrate in a body, a loop row and a tag's children, and refuses any other data-pp- name", async () => {
    const app = createAppHarness();
    try {
      app.mount({
        "src/components/Leaf.html": "<b>leaf</b>",
        "src/components/Box.html": "<section><slot /></section>",
        "src/app/index.html": `<main><div data-pp-hydrate="visible"><x-leaf></x-leaf></div>
          <template pp-for="n in [1, 2]"><p key="{n}" data-pp-hydrate="visible"><x-leaf></x-leaf></p></template>
          <x-box><i data-pp-hydrate="visible"><x-leaf></x-leaf></i></x-box></main>`,
      });
      await settle();
      expect(app.console).toEqual([]);
      expect($$('[data-pp-hydrate="visible"] b')).toHaveLength(4);
      app.teardown();

      app.mount({ "src/app/index.html": '<main data-pp-other="x">text</main>' });
      await settle();
      expect(app.console.join()).toContain("data-pp-other");
    } finally {
      app.teardown();
    }
  });

  it("keeps first paint when the module and document disagree", () => {
    const report = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      registerClient({ registry: "old", components: {} });
      document.body.innerHTML = '<!--pp-ssr--><p>still here</p><!--/pp-ssr-->' +
        '<script type="application/json" pp-app>{"registry":"new","components":{},"route":[]}</script>';
      const before = document.querySelector("p");
      instantiateApps(document.body, registerNativeComponents);
      expect(document.querySelector("p")).toBe(before);
      expect(report).toHaveBeenCalledWith(expect.stringContaining("registry is out of date"));
    } finally {
      report.mockRestore();
    }
  });

  it("does not cloak document.body during mount when SSR markup is present", () => {
    const app = {
      components: {
        "src/app/layout.rs": { template: "<slot />", imports: {} },
        "src/app/page.rs": { template: "<p>Live</p>", imports: {} },
      },
      route: [
        { component: "src/app/layout.rs" },
        { component: "src/app/page.rs" },
      ],
    };

    document.body.innerHTML =
      `<!--pp-ssr--><p>SSR</p><!--/pp-ssr-->` +
      `<script type="application/json" pp-app>${JSON.stringify(app)}</script>`;

    PPUtilities.getInstance().mount();

    expect(document.body.style.opacity).toBe("");
    expect(document.body.hasAttribute("inert")).toBe(false);
    expect(document.body.querySelector("p")?.textContent).toBe("Live");
  });
});
