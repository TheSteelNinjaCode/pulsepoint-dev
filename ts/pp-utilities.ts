import { publishRoute } from "./RouteHooks.js";
import { setTrustedAttribute } from "./TrustedTypes.js";
import { trustedHTML } from "./TrustedTypes.js";
import { buildTree } from "./MarkupTree.js";
import { Component } from "./Component.js";
import { activeRouteFiles, continueApp, describeApp, hasSsrMarkup, instantiateApps, loadingFor, type AppDescription } from "./ComponentTemplates.js";
import { awaitPage, continueRoute, pageElement, registerNativeComponents, routeIndexOf, sharedRouteEntries } from "./NativeComponents.js";
import {
  createContext as createRuntimeContext,
  type ComponentHooksAPI,
  type ComponentRuntime,
  type PPContext,
  type RedirectOptions,
} from "./ComponentRuntime.js";
import { destroyMounted, forgetNames } from "./ComponentTree.js";
import { createGlobalSingleton } from "./global-functions.js";
import { planHeaders, registerClient, resolveRegistry, type ClientRegistry } from "./ClientCode.js";
import { AstParser } from "./AstParser.js";
import { TemplateCompiler } from "./TemplateCompiler.js";
import { RpcClient, type RpcOptions, type RpcScope } from "./RpcClient.js";
import {
  SocketClient,
  type SocketHandle,
  type SocketOptions,
} from "./SocketClient.js";
import {
  getRedirectUrlFromResponse as getServerRedirectUrl,
  normalizeServerRedirectTarget as normalizeServerRedirect,
} from "./ServerRedirectPolicy.js";

type HydrationBodySnapshot = {
  style: string | null;
  hadAriaBusy: boolean;
  ariaBusy: string | null;
  hadInert: boolean;
  inert: string | null;
};

type ScrollPosition = {
  scrollTop: number;
  scrollLeft: number;
};

type ScrollPositions = Record<string, ScrollPosition>;

/** What a navigation does to the history: see `navigateTo`. */
type HistoryWrite = "push" | "replace" | "none";

type PPHistoryState = Record<string, unknown> & {
  __ppScrollPositions?: ScrollPositions;
};

/** The head entries a page owns: see `syncPageHead`. */
const PAGE_HEAD =
  'meta:not([charset]), link:not([rel~="stylesheet"]):not([rel~="preload"]):not([rel~="modulepreload"])';

/** A route's outermost layout, or `null` for a page with none. */
function rootLayoutOf(route: readonly string[]): string | null {
  return route.length > 1 ? route[0] : null;
}

const HYDRATION_CLOAK_TRANSITION = "opacity 0.18s ease-out";
const NAVIGATION_REQUEST_TIMEOUT_MS = 15000;

export const ComponentInit = {
  bootstrap: () => {
    instantiateApps(document.body, registerNativeComponents);
  },
};

export class PPUtilities {
  protected static instance: PPUtilities | null = null;

  private readonly rpcClient = new RpcClient((url) => this.redirect(url));
  private readonly socketClient = new SocketClient();
  private navigationEnabled = false;
  private boundHandleLinkClick: ((event: MouseEvent) => void) | null = null;
  private boundHandlePopState: ((event: PopStateEvent) => Promise<void>) | null =
    null;
  private boundHandleTrackedScroll: ((event: Event) => void) | null = null;
  private isNavigating = false;
  /**
   * The navigation on its way. One that starts meanwhile takes its place:
   * the request of the one before is aborted and its answer, should it still
   * come, changes nothing, as a browser drops the page it was loading when
   * another link is followed.
   */
  private navigation: AbortController | null = null;
  /**
   * Path and query of the document on screen. A history entry with the same
   * path and query is that document: a hash, or an entry a page pushed for its
   * own UI (an open sheet, a selected tab). Returning to one restores scroll
   * and leaves the page to its own `popstate` listener instead of fetching it
   * again.
   */
  private documentUrl: string | null = null;
  private pendingHistoryStateSaveTimer: number | null = null;
  private lastHistoryStateSaveAt = 0;
  private pendingProgrammaticScrollPersistenceTimer: number | null = null;
  private readonly HISTORY_SCROLL_STATE_KEY = "__ppScrollPositions";
  private readonly TRACKED_SCROLL_PERSISTENCE_INTERVAL_MS = 150;
  private readonly PROGRAMMATIC_SCROLL_SETTLE_MS = 120;
  private mounted = false;
  private suppressTrackedScrollPersistence = false;
  private pendingRevealFrame: number | null = null;
  private pendingTransitionUnlockFrame: number | null = null;
  private hydrationBodySnapshot: HydrationBodySnapshot | null = null;
  // Written when SPA navigation takes over scroll restoration; read (and
  // restored) only by the test-only reset in test-reset.ts, which is not
  // part of the shipped bundle.
  previousHistoryScrollRestoration: History["scrollRestoration"] | null =
    null;
  private trackedScrollElements = new Set<HTMLElement>();
  private didInitialScrollDiscovery = false;
  static readonly PUBLIC_METHODS = [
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
  ] as const;

  private constructor() {}

  /**
   * Installs the page's ahead-of-time compiled client code: the module a
   * server generates for its component scripts, bindings and handlers. The
   * runtime runs only registered code, so call this before `mount()`.
   */
  registerClient(registry: ClientRegistry): void {
    registerClient(registry);
  }

