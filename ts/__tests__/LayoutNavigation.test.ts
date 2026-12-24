import { afterEach, describe, expect, it } from "vitest";

import { $, click, createAppHarness, settle, text } from "./fixtures/app-harness.js";

// A navigation keeps every layout the next route shares with the one on
// screen, as a Next.js layout stays: the same file at the same place, written
// the same. It keeps its state, effects, refs and nodes, and the page at its
// slot is replaced. The page itself always mounts again.

const app = createAppHarness();

const runs = () => (globalThis as any).runs as Record<string, number>;
afterEach(() => {
  app.teardown();
  delete (globalThis as any).routeTestParams;
  delete (globalThis as any).routeTestQuery;
  delete (globalThis as any).runs;
  delete (globalThis as any).shellBox;
  delete (globalThis as any).Theme;
});

// Counts each mount, each cleanup and each render of the file `name`.
const counted = (name: string) => `
  const runs = (globalThis.runs ??= {});
  pp.effect(() => {
    runs["${name} mounts"] = (runs["${name} mounts"] ?? 0) + 1;
    return () => { runs["${name} cleanups"] = (runs["${name} cleanups"] ?? 0) + 1; };
  }, []);
  pp.effect(() => { runs["${name} renders"] = (runs["${name} renders"] ?? 0) + 1; });`;

const SHELL = {
  "src/app/layout.html": `<div class="shell">
    <button id="more" onclick="setCount(count + 1)">{count}</button>
    <input id="field" pp-ref="{box}">
    <div id="side">side</div>
    <section id="outlet"><slot /></section>
    <script>
      const [count, setCount] = pp.state(0);
      const box = pp.ref(null);
      globalThis.shellBox = box;
      ${counted("shell")}
    </script>
  </div>`,
};

const page = (name: string, shown = name) => `<main class="page">
  <p id="page">${shown} {visits}</p>
  <button id="visit" onclick="setVisits(visits + 1)">visit</button>
  <script>
    const [visits, setVisits] = pp.state(0);
    ${counted(name)}
  </script>
</main>`;

