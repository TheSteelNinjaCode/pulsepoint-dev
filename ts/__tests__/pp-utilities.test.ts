import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PPUtilities } from "../pp-utilities.js";
import { getRedirectUrlFromResponse } from "../ServerRedirectPolicy.js";
import { PP_CONTEXT_TYPE, type ComponentHooksAPI } from "../ComponentRuntime.js";
import { resetPulsePointInstance } from "../test-reset.js";
import { instantiateApps, loadingFor } from "../ComponentTemplates.js";

// jsdom has no second document to go to. A test that takes the runtime's
// full-page-load path reads `leaveTo` instead of leaving.
beforeEach(() => {
  vi.spyOn(PPUtilities.prototype as any, "leaveTo").mockImplementation(() => {});
});

describe("PPUtilities public runtime contract", () => {
  beforeEach(() => {
    resetPulsePointInstance();
  });

  afterEach(() => {
    resetPulsePointInstance();
    vi.restoreAllMocks();
  });

  it("exposes the expected public utility methods", () => {
    const pp = PPUtilities.getInstance() as any;

    expect(PPUtilities.PUBLIC_METHODS).toEqual([
      "createContext",
      "mount",
      "redirect",
      "registerClient",
      "rpc",
      "socket",
      "enablePerf",
      "disablePerf",
      "getPerfStats",
      "resetPerfStats",
    ]);

    PPUtilities.PUBLIC_METHODS.forEach((methodName) => {
      expect(typeof pp[methodName]).toBe("function");
    });
  });

  it("creates component runtimes with hooks, props, and public utilities", () => {
    const pp = PPUtilities.getInstance();
    const hooks = {
      state: vi.fn(),
      effect: vi.fn(),
      layoutEffect: vi.fn(),
      ref: vi.fn(),
      memo: vi.fn(),
      context: vi.fn(),
      props: { tone: "warm" },
    } as unknown as ComponentHooksAPI;

    const runtime = pp.createComponentRuntime(hooks);

    expect(runtime.state).toBe(hooks.state);
    expect(runtime.effect).toBe(hooks.effect);
    expect(runtime.layoutEffect).toBe(hooks.layoutEffect);
    expect(runtime.ref).toBe(hooks.ref);
    expect(runtime.memo).toBe(hooks.memo);
    expect(runtime.context).toBe(hooks.context);
    expect(runtime.props).toBe(hooks.props);
    expect(typeof runtime.createContext).toBe("function");
    expect(typeof runtime.mount).toBe("function");
    expect(typeof runtime.redirect).toBe("function");
    expect(typeof runtime.rpc).toBe("function");
  });

  it("lets hook implementations override same-named public utilities", () => {
    const pp = PPUtilities.getInstance();
    const hookMount = vi.fn();
    const hooks = {
      state: vi.fn(),
      effect: vi.fn(),
      layoutEffect: vi.fn(),
      ref: vi.fn(),
      memo: vi.fn(),
      context: vi.fn(),
      props: {},
      mount: hookMount,
    } as unknown as ComponentHooksAPI & { mount: () => void };

    const runtime = pp.createComponentRuntime(hooks);

    expect(runtime.mount).toBe(hookMount);
  });

  it("creates React-pattern context tokens with a render-only Provider", () => {
    const context = PPUtilities.getInstance().createContext("light");

    expect(context.$$typeof).toBe(PP_CONTEXT_TYPE);
    expect(context.defaultValue).toBe("light");
    expect(typeof context.Provider).toBe("function");
    expect(() => {
      context.Provider({ value: "dark", children: "content" });
    }).toThrow("Context.Provider() can only be used while a component is rendering.");
  });
});