  mount() {
    if (this.mounted) return;
    this.mounted = true;

    this.disableTransitions();
    if (!hasSsrMarkup(document.body)) {
      this.hideBodyForHydration(true);
    }
    ComponentInit.bootstrap();
    this.scheduleHydrationReveal();
    this.enableSPANavigation();
  }

  /** Bound public methods, built once and copied into each component runtime. */
  private boundPublicApi: Record<string, any> | null = null;

  createComponentRuntime<Props extends Record<string, any> = Record<string, any>>(
    hooks: ComponentHooksAPI<Props>,
    rpcScope?: RpcScope,
  ): ComponentRuntime<Props> {
    if (this.boundPublicApi === null) {
      const api: Record<string, any> = {};

      for (const key of PPUtilities.PUBLIC_METHODS) {
        const val = (this as any)[key];

        if (typeof val === "function") api[key] = val.bind(this);
        else if (val !== undefined) api[key] = val;
      }

      this.boundPublicApi = api;
    }

    // The public methods are one object every component's `pp` stands on;
    // only its hooks are its own.
    const runtime = Object.assign(Object.create(this.boundPublicApi), hooks);
    if (rpcScope) {
      // The component's calls run in its own scope: `abortPrevious` replaces
      // only its own previous call, and destroying it aborts what it has in
      // flight.
      runtime.rpc = (
        functionName: string,
        data: Record<string, any> | FormData = {},
        options: RpcOptions = {},
      ) => this.rpcClient.call(functionName, data, options, rpcScope);
    }
    return runtime as ComponentRuntime<Props>;
  }

  createContext<T>(defaultValue: T): PPContext<T> {
    return createRuntimeContext(defaultValue);
  }

  enablePerf() {
    Component.setPerfEnabled(true);
  }

  disablePerf() {
    Component.setPerfEnabled(false);
  }

  getPerfStats() {
    return Component.getPerfStats();
  }

  resetPerfStats() {
    Component.resetPerfStats();
  }

  /**
   * Leaves this document for `url`: the one place the runtime asks the browser
   * for a full page load. `replace`: in the place of the entry it is on.
   */
  private leaveTo(url: string, replace = false): void {
    if (replace) window.location.replace(url);
    else window.location.href = url;
  }

  /** The sheet that holds transitions still while a page is put in; adopted, so no element is written for it. */
  private transitionsOff: CSSStyleSheet | null = null;

  private disableTransitions(): void {
    if (this.transitionsOff !== null) return;
    try {
      const sheet = new CSSStyleSheet();
      sheet.insertRule("*, *::before, *::after { transition: none !important; animation: none !important; }");
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
      this.transitionsOff = sheet;
    } catch {
      // No constructable sheets: the page is shown with its transitions running.
    }
  }

  private enableTransitions(): void {
    const sheet = this.transitionsOff;
    if (sheet === null) return;
    this.transitionsOff = null;
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter((adopted) => adopted !== sheet);
  }

  private requestFrame(callback: FrameRequestCallback): number {
    if (typeof requestAnimationFrame === "function") {
      return requestAnimationFrame(callback);
    }

    return window.setTimeout(() => callback(performance.now()), 16);
  }

  private cancelFrame(frameId: number): void {
    if (typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(frameId);
      return;
    }

    window.clearTimeout(frameId);
  }

  private cancelScheduledHydrationReveal(): void {
    if (this.pendingRevealFrame !== null) {
      this.cancelFrame(this.pendingRevealFrame);
      this.pendingRevealFrame = null;
    }

    if (this.pendingTransitionUnlockFrame !== null) {
      this.cancelFrame(this.pendingTransitionUnlockFrame);
      this.pendingTransitionUnlockFrame = null;
    }
  }

  private cancelPendingProgrammaticScrollPersistence(): void {
    if (this.pendingProgrammaticScrollPersistenceTimer !== null) {
      window.clearTimeout(this.pendingProgrammaticScrollPersistenceTimer);
      this.pendingProgrammaticScrollPersistenceTimer = null;
    }
  }

  private beginProgrammaticScrollPersistencePause(): void {
    this.suppressTrackedScrollPersistence = true;
    this.cancelPendingHistoryStateSave();
    this.cancelPendingProgrammaticScrollPersistence();
  }

  private scheduleProgrammaticScrollPersistence(): void {
    if (!this.suppressTrackedScrollPersistence) {
      return;
    }

    this.cancelPendingProgrammaticScrollPersistence();
    this.pendingProgrammaticScrollPersistenceTimer = window.setTimeout(() => {
      this.pendingProgrammaticScrollPersistenceTimer = null;
      this.suppressTrackedScrollPersistence = false;
      this.persistCurrentHistoryScrollState();
    }, this.PROGRAMMATIC_SCROLL_SETTLE_MS);
  }