describe("a layout the next route shares", () => {
  it("carries both axes across rebuilt panes only when both pages opt in", async () => {
    const panes = (side: string) => `<main>
      <nav id="menu" data-preserve-scroll="true">menu</nav>
      <div id="local">local</div>
      <div id="one" data-preserve-scroll="${side === "a"}">one</div>
      <div id="two" data-preserve-scroll="${side === "b"}">two</div>
    </main>`;
    app.mount({ ...SHELL, "src/app/a/index.html": panes("a"), "src/app/b/index.html": panes("b") }, "/a");
    await settle();
    const menu = $("#menu");
    for (const id of ["menu", "local", "one", "two"]) {
      const pane = $("#" + id);
      pane.scrollTop = 70;
      pane.scrollLeft = 12;
      if (pane !== menu) pane.dispatchEvent(new Event("scroll"));
    }
    await app.navigate("/b");
    expect($("#menu")).not.toBe(menu);
    expect([$("#menu").scrollTop, $("#menu").scrollLeft]).toEqual([70, 12]);
    for (const id of ["local", "one", "two"]) {
      expect($("#" + id).scrollTop).toBe(0);
    }
    expect(app.console).toEqual([]);
  });

  it("keeps its state, effects, refs and nodes, and the page at its slot is the next one", async () => {
    app.mount({ ...SHELL, "src/app/a/index.html": page("a"), "src/app/b/index.html": page("b") }, "/a");
    await settle();
    await click("#more");
    await click("#visit");
    const field = $<HTMLInputElement>("#field");
    field.value = "typed";
    $("#side").scrollTop = 70;
    const renders = runs()["shell renders"];

    await app.navigate("/b");

    expect(window.location.pathname).toBe("/b");
    expect(text("#page")).toBe("b 0");
    expect(text("#more")).toBe("1");
    expect($("#field")).toBe(field);
    expect(field.value).toBe("typed");
    expect($("#side").scrollTop).toBe(70);
    expect((globalThis as any).shellBox.current).toBe(field);
    expect(runs()).toMatchObject({ "shell mounts": 1, "shell renders": renders, "a mounts": 1, "a cleanups": 1, "b mounts": 1 });
    expect(runs()["shell cleanups"]).toBeUndefined();

    // Both are live: the layout renders, and so does the page.
    await click("#more");
    await click("#visit");
    expect([text("#more"), text("#page")]).toEqual(["2", "b 1"]);
    expect(app.console).toEqual([]);
  });

  it("mounts the page again for the same route with other params, and keeps the layout", async () => {
    app.mount({ ...SHELL, "src/app/users/[id]/index.html": page("user", "user {{ params.id }}") }, "/users/1");
    await settle();
    await click("#more");
    await click("#visit");
    expect(text("#page")).toBe("user 1 1");

    await app.navigate("/users/2?tab=posts");

    expect(text("#page")).toBe("user 2 0");
    expect(text("#more")).toBe("1");
    expect(runs()).toMatchObject({ "shell mounts": 1, "user mounts": 2, "user cleanups": 1 });
    expect(app.console).toEqual([]);
  });

  it("updates the kept layout's pathname on navigation and Back, ignoring query and fragment", async () => {
    history.replaceState(null, "", "/a");
    app.mount({
      "src/app/layout.html": `<div><span id="path">{path}</span><slot />
        <script>const path = pp.pathname(); ${counted("path")}</script></div>`,
      "src/app/a/index.html": page("a"),
      "src/app/b/index.html": page("b"),
    }, "/a");
    await settle();
    const node = $("#path");
    expect(text("#path")).toBe("/a");
    await app.navigate("/b?q=1#page");
    expect($("#path")).toBe(node);
    expect(text("#path")).toBe("/b");
    const renders = runs()["path renders"];
    await app.navigate("/b?q=2");
    expect(runs()["path renders"]).toBe(renders);
    await app.back();
    await app.back();
    expect(text("#path")).toBe("/a");
    expect(runs()["path mounts"]).toBe(1);
  });

  it("restores an initially unscrolled shared pane on Back", async () => {
    app.mount({ ...SHELL, "src/app/a/index.html": page("a"), "src/app/b/index.html": page("b") }, "/a");
    await settle();
    const pane = $("#side");
    await app.navigate("/b");
    pane.scrollTop = 70;
    pane.scrollLeft = 15;
    pane.dispatchEvent(new Event("scroll"));
    await settle();

    await app.back();

    expect($("#side")).toBe(pane);
    expect([pane.scrollTop, pane.scrollLeft]).toEqual([0, 0]);
  });

  it("is kept on Back and Forward too", async () => {
    app.mount({ ...SHELL, "src/app/a/index.html": page("a"), "src/app/b/index.html": page("b") }, "/a");
    await settle();
    await click("#more");
    await app.navigate("/b");
    await click("#more");

    await app.back();

    expect(window.location.pathname).toBe("/a");
    expect(text("#page")).toBe("a 0");
    expect(text("#more")).toBe("2");
    expect(runs()).toMatchObject({ "shell mounts": 1, "a mounts": 2, "b cleanups": 1 });
    expect(app.console).toEqual([]);
  });

  it("keeps the root layout when a nested layout differs, and mounts that one again", async () => {
    const nested = (name: string) => `<div class="nested">
      <button id="${name}-more" onclick="setCount(count + 1)">${name} {count}</button>
      <slot />
      <script>
        const [count, setCount] = pp.state(0);
        ${counted(name)}
      </script>
    </div>`;
    app.mount(
      {
        ...SHELL,
        "src/app/(shop)/layout.html": nested("shop"),
        "src/app/(shop)/cart/index.html": page("cart"),
        "src/app/(shop)/till/index.html": page("till"),
        "src/app/(blog)/layout.html": nested("blog"),
        "src/app/(blog)/post/index.html": page("post"),
      },
      "/cart",
    );
    await settle();
    await click("#more");
    await click("#shop-more");

    await app.navigate("/till");
    expect([text("#more"), text("#shop-more"), text("#page")]).toEqual(["1", "shop 1", "till 0"]);
    expect(runs()).toMatchObject({ "shell mounts": 1, "shop mounts": 1 });

    await app.navigate("/post");
    expect([text("#more"), text("#blog-more"), text("#page")]).toEqual(["1", "blog 0", "post 0"]);
    expect($("#shop-more")).toBeNull();
    expect(runs()).toMatchObject({ "shell mounts": 1, "shop cleanups": 1, "blog mounts": 1 });
    expect(app.console).toEqual([]);
  });

  it("mounts a layout again when the server sends it changed", async () => {
    app.mount({ ...SHELL, "src/app/a/index.html": page("a"), "src/app/b/index.html": page("b") }, "/a");
    await settle();
    await click("#more");

    await app.navigate("/b", {
      "src/app/layout.html": SHELL["src/app/layout.html"].replace(`<div id="side">side</div>`, `<div id="side">changed</div>`),
    });

    expect([text("#side"), text("#more"), text("#page")]).toEqual(["changed", "0", "b 0"]);
    expect(runs()).toMatchObject({ "shell mounts": 2, "shell cleanups": 1 });
    expect(app.console).toEqual([]);
  });

  it("mounts a component the next page is the first to use", async () => {
    app.mount(
      {
        ...SHELL,
        "src/components/Badge.html": `<b class="badge">{pp.props.label}</b>`,
        "src/app/a/index.html": page("a"),
        "src/app/b/index.html": `<main><x-badge label="new"></x-badge></main>`,
      },
      "/a",
    );
    await settle();

    await app.navigate("/b");

    expect(text(".badge")).toBe("new");
    expect(runs()["shell mounts"]).toBe(1);
    expect(app.console).toEqual([]);
  });

  it("shows the loading file where the page goes, and the layout stays live meanwhile", async () => {
    app.mount(
      {
        ...SHELL,
        "src/app/loading.html": `<p class="loading">Loading…</p>`,
        "src/app/a/index.html": page("a"),
        "src/app/b/index.html": page("b"),
      },
      "/a",
    );
    await settle();
    let answer!: () => void;
    const answered = new Promise<void>((resolve) => (answer = resolve));

    const going = app.navigate("/b", {}, answered);
    await settle();
    expect(text("#outlet")).toBe("Loading…");
    expect(runs()).toMatchObject({ "a cleanups": 1 });

    // A render of the layout meanwhile mounts nothing in the page's place.
    await click("#more");
    expect([text("#more"), text("#outlet")]).toEqual(["1", "Loading…"]);
    expect(runs()["a mounts"]).toBe(1);

    answer();
    await going;
    expect([text("#more"), text("#page")]).toEqual(["1", "b 0"]);
    expect($(".loading")).toBeNull();
    expect(runs()).toMatchObject({ "shell mounts": 1, "a mounts": 1, "b mounts": 1 });
    expect(app.console).toEqual([]);
  });

  it("catches what the next page throws, as it would at a full load", async () => {
    app.mount(
      {
        "src/app/layout.html": `<div>
          <p id="caught">{error ? "caught: " + error.message : "fine"}</p>
          <slot />
          <script>const [error] = pp.errorBoundary();</script>
        </div>`,
        "src/components/Profile.html": `<p class="profile">{pp.props.user.name}</p>`,
        "src/app/a/index.html": `<main>a</main>`,
        "src/app/b/index.html": `<main><x-profile user="{null}"></x-profile></main>`,
      },
      "/a",
    );
    await settle();
    expect(text("#caught")).toBe("fine");

    await app.navigate("/b");
    expect(text("#caught")).toMatch(/^caught: /);
  });
});