describe("PPUtilities navigation scroll behavior", () => {
  let scrollX = 0;
  let scrollY = 0;

  const setWindowScroll = (left: number, top: number) => {
    scrollX = left;
    scrollY = top;
    document.documentElement.scrollLeft = left;
    document.documentElement.scrollTop = top;
  };

  const createPageDocument = (
    pageId: string,
    bodyHtml: string | null = null,
  ): Document => {
    const parser = new DOMParser();

    return parser.parseFromString(
      `<!doctype html><html><head><title>${pageId}</title></head><body>${bodyHtml ?? `<main data-page="${pageId}">Page ${pageId}</main>`}</body></html>`,
      "text/html",
    );
  };

  // The route's own elements, as the runtime makes them: the layout's
  // markup around the page's.
  const createDashboardBody = (pageId: string): string => `
    <div id="shell-scroll">Shell</div>
    <pulse-route-0>
      <aside class="layout-sidebar">
        <div id="sidebar-scroll">Sidebar ${pageId}</div>
      </aside>
      <pulse-route-1>
        <main id="page-scroll">Page ${pageId}</main>
      </pulse-route-1>
    </pulse-route-0>
  `;

  const prepareNavigationSpies = (
    pageId: string,
    mockNavigationCompletion = true,
  ) => {
    const utils = PPUtilities.getInstance() as any;

    vi.spyOn(utils, "dispatchNavigationEvent").mockImplementation(() => {});
    vi.spyOn(utils, "beginLoadingTransition").mockReturnValue(null);
    vi.spyOn(utils, "disableTransitions").mockImplementation(() => {});
    vi.spyOn(utils, "hideBodyForHydration").mockImplementation(() => {});
    vi.spyOn(utils, "resetGlobalCaches").mockImplementation(() => {});
    if (mockNavigationCompletion) {
      vi.spyOn(utils, "handleNavigationCompletion").mockResolvedValue(undefined);
    }
    vi.spyOn(utils, "fetchPageContent").mockResolvedValue(createPageDocument(pageId));

    return utils;
  };

  beforeEach(() => {
    resetPulsePointInstance();

    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      callback(0);
      return 1;
    });
    vi.stubGlobal("cancelAnimationFrame", vi.fn());

    setWindowScroll(0, 0);

    Object.defineProperty(window, "scrollX", {
      configurable: true,
      get: () => scrollX,
    });
    Object.defineProperty(window, "scrollY", {
      configurable: true,
      get: () => scrollY,
    });
    Object.defineProperty(window, "scrollTo", {
      configurable: true,
      writable: true,
      value: vi.fn((left: number, top: number) => {
        setWindowScroll(left, top);
      }),
    });

    document.body.innerHTML = '<main data-page="current">Current page</main>';
    history.replaceState(null, "", "/current");
  });

  afterEach(() => {
    resetPulsePointInstance();
    document.body.innerHTML = "";
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("completes a navigation in a hidden tab, where no frame runs", async () => {
    vi.stubGlobal("requestAnimationFrame", () => 1);
    const utils = prepareNavigationSpies("next", false);

    await utils.navigateTo("/next");

    expect(window.location.pathname).toBe("/next");
    expect(utils.isNavigating).toBe(false);
  });

  it("takes the language and direction of the page it navigates to", async () => {
    // ATLAS-06: `<html lang dir>` stayed the first page's, so a page in
    // Arabic reached by a link was laid out left to right.
    document.documentElement.setAttribute("lang", "en");
    document.documentElement.setAttribute("dir", "ltr");
    const utils = prepareNavigationSpies("next");
    const arabic = new DOMParser().parseFromString(
      '<!doctype html><html lang="ar" dir="rtl"><body><main>next</main></body></html>',
      "text/html",
    );
    utils.fetchPageContent.mockResolvedValue(arabic);

    await utils.navigateTo("/ar/next");
    expect(document.documentElement.getAttribute("lang")).toBe("ar");
    expect(document.documentElement.getAttribute("dir")).toBe("rtl");

    utils.fetchPageContent.mockResolvedValue(
      new DOMParser().parseFromString(
        '<!doctype html><html lang="en"><body><main>back</main></body></html>',
        "text/html",
      ),
    );
    await utils.navigateTo("/en/back");
    expect(document.documentElement.getAttribute("lang")).toBe("en");
    expect(document.documentElement.hasAttribute("dir")).toBe(false);
    document.documentElement.removeAttribute("lang");
  });

  it("shows a page the server rendered for a 404 in place", async () => {
    const utils = PPUtilities.getInstance() as any;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response("<html><body><main>Not here</main></body></html>", {
          status: 404,
          headers: { "Content-Type": "text/html; charset=utf-8" },
        }),
      ),
    );

    const page = await utils.fetchPageContent("/missing");

    expect(page).toBeInstanceOf(Document);
    expect((page as Document).body.textContent).toBe("Not here");
  });

  it("falls back to a full load for a failure with no page", async () => {
    const utils = PPUtilities.getInstance() as any;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response("", { status: 502, statusText: "Bad Gateway" })),
    );

    await expect(utils.fetchPageContent("/down")).rejects.toThrow("Navigation failed: 502");
  });

  it("resets window scroll on push navigation", async () => {
    const utils = prepareNavigationSpies("next");

    setWindowScroll(0, 280);

    await utils.navigateTo("/next");

    expect(window.location.pathname).toBe("/next");
    expect(scrollY).toBe(0);
    expect((history.state as Record<string, unknown> | null)?.__ppScrollPositions).toBeUndefined();
  });

  it("stores outgoing scroll before pushing a new history entry", async () => {
    const utils = prepareNavigationSpies("next");
    const replaceStateSpy = vi.spyOn(history, "replaceState");
    const pushStateSpy = vi.spyOn(history, "pushState");

    setWindowScroll(0, 320);

    await utils.navigateTo("/next");

    const savedState = replaceStateSpy.mock.calls.at(-1)?.[0] as
      | Record<string, { window?: { scrollTop: number } }>
      | undefined;
    const pushedState = pushStateSpy.mock.calls.at(-1)?.[0] as
      | Record<string, unknown>
      | undefined;

    expect(savedState?.__ppScrollPositions?.window?.scrollTop).toBe(320);
    expect(pushedState?.__ppScrollPositions).toBeUndefined();
  });

  it("writes a redirect asked to replace over the entry it is on, with no scroll kept for it", async () => {
    const utils = prepareNavigationSpies("next");
    utils.navigationEnabled = true;
    const replaceStateSpy = vi.spyOn(history, "replaceState");
    const pushStateSpy = vi.spyOn(history, "pushState");
    const entries = history.length;

    setWindowScroll(0, 320);

    await utils.redirect("/next?tab=2#top", { replace: true });

    expect(pushStateSpy).not.toHaveBeenCalled();
    // One write, the entry's own: the page it replaces has no entry to keep a scroll in.
    expect(replaceStateSpy.mock.calls.map((call) => call[2])).toEqual(["/next?tab=2#top"]);
    expect((replaceStateSpy.mock.calls[0]![0] as Record<string, unknown>).__ppScrollPositions).toBeUndefined();
    expect([window.location.pathname, window.location.search, window.location.hash]).toEqual(["/next", "?tab=2", "#top"]);
    expect(history.length).toBe(entries);
    expect(utils.documentUrl).toBe("/next?tab=2");
    expect(scrollY).toBe(0);
  });

  it.each([undefined, {}, { replace: false }])("pushes an entry for a redirect given %j", async (options) => {
    const utils = prepareNavigationSpies("next");
    utils.navigationEnabled = true;
    const pushStateSpy = vi.spyOn(history, "pushState");

    await utils.redirect("/next", options);

    expect(pushStateSpy.mock.calls.map((call) => call[2])).toEqual(["/next"]);
  });

  it("follows a server redirect of a replacing navigation in the same entry", async () => {
    const utils = prepareNavigationSpies("next");
    utils.navigationEnabled = true;
    utils.fetchPageContent.mockResolvedValueOnce({ redirect: "/login?next=/next" });
    const pushStateSpy = vi.spyOn(history, "pushState");
    const entries = history.length;

    await utils.redirect("/next", { replace: true });

    expect(pushStateSpy).not.toHaveBeenCalled();
    expect([window.location.pathname + window.location.search, history.length]).toEqual(["/login?next=/next", entries]);
  });

  it.each([
    ["another origin", "https://elsewhere.example/page", true],
    ["an app that does not navigate in place", "/next", false],
  ])("leaves for %s in the entry's place when asked to replace", async (_name, url, enabled) => {
    const utils = prepareNavigationSpies("next");
    utils.navigationEnabled = enabled;

    await utils.redirect(url, { replace: true });
    expect(utils.leaveTo).toHaveBeenLastCalledWith(url, true);

    await utils.redirect(url);
    expect(utils.leaveTo).toHaveBeenLastCalledWith(url, false);
    expect(utils.fetchPageContent).not.toHaveBeenCalled();
  });

  it("loads a page under another root layout in the entry's place when asked to replace", async () => {
    const utils = prepareNavigationSpies("next");
    utils.navigationEnabled = true;
    utils.fetchPageContent.mockResolvedValue({ hardReload: "/other" });

    await utils.redirect("/other", { replace: true });
    expect(utils.leaveTo).toHaveBeenLastCalledWith("/other", true);

    await utils.redirect("/other");
    expect(utils.leaveTo).toHaveBeenLastCalledWith("/other", false);
  });

  it("restores saved scroll positions on popstate navigation", async () => {
    const utils = prepareNavigationSpies("current");
    const savedState = {
      __ppScrollPositions: {
        window: {
          scrollTop: 180,
          scrollLeft: 0,
        },
      },
    };

    history.replaceState(savedState, "", "/current");
    setWindowScroll(0, 0);

    await utils.handlePopState(new PopStateEvent("popstate", { state: savedState }));

    expect(window.location.pathname).toBe("/current");
    expect(scrollY).toBe(180);
  });

  it("does not refetch when Back returns to an entry of the same document", async () => {
    const utils = prepareNavigationSpies("current");
    utils.navigationEnabled = true;
    utils.documentUrl = "/current";
    const savedState = {
      __ppScrollPositions: { window: { scrollTop: 140, scrollLeft: 0 } },
    };

    // A page pushed an entry for its own UI, then the user pressed Back.
    history.replaceState(savedState, "", "/current");
    setWindowScroll(0, 0);
    document.body.innerHTML = '<main data-page="current">Still mounted</main>';

    await utils.handlePopState(new PopStateEvent("popstate", { state: savedState }));

    expect(utils.fetchPageContent).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("Still mounted");
    expect(scrollY).toBe(140);
  });

  it("refetches when Back returns to a different document", async () => {
    const utils = prepareNavigationSpies("previous");
    utils.navigationEnabled = true;
    utils.documentUrl = "/next";
    history.replaceState(null, "", "/previous");

    await utils.handlePopState(new PopStateEvent("popstate", { state: null }));

    expect(utils.fetchPageContent).toHaveBeenCalledWith("/previous", expect.any(AbortSignal));
    expect(utils.documentUrl).toBe("/previous");
  });

  it("records the document a navigation lands on", async () => {
    const utils = prepareNavigationSpies("next");

    await utils.navigateTo("/next?tab=2#top");

    expect(utils.documentUrl).toBe("/next?tab=2");
  });

  it.each([
    ['rel="external"', false],
    ['rel="noopener external"', false],
    ['target="_blank"', false],
    ['target="report"', false],
    ["download", false],
    ['target="_self"', true],
    ['rel="next"', true],
    ["", true],
  ])("leaves a link with %s to the browser, as HTML says (followed: %s)", (attributes, followed) => {
    const utils = PPUtilities.getInstance() as any;
    utils.navigationEnabled = true;
    const navigateSpy = vi.spyOn(utils, "navigateTo").mockResolvedValue(undefined);
    document.body.innerHTML = `<a id="go" href="/elsewhere" ${attributes}>Go</a>`;
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    // The handler runs as the click is dispatched; what it left to the
    // browser is read then, and the click cancelled after, since jsdom has
    // no other document to follow the link to.
    let taken: boolean | null = null;
    document.addEventListener(
      "click",
      (event) => {
        utils.handleLinkClick(event);
        taken = event.defaultPrevented;
        event.preventDefault();
      },
      { once: true },
    );
    document.getElementById("go")!.dispatchEvent(click);

    expect(navigateSpy).toHaveBeenCalledTimes(followed ? 1 : 0);
    expect(taken).toBe(followed);
  });

  it("follows a link written with pp-spa=\"false\" like any other", () => {
    const utils = PPUtilities.getInstance() as any;
    utils.navigationEnabled = true;
    const navigateSpy = vi.spyOn(utils, "navigateTo").mockResolvedValue(undefined);
    document.body.innerHTML = '<a id="go" href="/elsewhere" pp-spa="false">Go</a>';
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    document.addEventListener("click", (event) => utils.handleLinkClick(event), { once: true });
    document.getElementById("go")!.dispatchEvent(click);
    expect(navigateSpy).toHaveBeenCalledTimes(1);
    expect(click.defaultPrevented).toBe(true);
  });

  it("leaves a link alone when a handler already cancelled the click", () => {
    const utils = PPUtilities.getInstance() as any;
    utils.navigationEnabled = true;
    const navigateSpy = vi.spyOn(utils, "navigateTo").mockResolvedValue(undefined);
    document.body.innerHTML = '<a id="go" href="/elsewhere">Go</a>';
    const link = document.getElementById("go") as HTMLAnchorElement;
    link.addEventListener("click", (event) => event.preventDefault());
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    link.dispatchEvent(click);

    utils.handleLinkClick(click);

    expect(navigateSpy).not.toHaveBeenCalled();
  });

  it("lets the page's own head entries follow it, and keeps scripts and stylesheets", () => {
    document.head.innerHTML = `
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width">
      <meta name="description" content="Current">
      <link rel="canonical" href="/current">
      <link rel="stylesheet" href="/app.css">
      <script src="/app.js"></script>`;
    const viewport = document.head.querySelector('meta[name="viewport"]');
    const next = new DOMParser().parseFromString(
      `<!doctype html><html><head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width">
        <meta name="description" content="Next">
        <meta property="og:title" content="Next">
        <link rel="canonical" href="/next">
      </head><body></body></html>`,
      "text/html",
    );
    const utils = PPUtilities.getInstance() as any;

    utils.syncPageHead(next);

    const head = document.head;
    expect(head.querySelector('meta[name="description"]')!.getAttribute("content")).toBe("Next");
    expect(head.querySelector('meta[property="og:title"]')!.getAttribute("content")).toBe("Next");
    expect(head.querySelectorAll('link[rel="canonical"]')).toHaveLength(1);
    expect(head.querySelector('link[rel="canonical"]')!.getAttribute("href")).toBe("/next");
    expect(head.querySelector('meta[name="viewport"]')).toBe(viewport);
    expect(head.querySelectorAll("meta[charset]")).toHaveLength(1);
    expect(head.querySelector('link[rel="stylesheet"]')).not.toBeNull();
    expect(head.querySelector("script")).not.toBeNull();
    head.innerHTML = "";
  });

  const pageWithRoute = (route: string[]) =>
    `<!doctype html><html><head></head><body><script type="application/json" pp-app>${JSON.stringify({
      components: {},
      route: route.map((component) => ({ component })),
    })}</script></body></html>`;

  it.each([
    [["src/app/layout.html", "src/app/a/index.html"], ["src/app/layout.html", "src/app/b/index.html"], false],
    [["src/app/(shop)/layout.html", "src/app/a/index.html"], ["src/app/(blog)/layout.html", "src/app/b/index.html"], true],
    [["src/app/a/index.html"], ["src/app/layout.html", "src/app/b/index.html"], true],
  ])("loads the page in full when the route description names another root layout (%j → %j: %s)", async (before, after, full) => {
    const utils = PPUtilities.getInstance() as any;
    vi.spyOn(utils, "routeFiles").mockReturnValue(before);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(pageWithRoute(after), { headers: { "Content-Type": "text/html" } })),
    );

    const result = await utils.fetchPageContent("/next");

    if (full) expect(result).toEqual({ hardReload: "/next" });
    else expect(result).toBeInstanceOf(Document);
  });

  it("restores a pane by its id", () => {
    document.body.innerHTML = `<main><div id="content-pane" class="pane"></div></main>`;
    const utils = PPUtilities.getInstance() as any;
    const container = document.getElementById("content-pane") as HTMLElement;

    utils.handleScrollRestoration({ "content-pane": { scrollTop: 240, scrollLeft: 12 } }, "history");

    expect(container.scrollTop).toBe(240);
    expect(container.scrollLeft).toBe(12);
  });

  it("saves only panes it can find again, by their id", () => {
    document.body.innerHTML = `<div id="named"></div><div class="unnamed"></div>`;
    const named = document.getElementById("named") as HTMLElement;
    const unnamed = document.querySelector(".unnamed") as HTMLElement;
    named.scrollTop = 30;
    unnamed.scrollTop = 40;
    const utils = PPUtilities.getInstance() as any;

    const saved = utils.saveScrollPositions();

    expect(Object.keys(saved).sort()).toEqual(["named", "window"]);
  });

  it("applies a cross-page hash after the final push scroll reset", async () => {
    const frameQueue: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frameQueue.push(callback);
      return frameQueue.length;
    });

    const utils = prepareNavigationSpies("next", false);
    vi.spyOn(utils, "fetchPageContent").mockResolvedValue(
      createPageDocument(
        "next",
        '<main><section id="contact">Contact</section></main>',
      ) as any,
    );
    vi.spyOn(utils, "scrollElementIntoView").mockImplementation(() => {
      setWindowScroll(0, 640);
    });

    setWindowScroll(0, 280);
    const navigation = utils.navigateTo("/next#contact");

    for (let frame = 0; frame < 6; frame += 1) {
      await Promise.resolve();
      const callbacks = frameQueue.splice(0);
      callbacks.forEach((callback) => callback(frame));
    }

    await navigation;

    expect(window.location.pathname).toBe("/next");
    expect(window.location.hash).toBe("#contact");
    expect(scrollY).toBe(640);
  });

  // The description the server sends, as the runtime installs it.
  const installLoading = (loading: Array<{ path: string; markup: string }>) => {
    const holder = document.createElement("div");
    holder.innerHTML = `<script type="application/json" pp-app>${JSON.stringify({
      components: {},
      route: [{ component: "src/app/layout.html" }, { component: "src/app/index.html" }],
      loading,
    })}</script>`;
    instantiateApps(holder, () => document.createElement("div"));
  };
  const routeBody = `<pulse-route-0><nav id="nav">Nav</nav><pulse-route-1><main>Page</main></pulse-route-1></pulse-route-0>`;

  it("finds the loading file of the deepest folder that covers a path", () => {
    installLoading([
      { path: "/", markup: "root" },
      { path: "/users", markup: "users" },
      { path: "/users/[id]", markup: "user" },
      { path: "/users/new", markup: "new user" },
      { path: "/docs/[...slug]", markup: "doc" },
      { path: "/shop/[[...all]]", markup: "shop" },
    ]);

    expect(loadingFor("/")).toBe("root");
    expect(loadingFor("/about")).toBe("root");
    expect(loadingFor("/users")).toBe("users");
    expect(loadingFor("/users/42")).toBe("user");
    expect(loadingFor("/users/42/posts")).toBe("user");
    expect(loadingFor("/users/new")).toBe("new user");
    expect(loadingFor("/docs")).toBe("root");
    expect(loadingFor("/docs/a/b")).toBe("doc");
    expect(loadingFor("/shop")).toBe("shop");
    installLoading([{ path: "/users", markup: "users" }]);
    expect(loadingFor("/about")).toBeNull();
  });

  it("leaves the page alone when no loading file covers the path", () => {
    installLoading([{ path: "/users", markup: "<p>Loading users</p>" }]);
    document.body.innerHTML = routeBody;
    const utils = PPUtilities.getInstance() as any;

    expect(utils.beginLoadingTransition("/about")).toBeNull();
    expect(document.querySelector("main")!.textContent).toBe("Page");
  });

  it("shows the loading file where the page is, the layout staying", () => {
    installLoading([{ path: "/", markup: `<p class="loading">Loading…</p>` }]);
    document.body.innerHTML = routeBody;
    const nav = document.getElementById("nav");
    const utils = PPUtilities.getInstance() as any;

    // No view transitions here: the swap is plain and at once.
    const loading = utils.beginLoadingTransition("/next");

    expect(loading).not.toBeNull();
    expect(document.querySelector("pulse-route-1")!.innerHTML).toBe(`<p class="loading">Loading…</p>`);
    expect(document.getElementById("nav")).toBe(nav);
  });

  it("shows the loading file in a view transition, and drops it for a response that comes first", () => {
    installLoading([{ path: "/", markup: `<p class="loading">Loading…</p>` }]);
    document.body.innerHTML = routeBody;
    let update: (() => void) | null = null;
    const skipTransition = vi.fn();
    (document as any).startViewTransition = (callback: () => void) => {
      update = callback;
      // Skipped, a transition rejects what it had promised.
      const skipped = () => Promise.reject(new DOMException("Transition was skipped", "AbortError"));
      return { ready: skipped(), finished: skipped(), updateCallbackDone: skipped(), skipTransition };
    };
    try {
      const utils = PPUtilities.getInstance() as any;
      const shown = utils.beginLoadingTransition("/next");
      update!();
      expect(document.querySelector("pulse-route-1")!.textContent).toBe("Loading…");

      document.body.innerHTML = routeBody;
      const overtaken = utils.beginLoadingTransition("/next");
      overtaken.settle();
      // Skipped, the transition still runs its update: it shows nothing now.
      update!();
      expect(skipTransition).toHaveBeenCalledTimes(1);
      expect(document.querySelector("main")!.textContent).toBe("Page");
      shown.settle();
    } finally {
      delete (document as any).startViewTransition;
    }
  });

  it("starts the request at once, beside the loading file", async () => {
    installLoading([{ path: "/", markup: `<p class="loading">Loading…</p>` }]);
    document.body.innerHTML = routeBody;
    const utils = PPUtilities.getInstance() as any;
    vi.spyOn(utils, "dispatchNavigationEvent").mockImplementation(() => {});
    vi.spyOn(utils, "resetGlobalCaches").mockImplementation(() => {});
    let shownWhenFetched = "";
    const fetched = vi.spyOn(utils, "fetchPageContent").mockImplementation(async () => {
      shownWhenFetched = document.querySelector("pulse-route-1")?.textContent ?? "";
      return createPageDocument("next");
    });

    await utils.navigateTo("/next");

    expect(fetched).toHaveBeenCalledTimes(1);
    expect(shownWhenFetched).toBe("Loading…");
    expect(document.querySelector("[data-page='next']")).not.toBeNull();
  });

  it("never cloaks the body across a navigation swap", async () => {
    // The swap and bootstrap run in one task, so the browser cannot paint an
    // uncompiled intermediate state. Cloaking only guaranteed that the first
    // paint after the swap landed at `opacity: 0`, which is the blank flash
    // users saw between two routes.
    const utils = PPUtilities.getInstance() as any;

    vi.spyOn(utils, "dispatchNavigationEvent").mockImplementation(() => {});
    vi.spyOn(utils, "beginLoadingTransition").mockReturnValue(null);
    vi.spyOn(utils, "resetGlobalCaches").mockImplementation(() => {});
    vi.spyOn(utils, "fetchPageContent").mockResolvedValue(createPageDocument("next") as any);

    const hideSpy = vi.spyOn(utils, "hideBodyForHydration");
    const disableSpy = vi.spyOn(utils, "disableTransitions");

    const opacitySamples: string[] = [];
    const observer = new MutationObserver(() => {
      opacitySamples.push(document.body.style.opacity);
    });
    observer.observe(document.body, { attributes: true, attributeFilter: ["style"] });

    await utils.navigateTo("/next");
    observer.disconnect();

    expect(hideSpy).not.toHaveBeenCalled();
    expect(disableSpy).not.toHaveBeenCalled();
    expect(opacitySamples).not.toContain("0");
    expect(document.body.hasAttribute("inert")).toBe(false);
    expect(document.body.getAttribute("aria-busy")).toBeNull();
  });

  it("corrects scroll synchronously, before the first paint of the swapped DOM", () => {
    // Without the cloak, a frame that renders the new page at the outgoing
    // scroll offset would be visible, so the first pass may not wait for rAF.
    document.body.innerHTML = `<aside id="kept"></aside>`;
    const kept = document.getElementById("kept") as HTMLElement;
    setWindowScroll(0, 480);

    const frameQueue: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frameQueue.push(callback);
      return frameQueue.length;
    });

    const utils = PPUtilities.getInstance() as any;
    utils.handleScrollRestoration({ kept: { scrollTop: 90, scrollLeft: 0 } }, "push");

    // No frame has run yet -- both are already where they belong.
    expect(frameQueue.length).toBeGreaterThan(0);
    expect(scrollY).toBe(0);
    expect(kept.scrollTop).toBe(90);
  });

  const navigateBetween = async (before: string[], after: string[]) => {
    document.body.innerHTML = createDashboardBody("current");
    (document.getElementById("shell-scroll") as HTMLElement).scrollTop = 40;
    (document.getElementById("sidebar-scroll") as HTMLElement).scrollTop = 160;
    (document.getElementById("page-scroll") as HTMLElement).scrollTop = 320;
    setWindowScroll(0, 200);
    const utils = prepareNavigationSpies("next");
    utils.trackedScrollElements = new Set(
      ["shell-scroll", "sidebar-scroll", "page-scroll"].map((id) => document.getElementById(id)),
    );
    vi.spyOn(utils, "fetchPageContent").mockResolvedValue(
      createPageDocument("next", createDashboardBody("next")) as any,
    );
    vi.spyOn(utils, "routeFiles").mockReturnValueOnce(before).mockReturnValueOnce(after);
    await utils.navigateTo("/next");
    const top = (id: string) => (document.getElementById(id) as HTMLElement).scrollTop;
    return { shell: top("shell-scroll"), sidebar: top("sidebar-scroll"), page: top("page-scroll") };
  };

  it("keeps a pane of a layout the next route shares, and starts the page at the top", async () => {
    const at = await navigateBetween(
      ["src/app/layout.html", "src/app/a/index.html"],
      ["src/app/layout.html", "src/app/b/index.html"],
    );

    expect(window.location.pathname).toBe("/next");
    expect(at).toEqual({ shell: 40, sidebar: 160, page: 0 });
    expect(scrollY).toBe(0);
  });

  it("starts a pane at the top when the next route has another layout", async () => {
    const at = await navigateBetween(
      ["src/app/(shop)/layout.html", "src/app/a/index.html"],
      ["src/app/(blog)/layout.html", "src/app/b/index.html"],
    );

    expect(at).toEqual({ shell: 40, sidebar: 0, page: 0 });
  });

  it("starts the page at the top when the same page file shows other params", async () => {
    const at = await navigateBetween(
      ["src/app/layout.html", "src/app/users/[id]/index.html"],
      ["src/app/layout.html", "src/app/users/[id]/index.html"],
    );

    expect(at).toEqual({ shell: 40, sidebar: 160, page: 0 });
  });

  // A fragment names an id, and is no CSS selector: read as one, `#2024`
  // throws and `#a.b` asks for an id `a` with a class.
  it.each([
    ["an id that starts with a digit", "2024", "2024"],
    ["an id with a dot and a colon", "v1.2:notes", "v1.2:notes"],
    ["an id written percent-encoded", "caf%C3%A9", "café"],
    ["an id that holds a percent sign", "100%", "100%"],
  ])("scrolls a same-page link to %s", (_case, fragment, id) => {
    document.body.innerHTML = `
      <main>
        <a id="jump" href="/current#${fragment}">Jump</a>
        <section id="${id}">Section</section>
      </main>
    `;

    const utils = PPUtilities.getInstance() as any;
    const scrolled = vi.spyOn(utils, "scrollElementIntoView").mockImplementation(() => {});
    const failed = vi.spyOn(console, "error").mockImplementation(() => {});
    utils.enableSPANavigation();

    (document.getElementById("jump") as HTMLAnchorElement).dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true }),
    );

    expect(failed).not.toHaveBeenCalled();
    expect(scrolled).toHaveBeenCalledWith(document.getElementById(id));
  });

  it("scrolls to an anchor's name when no element has the id", () => {
    document.body.innerHTML = `
      <main>
        <input name="notes" />
        <a name="notes">Notes</a>
      </main>
    `;

    const utils = PPUtilities.getInstance() as any;

    expect(utils.findHashTarget("#notes")).toBe(document.querySelector("a[name]"));
    expect(utils.findHashTarget("#missing")).toBeNull();
    expect(utils.findHashTarget("#")).toBeNull();
    expect(utils.findHashTarget("")).toBeNull();
  });

  it("defers scroll-state writes while a same-page hash scroll is animating", () => {
    vi.useFakeTimers();

    try {
      document.body.innerHTML = `
        <main>
          <a id="features-link" href="/current#features">Features</a>
          <section id="features">Features section</section>
        </main>
      `;

      const utils = PPUtilities.getInstance() as any;
      const target = document.getElementById("features") as HTMLElement;
      const replaceStateSpy = vi.spyOn(history, "replaceState");
      const pushStateSpy = vi.spyOn(history, "pushState");
      const scrollIntoViewSpy = vi.fn();

      Object.defineProperty(target, "scrollIntoView", {
        configurable: true,
        value: scrollIntoViewSpy,
      });

      utils.enableSPANavigation();
      replaceStateSpy.mockClear();
      pushStateSpy.mockClear();

      (document.getElementById("features-link") as HTMLAnchorElement).dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true }),
      );

      expect(pushStateSpy).toHaveBeenCalledTimes(1);
      expect(replaceStateSpy).toHaveBeenCalledTimes(1);
      expect(scrollIntoViewSpy).toHaveBeenCalledWith({ behavior: "smooth" });

      window.dispatchEvent(new Event("scroll"));
      document.dispatchEvent(new Event("scroll"));
      vi.advanceTimersByTime(100);

      expect(replaceStateSpy).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(20);

      expect(replaceStateSpy).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("caps continuous tracked scroll writes to one save per interval", () => {
    vi.useFakeTimers();

    try {
      const utils = PPUtilities.getInstance() as any;
      const replaceStateSpy = vi.spyOn(history, "replaceState");

      utils.enableSPANavigation();
      replaceStateSpy.mockClear();

      vi.advanceTimersByTime(200);

      for (let index = 0; index < 6; index += 1) {
        setWindowScroll(0, 100 + index * 20);
        window.dispatchEvent(new Event("scroll"));
      }

      expect(replaceStateSpy).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(149);
      expect(replaceStateSpy).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(1);
      expect(replaceStateSpy).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("normalizes same-origin redirect headers to app-relative paths", () => {
    const response = new Response(null, {
      status: 302,
      headers: {
        "X-PP-Redirect": "http://localhost:3000/dashboard?tab=security#oauth",
      },
    });

    expect(getRedirectUrlFromResponse(response)).toBe(
      "/dashboard?tab=security#oauth",
    );
  });

  it("ignores cross-origin redirect headers from server responses", () => {
    const response = new Response(null, {
      status: 302,
      headers: {
        "X-PP-Redirect": "https://evil.example/phish",
      },
    });

    expect(getRedirectUrlFromResponse(response)).toBeNull();
  });
});