  /**
   * The element a URL's fragment names, found as the browser finds it: by
   * `id`, then by an anchor's `name`, the fragment as written and then
   * decoded. A fragment is not a selector, so `#2024`, `#a.b` and
   * `#caf%C3%A9` name the ids `2024`, `a.b` and `café`.
   */
  private findHashTarget(hash: string): Element | null {
    const fragment = hash.startsWith("#") ? hash.slice(1) : hash;
    if (!fragment) return null;

    const names = [fragment];
    try {
      const decoded = decodeURIComponent(fragment);
      if (decoded !== fragment) names.push(decoded);
    } catch {
      // A malformed escape names only itself.
    }

    for (const name of names) {
      const element =
        document.getElementById(name) ??
        Array.from(document.getElementsByName(name)).find((named) => named.tagName === "A");
      if (element) return element;
    }
    return null;
  }

  private scrollElementIntoView(element: Element): void {
    this.beginProgrammaticScrollPersistencePause();
    element.scrollIntoView({ behavior: "smooth" });
    this.scheduleProgrammaticScrollPersistence();
  }

  private normalizeHydrationBodySnapshotStyle(style: string | null): string | null {
    if (style === null) {
      return null;
    }

    const probe = document.createElement("div");
    probe.setAttribute("style", style);

    if (probe.style.opacity === "0") {
      probe.style.removeProperty("opacity");
    }

    if (probe.style.pointerEvents === "none") {
      probe.style.removeProperty("pointer-events");
    }

    if (probe.style.userSelect === "none") {
      probe.style.removeProperty("user-select");
    }

    if (
      probe.style.transition.replace(/\s+/g, " ").trim().toLowerCase() ===
      HYDRATION_CLOAK_TRANSITION
    ) {
      probe.style.removeProperty("transition");
    }

    const normalizedStyle = probe.getAttribute("style")?.trim() ?? "";

    return normalizedStyle === "" ? null : normalizedStyle;
  }

  private hideBodyForHydration(stripExistingCloak = false): void {
    if (!this.hydrationBodySnapshot) {
      const existingStyle = document.body.getAttribute("style");

      this.hydrationBodySnapshot = {
        style: stripExistingCloak
          ? this.normalizeHydrationBodySnapshotStyle(existingStyle)
          : existingStyle,
        hadAriaBusy: document.body.hasAttribute("aria-busy"),
        ariaBusy: document.body.getAttribute("aria-busy"),
        hadInert: document.body.hasAttribute("inert"),
        inert: document.body.getAttribute("inert"),
      };
    }

    document.body.style.opacity = "0";
    document.body.style.pointerEvents = "none";
    document.body.style.userSelect = "none";
    document.body.setAttribute("aria-busy", "true");
    document.body.setAttribute("inert", "");
  }

  private scheduleHydrationReveal(afterReveal?: () => void): void {
    this.cancelScheduledHydrationReveal();

    this.pendingRevealFrame = this.requestFrame(() => {
      this.pendingRevealFrame = null;
      this.restoreBodyAccessibility();
      afterReveal?.();

      this.pendingTransitionUnlockFrame = this.requestFrame(() => {
        this.pendingTransitionUnlockFrame = null;
        this.enableTransitions();
      });
    });
  }

  private restoreBodyAccessibility(): void {
    const snapshot = this.hydrationBodySnapshot;

    if (!snapshot) {
      document.body.style.removeProperty("transition");
      document.body.style.removeProperty("opacity");
      document.body.style.removeProperty("pointer-events");
      document.body.style.removeProperty("user-select");
      document.body.removeAttribute("inert");
      document.body.removeAttribute("aria-busy");
      return;
    }

    if (snapshot.style === null) {
      document.body.removeAttribute("style");
    } else {
      document.body.setAttribute("style", snapshot.style);
    }

    if (snapshot.hadInert) {
      document.body.setAttribute("inert", snapshot.inert ?? "");
    } else {
      document.body.removeAttribute("inert");
    }

    if (snapshot.hadAriaBusy) {
      document.body.setAttribute("aria-busy", snapshot.ariaBusy ?? "");
    } else {
      document.body.removeAttribute("aria-busy");
    }

    this.hydrationBodySnapshot = null;
  }

  static getInstance(): PPUtilities {
    if (!this.instance) {
      this.instance = new PPUtilities();

      // Mount happens before any console interaction can call
      // `pp.enablePerf()`, so mount-phase profiling in a real browser needs a
      // flag that survives the reload. Set `localStorage["pp-perf"] = "1"`,
      // reload, and read `pp.getPerfStats()` after mount.
      try {
        if (localStorage.getItem("pp-perf") === "1") {
          Component.setPerfEnabled(true);
        }
      } catch {
        // Storage access can throw (sandboxed iframe, privacy mode); perf
        // profiling is opt-in tooling, never worth failing startup over.
      }
    }
    return this.instance;
  }

  private enableSPANavigation(): void {
    if (this.navigationEnabled) return;

    this.navigationEnabled = true;

    this.boundHandleLinkClick = this.handleLinkClick.bind(this);
    this.boundHandlePopState = this.handlePopState.bind(this);
    this.boundHandleTrackedScroll = this.handleTrackedScroll.bind(this);

    if ("scrollRestoration" in history) {
      this.previousHistoryScrollRestoration = history.scrollRestoration;
      history.scrollRestoration = "manual";
    }

    document.addEventListener("click", this.boundHandleLinkClick);
    window.addEventListener("popstate", this.boundHandlePopState);
    document.addEventListener("scroll", this.boundHandleTrackedScroll, true);
    window.addEventListener("scroll", this.boundHandleTrackedScroll, {
      passive: true,
    });

    this.registerInitiallyScrolledElements();
    this.persistCurrentHistoryScrollState();
    this.documentUrl = this.getDocumentUrl();
  }