// A route element is named by its depth, so a layout's `<slot />` places the
// same element whether a page or a nested layout stands below it, and a
// layout stays through a navigation that changes which one does.
describe("a layout whose slot holds a page on one route and a layout on the next", () => {
  const nested = (name: string) => `<div class="nested">
    <button id="${name}-more" onclick="setCount(count + 1)">${name} {count}</button>
    <slot />
    <script>
      const [count, setCount] = pp.state(0);
      ${counted(name)}
    </script>
  </div>`;
  const LOADING = { "src/app/loading.html": `<p class="loading">Loading…</p>` };

  /** The route elements on screen, outermost first. */
  const depths = () => {
    const tags: string[] = [];
    for (let at = $("pulse-route-0"); at; at = at.querySelector(`pulse-route-${tags.length}`)!) tags.push(at.localName);
    return tags;
  };

  // Each route and the one it goes to: [files, from, to, its layouts' button ids, depth there].
  const cases = [
    {
      name: "a nested layout appears under the root",
      files: {
        ...SHELL,
        "src/app/index.html": page("home"),
        "src/app/dashboard/layout.html": nested("dash"),
        "src/app/dashboard/index.html": page("dash-page"),
      },
      from: "/",
      to: "/dashboard",
      fromPage: "home 0",
      toPage: "dash-page 0",
      layouts: ["dash"],
      fromDepth: 2,
      toDepth: 3,
    },
    {
      name: "a route group's layout appears under the root",
      files: {
        ...SHELL,
        "src/app/about/index.html": page("about"),
        "src/app/(shop)/layout.html": nested("shop"),
        "src/app/(shop)/cart/index.html": page("cart"),
      },
      from: "/about",
      to: "/cart",
      fromPage: "about 0",
      toPage: "cart 0",
      layouts: ["shop"],
      fromDepth: 2,
      toDepth: 3,
    },
    {
      name: "one nested layout becomes two others",
      files: {
        ...SHELL,
        "src/app/a/layout.html": nested("a-layout"),
        "src/app/a/index.html": page("a"),
        "src/app/b/layout.html": nested("b-layout"),
        "src/app/b/c/layout.html": nested("c-layout"),
        "src/app/b/c/index.html": page("c"),
      },
      from: "/a",
      to: "/b/c",
      fromPage: "a 0",
      toPage: "c 0",
      fromLayouts: ["a-layout"],
      layouts: ["b-layout", "c-layout"],
      fromDepth: 3,
      toDepth: 4,
    },
  ];

  it.each(cases)("keeps the root layout, with its state, when $name, and back", async (c) => {
    app.mount(c.files, c.from);
    await settle();
    await click("#more");
    await click("#more");
    const field = $<HTMLInputElement>("#field");
    field.value = "typed";
    expect(depths()).toHaveLength(c.fromDepth);
    expect(text("#page")).toBe(c.fromPage);

    await app.navigate(c.to);

    expect(window.location.pathname).toBe(c.to);
    expect(depths()).toHaveLength(c.toDepth);
    expect(text("#page")).toBe(c.toPage);
    expect([text("#more"), $("#field"), field.value]).toEqual(["2", field, "typed"]);
    for (const name of c.layouts) expect(text(`#${name}-more`)).toBe(`${name} 0`);
    for (const name of c.fromLayouts ?? []) expect($(`#${name}-more`)).toBeNull();
    expect(runs()["shell mounts"]).toBe(1);
    expect(runs()["shell cleanups"]).toBeUndefined();

    // What stands below the root is live, and so is the root.
    await click(`#${c.layouts[0]}-more`);
    await click("#visit");
    await click("#more");
    expect([text("#more"), text(`#${c.layouts[0]}-more`)]).toEqual(["3", `${c.layouts[0]} 1`]);
    expect(text("#page")).toBe(c.toPage.replace(/0$/, "1"));

    await app.navigate(c.from);

    expect(depths()).toHaveLength(c.fromDepth);
    expect(text("#page")).toBe(c.fromPage);
    expect(text("#more")).toBe("3");
    for (const name of c.layouts) {
      expect($(`#${name}-more`)).toBeNull();
      expect(runs()[`${name} cleanups`]).toBe(1);
    }

    await app.back();

    expect(window.location.pathname).toBe(c.to);
    expect(depths()).toHaveLength(c.toDepth);
    expect(text("#page")).toBe(c.toPage);
    expect(text("#more")).toBe("3");
    for (const name of c.layouts) expect(runs()[`${name} mounts`]).toBe(2);
    expect(runs()["shell mounts"]).toBe(1);
    expect($("#field")).toBe(field);
    expect(app.console).toEqual([]);
  });

  it.each(cases)("shows the loading file in the page's place when $name, and back", async (c) => {
    app.mount({ ...LOADING, ...c.files }, c.from);
    await settle();
    await click("#more");

    for (const [to, depth, shown] of [
      [c.to, c.fromDepth, c.toPage],
      [c.from, c.toDepth, c.fromPage],
    ] as const) {
      let answer!: () => void;
      const answered = new Promise<void>((resolve) => (answer = resolve));
      const going = app.navigate(to, {}, answered);
      await settle();

      // The page's element, the deepest of the route on screen, holds it.
      const pageAt = $(`pulse-route-${depth - 1}`);
      expect(pageAt.innerHTML).toBe(`<p class="loading">Loading…</p>`);
      expect(text("#more")).toBe("1");

      answer();
      await going;
      expect($(".loading")).toBeNull();
      expect(text("#page")).toBe(shown);
      expect(text("#more")).toBe("1");
    }
    expect(runs()["shell mounts"]).toBe(1);
    expect(app.console).toEqual([]);
  });
});