  private handleLinkClick(event: MouseEvent): void {
    if (!this.navigationEnabled) return;
    // A handler that cancelled the click owns it: it may close a panel first,
    // or navigate on its own terms. Following the link anyway would add a
    // history entry the page did not ask for.
    if (event.defaultPrevented) return;

    const target = this.getNavigationTarget(event.target);
    if (!target) return;

    const link = target.closest("a");

    if (!link || !link.href) return;

    try {
      const url = new URL(link.href);
      const isExternal = url.origin !== window.location.origin;
      const isSamePage =
        url.pathname === window.location.pathname &&
        url.search === window.location.search;

      // What HTML already says is the browser's: a link to elsewhere
      // (`rel="external"`), one for another browsing context (`target`), or
      // one that downloads.
      const browsersOwn =
        link.relList.contains("external") ||
        (link.target !== "" && link.target !== "_self") ||
        link.hasAttribute("download");

      if (
        isExternal ||
        browsersOwn ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return;
      }

      event.preventDefault();

      if (isSamePage) {
        const hash = url.hash;
        if (hash) {
          event.preventDefault();
          this.persistCurrentHistoryScrollState();
          history.pushState(
            this.buildHistoryState(),
            "",
            url.pathname + url.search + hash,
          );
          const element = this.findHashTarget(hash);
          if (element) {
            this.scrollElementIntoView(element);
          }
          return;
        }
      }

      this.navigateTo(url.pathname + url.search + url.hash);
    } catch (error) {
      console.error("Link click navigation error:", error);
    }
  }

  private getNavigationTarget(target: EventTarget | null): Element | null {
    if (target instanceof Element) {
      return target;
    }

    if (target instanceof Node) {
      return target.parentElement;
    }

    return null;
  }

  private handleTrackedScroll(event: Event): void {
    if (!this.navigationEnabled || this.isNavigating) {
      return;
    }

    if (event.target instanceof HTMLElement) {
      this.trackedScrollElements.add(event.target);
    }

    if (this.suppressTrackedScrollPersistence) {
      this.scheduleProgrammaticScrollPersistence();
      return;
    }

    const now = Date.now();
    const elapsed = now - this.lastHistoryStateSaveAt;

    if (elapsed >= this.TRACKED_SCROLL_PERSISTENCE_INTERVAL_MS) {
      this.cancelPendingHistoryStateSave();
      this.persistCurrentHistoryScrollState();
      return;
    }

    if (this.pendingHistoryStateSaveTimer !== null) {
      return;
    }

    this.pendingHistoryStateSaveTimer = window.setTimeout(() => {
      this.pendingHistoryStateSaveTimer = null;
      this.persistCurrentHistoryScrollState();
    }, this.TRACKED_SCROLL_PERSISTENCE_INTERVAL_MS - elapsed);
  }

  private async handlePopState(event: PopStateEvent): Promise<void> {
    const url = this.getCurrentUrl();
    const scrollPositions = this.getScrollPositionsFromHistoryState(event.state);

    if (!this.isNavigating && this.getDocumentUrl() === this.documentUrl) {
      this.restoreSameDocumentEntry(scrollPositions);
      return;
    }

    await this.navigateTo(url, "none", scrollPositions);
  }

  /**
   * Back or Forward to an entry of the document already on screen. Nothing is
   * fetched and no component remounts; the page's own `popstate` listeners see
   * the entry, and only scroll is restored here.
   */
  private restoreSameDocumentEntry(scrollPositions: ScrollPositions | null): void {
    if (scrollPositions) {
      void this.handleScrollRestoration(scrollPositions, "history");
      return;
    }

    const element = this.findHashTarget(window.location.hash);
    if (element) this.scrollElementIntoView(element);
  }

  private getDocumentUrl(): string {
    return window.location.pathname + window.location.search;
  }

  private captureOutgoing() {
    // A click can beat the first scroll event. Check explicit panes only
    // on navigation, never on the ordinary scroll event path.
    document.querySelectorAll<HTMLElement>('[id][data-preserve-scroll="true"]').forEach((pane) => {
      this.trackedScrollElements.add(pane);
    });
    const positions = this.saveScrollPositions();
    const route = this.routeFiles();
    return { positions, route, writers: this.paneWriters(positions, route.length) };
  }