// A provider a layout wraps around its `<slot />` reaches every component
// below it in the route, as it reaches the layout's own children: the page,
// the layouts nested in it and what they hold.
describe("a provider around a layout's slot", () => {
  const reads = (id: string) =>
    `<main id="${id}">${id} {theme}<script>const theme = pp.context(globalThis.Theme);</script></main>`;
  const files = {
    "src/app/layout.html": `<div>
      <globalThis.Theme.Provider value="{theme}"><slot /></globalThis.Theme.Provider>
      <button id="toggle" onclick="setTheme(theme === 'dark' ? 'light' : 'dark')">{theme}</button>
      <script>
        globalThis.Theme ??= pp.createContext("none");
        const [theme, setTheme] = pp.state("dark");
      </script>
    </div>`,
    "src/app/(shop)/layout.html": `<section id="shop">shop {theme} <globalThis.Theme.Provider value="{theme + '-shop'}"><slot /></globalThis.Theme.Provider><script>const theme = pp.context(globalThis.Theme);</script></section>`,
    "src/app/(shop)/cart/index.html": reads("cart"),
    "src/app/(blog)/layout.html": `<section id="blog"><slot /></section>`,
    "src/app/(blog)/post/index.html": reads("post"),
    "src/app/a/index.html": reads("a"),
    "src/app/b/index.html": reads("b"),
  };

  it("reaches the page on first mount, and renders it again when it changes", async () => {
    app.mount(files, "/a");
    await settle();
    expect(text("#a")).toBe("a dark");

    await click("#toggle");
    expect(text("#a")).toBe("a light");
    expect(app.console).toEqual([]);
  });

  it("reaches a nested layout and the page in it", async () => {
    app.mount(files, "/cart");
    await settle();
    expect([text("#shop"), text("#cart")]).toEqual(["shop dark cart dark-shop", "cart dark-shop"]);

    await click("#toggle");
    expect(text("#cart")).toBe("cart light-shop");
    expect(app.console).toEqual([]);
  });

  it("reaches the next page while the layout stays, and its changes after", async () => {
    app.mount(files, "/a");
    await settle();
    await click("#toggle");

    await app.navigate("/b");
    expect([text("#toggle"), text("#b")]).toEqual(["light", "b light"]);

    await click("#toggle");
    expect(text("#b")).toBe("b dark");
    expect(app.console).toEqual([]);
  });

  it("is the default below a layout that left with its provider", async () => {
    app.mount(files, "/cart");
    await settle();
    expect(text("#cart")).toBe("cart dark-shop");

    await app.navigate("/post");
    expect(text("#post")).toBe("post dark");

    await click("#toggle");
    expect(text("#post")).toBe("post light");
    expect(app.console).toEqual([]);
  });
});

describe("route snapshots", () => {
  it("keeps decoded params stable on query changes and gives the new page its own params immediately", async () => {
    history.replaceState(null, "", "/users/a%2Fb?q=hello+world&tag=a&tag=b&blank=#part");
    app.mount({
      "src/app/layout.html": `<div><span id="user">{id}</span><slot />
        <script>
          const params = pp.params();
          const id = params.id ?? "none";
          globalThis.routeTestParams = params;
          ${counted("params")}
        </script></div>`,
      "src/app/users/[id]/index.html": `<main id="new">{id}<script>
        const id = pp.params().id;
        globalThis.routeTestQuery = pp.searchParams();
      </script></main>`,
      "src/app/index.html": "<main>Home</main>",
    }, "/users/a%2Fb");
    await settle();
    const globals = globalThis as any;
    const original = globals.routeTestParams;
    const query = globals.routeTestQuery;
    expect(text("#user")).toBe("a/b");
    expect(Object.isFrozen(original)).toBe(true);
    expect(Object.getPrototypeOf(original)).toBe(null);
    expect(query.get("q")).toBe("hello world");
    expect(query.get("missing")).toBeNull();
    expect(query.get("blank")).toBe("");
    expect(query.getAll("tag")).toEqual(["a", "b"]);
    expect([...query]).toEqual([...new URLSearchParams(location.search)]);
    expect(query.set).toBeUndefined();
    query.forEach((_v: string, _k: string, owner: unknown) => expect(owner).toBe(query));
    const renders = runs()["params renders"];
    await app.navigate("/users/a%2Fb?q=changed");
    expect(runs()["params renders"]).toBe(renders);
    expect(globals.routeTestQuery.get("q")).toBe("changed");
    expect(query.get("q")).toBe("hello world");
    await app.navigate("/users/2?q=changed");
    expect(text("#new")).toBe("2");
    expect(text("#user")).toBe("2");
    await app.navigate("/");
    expect(text("#user")).toBe("none");
    await app.back();
    expect(text("#user")).toBe("2");
  });

  it("updates a shared search reader on Back and ignores pathname-only changes", async () => {
    history.replaceState(null, "", "/a");
    app.mount({
      "src/app/layout.html": `<div><span id="term">{term}</span><slot />
        <script>const term = pp.searchParams().get("q") ?? "all"; ${counted("search")}</script></div>`,
      "src/app/a/index.html": page("a"),
      "src/app/b/index.html": page("b"),
    }, "/a");
    await settle();
    await app.navigate("/a?q=%26%2B");
    expect(text("#term")).toBe("&+");
    const renders = runs()["search renders"];
    await app.navigate("/b?q=%26%2B");
    expect(runs()["search renders"]).toBe(renders);
    await app.back();
    await app.back();
    expect(text("#term")).toBe("all");
  });

  it("freezes catch-all arrays and omits a missing optional tail", async () => {
    app.mount({
      "src/app/files/[[...parts]]/index.html": `<main>Files<script>
        globalThis.routeTestParams = pp.params();
      </script></main>`,
    }, "/files/a%2Fb/%2520");
    await settle();
    const parts = (globalThis as any).routeTestParams.parts;
    expect(parts).toEqual(["a/b", "%20"]);
    expect(Object.isFrozen(parts)).toBe(true);
    await app.navigate("/files");
    expect(Object.keys((globalThis as any).routeTestParams)).toEqual([]);
  });
});