  /**
   * `write`: what the navigation does to the history. A link and a redirect
   * push an entry; a redirect asked to `replace` puts the page in the place of
   * the entry it is on, so Back passes it by; Back and Forward write nothing,
   * the entry being the browser's already.
   */
  private async navigateTo(
    url: string,
    write: HistoryWrite = "push",
    historyScrollPositions: ScrollPositions | null = null,
    previous?: ReturnType<PPUtilities["captureOutgoing"]> | null,
  ): Promise<void> {
    const moved = write === "none";
    this.cancelPendingHistoryStateSave();
    this.cancelPendingProgrammaticScrollPersistence();
    this.suppressTrackedScrollPersistence = false;
    this.isNavigating = true;
    this.navigation?.abort();
    const current = new AbortController();
    this.navigation = current;
    const replaced = () => current.signal.aborted;

    try {
      this.dispatchNavigationEvent("start", url);

      // Loading can detach the page before the response arrives. Redirects
      // continue the same navigation and must reuse its original snapshot.
      const outgoing = moved ? null : previous ?? this.captureOutgoing();

      // The request starts at once; the loading region fades in beside it
      // and is dropped the moment the response is here.
      const loading = this.beginLoadingTransition(url);
      let result: Awaited<ReturnType<PPUtilities["fetchPageContent"]>>;
      try {
        result = await this.fetchPageContent(url, current.signal);
      } finally {
        loading?.settle();
      }
      if (replaced()) return;

      if ("hardReload" in result) {
        this.leaveTo(result.hardReload, write === "replace");
        return;
      }

      if ("redirect" in result) {
        await this.navigateTo(result.redirect, write, historyScrollPositions, outgoing);
        return;
      }

      const newDoc = result as Document;
      this.updateBrowserHistory(url, write, outgoing?.positions ?? null);
      this.documentUrl = this.getDocumentUrl();

      // The body is deliberately NOT cloaked here. The swap and the bootstrap
      // below run in one uninterrupted task, so the browser cannot paint
      // between them: it keeps the previous page on screen and paints once,
      // with the new page already hydrated. Cloaking therefore hid nothing --
      // its only effect was that this first paint landed at `opacity: 0`,
      // adding a blank flash that lasted until the reveal frame. Initial mount
      // still cloaks, where the server ships the cloak inline and pre-hydration
      // markup really is on screen.
      //
      // This depends on the sequence staying synchronous. Anything that yields
      // between `updatePageContent` and `ComponentInit.bootstrap()` lets a
      // paint through and needs the cloak back around exactly that gap.

      // View transitions were never reachable here: `isNavigating` is set for
      // the whole navigation, and the transition helper's own reentrancy
      // guard read it and always fell back to the plain body swap.
      //
      // The layouts the next route shares with this one stay mounted, and
      // the rest of it mounts where the deepest of them places its page.
      // With none shared, the body is the next page's.
      const next = describeApp(newDoc.body);
      const keys = new Set<string>();
      const kept = next === null ? 0 : sharedRouteEntries(next, keys);
      if (kept > 0 && this.continuePageContent(newDoc, next!, kept, keys)) {
        this.resetGlobalCaches(true);
      } else {
        await this.updatePageContent(newDoc);

        this.resetGlobalCaches();

        ComponentInit.bootstrap();
      }

      publishRoute();
      await this.handleScrollRestoration(
        outgoing
          ? this.keptPanes(outgoing.positions, outgoing.writers, outgoing.route, this.routeFiles())
          : historyScrollPositions,
        moved ? "history" : "push",
      );
      // The page is on screen; where it scrolls is the next navigation's to say.
      if (replaced()) return;

      await this.handleNavigationCompletion();

      this.dispatchNavigationEvent("complete", url);
    } catch (error) {
      // A request stopped for the navigation that took this one's place failed nothing.
      if (!replaced()) this.handleNavigationError(url, error, write === "replace");
    } finally {
      if (this.navigation === current) {
        this.navigation = null;
        this.isNavigating = false;
      }
    }
  }

  /** `kept`: components a navigation kept mounted are still on the page, and keep their names. */
  private resetGlobalCaches(kept = false): void {
    if (!kept) forgetNames();
    AstParser.clearCaches();
    TemplateCompiler.clearCache();
  }

  /** The files of the route on screen (`activeRouteFiles`). */
  private routeFiles(): readonly string[] {
    return activeRouteFiles();
  }

  /**
   * Where each saved pane was written: the index in the route of the layout
   * whose markup holds it, `-1` for the document around the route, and
   * `Infinity` for the page.
   */
  private paneWriters(positions: ScrollPositions, length: number) {
    const writers = new Map<string, { index: number; preserve: boolean }>();
    for (const key of Object.keys(positions)) {
      if (key === "window") continue;
      const pane = document.getElementById(key);
      if (pane) writers.set(key, {
        index: routeIndexOf(pane, length),
        preserve: pane.getAttribute("data-preserve-scroll") === "true",
      });
    }
    return writers;
  }

  /**
   * On a push, an unmarked pane keeps its place only where it stays what it was: in a
   * layout the new route shares (the same files from the outermost one down)
   * or in the document around the route. A pane of the page, or of a layout
   * the route left, starts at the top, as a new document's would. The
   * window always starts at the top.
   */
  private keptPanes(
    positions: ScrollPositions,
    writers: Map<string, { index: number; preserve: boolean }>,
    before: readonly string[],
    after: readonly string[],
  ): ScrollPositions {
    let shared = 0;
    const layouts = Math.min(before.length, after.length) - 1;
    while (shared < layouts && before[shared] === after[shared]) shared++;
    const kept: ScrollPositions = {};
    for (const [key, { index, preserve }] of writers) {
      // A page may rebuild a shared shell. Both ends must opt in so a
      // coincidentally reused id cannot transfer a page's scroll position.
      if (index < shared || (preserve && document.getElementById(key)?.getAttribute("data-preserve-scroll") === "true")) {
        kept[key] = positions[key];
      }
    }
    return kept;
  }

  /**
   * Puts the window and each pane where `positions` says, a pane found by its
   * `id`. On a push the window starts at the top; on Back or Forward it goes
   * back where it was. `history.scrollRestoration` is `manual` while the
   * runtime navigates: the browser restores the window when the entry
   * changes, before the page it belongs to is on screen.
   */
  private handleScrollRestoration(
    positions: ScrollPositions | null,
    navigationType: "push" | "history",
  ): Promise<void> {
    // Snapshots omit panes at (0, 0). A shared layout can still hold the
    // offset from the entry we just left. Only reset tracked, identified
    // panes when restoring a snapshot, never on a push or a foreign entry.
    const resetPanes = navigationType === "history" && positions?.window
      ? this.getTrackedScrollElements().filter((pane) => pane.id && !Object.hasOwn(positions, pane.id))
      : [];
    const restoreScroll = () => {
      for (const pane of resetPanes) {
        pane.scrollTop = 0;
        pane.scrollLeft = 0;
      }

      const windowScroll = navigationType === "history" ? positions?.window : undefined;
      if (windowScroll) {
        window.scrollTo(windowScroll.scrollLeft, windowScroll.scrollTop);
      } else {
        window.scrollTo(0, 0);
        document.documentElement.scrollTop = 0;
        document.documentElement.scrollLeft = 0;
      }

      for (const [key, saved] of Object.entries(positions ?? {})) {
        if (key === "window") continue;
        const pane = document.getElementById(key);
        if (!pane) continue;
        this.trackedScrollElements.add(pane);
        pane.scrollTop = saved.scrollTop;
        pane.scrollLeft = saved.scrollLeft;
      }
    };

    // Run once synchronously, still inside the task that swapped the DOM, so
    // the offset is corrected before the browser's first paint of the new page.
    // The cloak used to cover this; without it a frame showing the new page at
    // the outgoing scroll position would be visible.
    restoreScroll();

    // The DOM swap can preserve an overflowing element's old position until the
    // browser completes layout. Reset once in the first frame, then repeat on
    // the next frame so an opted-in page pane wins over that preservation.
    //
    // A hidden tab runs no frames, so the navigation would never complete and
    // a later Back would refetch the page: with no frame in 100 ms, the
    // restore runs from a timer instead. Layout has nothing to preserve in a
    // tab nobody sees.
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        window.clearTimeout(fallback);
        restoreScroll();
        resolve();
      };
      const fallback = window.setTimeout(finish, 100);
      requestAnimationFrame(() => {
        restoreScroll();
        requestAnimationFrame(finish);
      });
    });
  }

  private saveScrollPositions(): ScrollPositions {
    const scrollPositions: ScrollPositions = {
      window: {
        scrollTop: window.scrollY || document.documentElement.scrollTop,
        scrollLeft: window.scrollX || document.documentElement.scrollLeft,
      },
    };

    if (!this.didInitialScrollDiscovery) {
      this.registerInitiallyScrolledElements();
    }

    this.getTrackedScrollElements().forEach((el) => {
      if (el.id && (el.scrollTop || el.scrollLeft)) {
        scrollPositions[el.id] = {
          scrollTop: el.scrollTop,
          scrollLeft: el.scrollLeft,
        };
      }
    });

    return scrollPositions;
  }

  private registerInitiallyScrolledElements(): void {
    this.didInitialScrollDiscovery = true;
    document.querySelectorAll<HTMLElement>("[id]").forEach((element) => {
      if (element.scrollTop || element.scrollLeft) {
        this.trackedScrollElements.add(element);
      }
    });
  }

  /** The panes seen scrolling that are still on the page. */
  private getTrackedScrollElements(): HTMLElement[] {
    const connected: HTMLElement[] = [];
    this.trackedScrollElements.forEach((element) => {
      if (!element.isConnected) {
        this.trackedScrollElements.delete(element);
        return;
      }
      connected.push(element);
    });
    return connected;
  }

  private cancelPendingHistoryStateSave(): void {
    if (this.pendingHistoryStateSaveTimer !== null) {
      window.clearTimeout(this.pendingHistoryStateSaveTimer);
      this.pendingHistoryStateSaveTimer = null;
    }
  }

  private buildHistoryState(scrollPositions?: ScrollPositions): PPHistoryState {
    const currentState = history.state;
    const nextState: PPHistoryState =
      currentState && typeof currentState === "object" && !Array.isArray(currentState)
        ? { ...(currentState as PPHistoryState) }
        : {};

    if (scrollPositions) {
      nextState[this.HISTORY_SCROLL_STATE_KEY] = scrollPositions;
    } else {
      delete nextState[this.HISTORY_SCROLL_STATE_KEY];
    }

    return nextState;
  }

  private getScrollPositionsFromHistoryState(
    state: unknown,
  ): ScrollPositions | null {
    if (!state || typeof state !== "object" || Array.isArray(state)) {
      return null;
    }

    const scrollPositions = (state as PPHistoryState)[this.HISTORY_SCROLL_STATE_KEY];

    if (
      !scrollPositions ||
      typeof scrollPositions !== "object" ||
      Array.isArray(scrollPositions)
    ) {
      return null;
    }

    return scrollPositions as ScrollPositions;
  }

  private persistCurrentHistoryScrollState(
    scrollPositions: ScrollPositions = this.saveScrollPositions(),
  ): void {
    this.lastHistoryStateSaveAt = Date.now();
    history.replaceState(
      this.buildHistoryState(scrollPositions),
      "",
      this.getCurrentUrl(),
    );
  }

  private getCurrentUrl(): string {
    return window.location.pathname + window.location.search + window.location.hash;
  }

  private teardownCurrentPageComponents(): void {
    destroyMounted();
  }

  private dispatchNavigationEvent(
    type: "start" | "complete" | "error",
    url: string,
    error?: any,
  ): void {
    const eventName = `pp:navigation:${type}`;
    const detail = error ? { url, error } : { url };
    document.dispatchEvent(new CustomEvent(eventName, { detail }));
  }

  /**
   * Fade the content region out and the loading region in, without holding
   * the navigation: the caller fetches meanwhile and calls `settle()` when the
   * response arrives, which stops whatever is still pending and hands the
   * region back at full opacity for the swap.
   */
  /**
   * While the page at `url` is on its way, the `loading.html` that covers it
   * stands where the page is (the layouts around it stay), shown with a view
   * transition where the browser has one and a plain swap where not. The
   * response replaces it when it comes; one that comes first drops it.
   */
  private beginLoadingTransition(url: string): { settle(): void } | null {
    const markup = loadingFor(new URL(url, window.location.origin).pathname);
    if (markup === null) return null;
    const page = pageElement();
    if (!page) return null;

    let settled = false;
    const show = () => {
      if (settled || !page.isConnected) return;
      awaitPage(page);
      page.replaceChildren(buildTree(markup).fragment);
    };
    const transition = document.startViewTransition?.(show);
    if (!transition) show();
    // A transition skipped for a response that came first rejects `ready`;
    // that is no failure of the page's.
    if (transition) {
      const ignore = () => undefined;
      void transition.ready.catch(ignore);
      void transition.finished.catch(ignore);
      void transition.updateCallbackDone.catch(ignore);
    }

    return {
      settle: () => {
        settled = true;
        transition?.skipTransition();
      },
    };
  }

  private async fetchPageContent(
    url: string,
    replaced?: AbortSignal,
  ): Promise<Document | { redirect: string } | { hardReload: string }> {
    const originalHash = new URL(url, window.location.origin).hash;
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => {
      controller.abort();
    }, NAVIGATION_REQUEST_TIMEOUT_MS);
    const stop = () => controller.abort();
    replaced?.addEventListener("abort", stop, { once: true });

    let response: Response;
    try {
      response = await fetch(url, {
        signal: controller.signal,
        headers: {
          "X-Requested-With": "XMLHttpRequest",
          "X-PP-Navigation": "true",
          ...planHeaders(),
          "X-PulsePoint-Wire": "true",
          Accept: "text/html",
        },
      });
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        throw new Error(
          `Navigation timed out after ${Math.round(
            NAVIGATION_REQUEST_TIMEOUT_MS / 1000,
          )}s: ${url}`,
        );
      }
      throw error;
    } finally {
      window.clearTimeout(timeoutId);
      replaced?.removeEventListener("abort", stop);
    }

    // A 404 or an error page the server rendered is still a page: it carries
    // the layout and its own status, and is shown in place like any other.
    // Only a failure without a page — a problem+json body, an empty 502 from
    // a proxy — falls back to a full load.
    if (
      !response.ok &&
      !(response.headers.get("Content-Type") || "").includes("text/html")
    ) {
      throw new Error(
        `Navigation failed: ${response.status} ${response.statusText}`,
      );
    }

    if (response.redirected) {
      const normalizedRedirect = normalizeServerRedirect(response.url);
      if (!normalizedRedirect) {
        return { hardReload: url };
      }
      const redirectUrl = new URL(normalizedRedirect, window.location.origin);

      if (originalHash && redirectUrl.searchParams.has("next")) {
        const nextParam = redirectUrl.searchParams.get("next");
        if (nextParam && !nextParam.includes("#")) {
          redirectUrl.searchParams.set("next", nextParam + originalHash);
        }
      }

      return {
        redirect: redirectUrl.pathname + redirectUrl.search + redirectUrl.hash,
      };
    }

    const redirectTo = getServerRedirectUrl(response);
    if (redirectTo) {
      return { redirect: redirectTo };
    }

    const html = await response.text();
    const parser = new DOMParser();
    const newDoc = parser.parseFromString(trustedHTML(html), "text/html");
    // Another root layout is another document, as the server describes it:
    // the page loads in full, its own head and scripts with it.
    const description = describeApp(newDoc.body);
    if (description && !resolveRegistry(description)) return { hardReload: url };
    const next = description?.route.map((entry) => entry.component);
    if (next && rootLayoutOf(next) !== rootLayoutOf(this.routeFiles())) {
      return { hardReload: url };
    }
    return newDoc;
  }

  private updateBrowserHistory(
    url: string,
    write: HistoryWrite,
    scrollPositions: ScrollPositions | null = null,
  ): void {
    if (write === "push") {
      this.persistCurrentHistoryScrollState(scrollPositions ?? undefined);
      history.pushState(this.buildHistoryState(), "", url);
    } else if (write === "replace") {
      // The entry is the next page's from here on: where the page before it
      // was scrolled is nothing Back or Forward returns to.
      history.replaceState(this.buildHistoryState(), "", url);
    }
  }

  private async updatePageContent(newDoc: Document): Promise<void> {
    this.syncDocument(newDoc);
    this.teardownCurrentPageComponents();

    document.body.innerHTML = trustedHTML(newDoc.body.innerHTML);
  }

  /**
   * The next page, below the `kept` layouts its route shares with this one
   * (`sharedRouteEntries`), which stay as they are: their state, effects,
   * refs and nodes. Nothing else of the body changes; the route below them
   * mounts in place, the head and `<html>` and `<body>` attributes as for
   * any page. False when the route cannot continue (`continueRoute`).
   */
  private continuePageContent(newDoc: Document, app: AppDescription, kept: number, keys: ReadonlySet<string>): boolean {
    this.syncDocument(newDoc);
    return continueApp(app, (next) => continueRoute(next, kept, keys));
  }

  /** The title, head entries, language and body attributes of the page navigated to. */
  private syncDocument(newDoc: Document): void {
    if (newDoc.title) {
      document.title = newDoc.title;
    }

    this.syncPageHead(newDoc);
    this.syncDocumentLanguage(newDoc);
    this.syncBodyAttributes(newDoc.body);
  }

  /**
   * The head entries that belong to the page follow it: its `<meta>`s (all but
   * the charset) and its `<link>`s that load nothing (canonical, alternate,
   * icon…). Each the next page has that this one lacks is added, each it no
   * longer has is removed, and one both have stays as it is. Scripts and
   * stylesheets stay: what has run or applied cannot be taken back.
   */
  private syncPageHead(newDoc: Document): void {
    if (!newDoc.head) return;
    const next = new Map<string, Element>();
    newDoc.head.querySelectorAll(PAGE_HEAD).forEach((node) => next.set(node.outerHTML, node));
    document.head.querySelectorAll(PAGE_HEAD).forEach((node) => {
      if (!next.delete(node.outerHTML)) node.remove();
    });
    next.forEach((node) => document.head.appendChild(document.importNode(node, true)));
  }

  /**
   * The language and direction of the page navigated to. They are written
   * on `<html>`, which a navigation keeps, so a page in another language
   * would otherwise be laid out in the direction of the one before it.
   */
  private syncDocumentLanguage(newDoc: Document): void {
    for (const name of ["lang", "dir"]) {
      const value = newDoc.documentElement.getAttribute(name);
      if (value === null) {
        document.documentElement.removeAttribute(name);
      } else if (document.documentElement.getAttribute(name) !== value) {
        setTrustedAttribute(document.documentElement, name, value);
      }
    }
  }

  private syncBodyAttributes(newBody: HTMLElement | null): void {
    if (!newBody) return;

    Array.from(document.body.attributes).forEach((attr) => {
      if (attr.name !== "style") {
        document.body.removeAttribute(attr.name);
      }
    });

    Array.from(newBody.attributes).forEach((attr) => {
      if (attr.name !== "style") {
        setTrustedAttribute(document.body, attr.name, attr.value);
      }
    });
  }

  private async handleNavigationCompletion(): Promise<void> {
    // No reveal step: navigation never cloaked the body, so there is nothing to
    // uncloak and no reason to spend a frame doing it. The `fadeIn` that used
    // to run here only ever assigned a `transition` property and never touched
    // `opacity`, so it faded nothing either.
    const element = this.findHashTarget(window.location.hash);
    if (element) {
      this.scrollElementIntoView(element);
    }
  }

  private handleNavigationError(url: string, error: any, replace = false): void {
    console.error("Navigation error:", error);
    this.restoreBodyAccessibility();
    this.enableTransitions();

    this.dispatchNavigationEvent("error", url, error);

    this.leaveTo(url, replace);
  }

  /**
   * Navigates to `url`. With `{ replace: true }` the page takes the place of
   * the history entry the reader is on instead of adding one, so Back goes to
   * the page before it: what a page that only sends the reader on asks for.
   */
  async redirect(url: string, options: RedirectOptions = {}): Promise<void> {
    if (!url) return;
    const replace = options?.replace === true;

    try {
      const fullUrl = new URL(url, window.location.origin);
      const isExternal = fullUrl.origin !== window.location.origin;

      if (isExternal) {
        this.leaveTo(url, replace);
      } else if (this.navigationEnabled) {
        await this.navigateTo(fullUrl.pathname + fullUrl.search + fullUrl.hash, replace ? "replace" : "push");
      } else {
        this.leaveTo(url, replace);
      }
    } catch (error) {
      console.error("Redirect error:", error);
    }
  }

  async rpc<T = any>(
    functionName: string,
    data: Record<string, any> | FormData = {},
    options: RpcOptions = {},
  ): Promise<T | void> {
    return this.rpcClient.call<T>(functionName, data, options);
  }

  socket(
    functionName: string,
    args: Record<string, any> = {},
    options: SocketOptions = {},
  ): SocketHandle {
    return this.socketClient.connect(functionName, args, options);
  }
}

createGlobalSingleton("pp", {
  getInstance: () => PPUtilities.getInstance(),
}, typeof window !== "undefined" ? window : globalThis, true, {
  cache: true,
  configurable: true,
  resetOnNull: true,
});
