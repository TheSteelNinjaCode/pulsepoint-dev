import { type ComponentHooksAPI, type ComponentRuntime, type PPContext, type RedirectOptions } from "./ComponentRuntime.js";
import { type ClientRegistry } from "./ClientCode.js";
import { type RpcOptions, type RpcScope } from "./RpcClient.js";
import { type SocketHandle, type SocketOptions } from "./SocketClient.js";
export declare const ComponentInit: {
    bootstrap: () => void;
};
export declare class PPUtilities {
    protected static instance: PPUtilities | null;
    private readonly rpcClient;
    private readonly socketClient;
    private navigationEnabled;
    private boundHandleLinkClick;
    private boundHandlePopState;
    private boundHandleTrackedScroll;
    private isNavigating;
    /**
     * The navigation on its way. One that starts meanwhile takes its place:
     * the request of the one before is aborted and its answer, should it still
     * come, changes nothing, as a browser drops the page it was loading when
     * another link is followed.
     */
    private navigation;
    /**
     * Path and query of the document on screen. A history entry with the same
     * path and query is that document: a hash, or an entry a page pushed for its
     * own UI (an open sheet, a selected tab). Returning to one restores scroll
     * and leaves the page to its own `popstate` listener instead of fetching it
     * again.
     */
    private documentUrl;
    private pendingHistoryStateSaveTimer;
    private lastHistoryStateSaveAt;
    private pendingProgrammaticScrollPersistenceTimer;
    private readonly HISTORY_SCROLL_STATE_KEY;
    private readonly TRACKED_SCROLL_PERSISTENCE_INTERVAL_MS;
    private readonly PROGRAMMATIC_SCROLL_SETTLE_MS;
    private mounted;
    private suppressTrackedScrollPersistence;
    private pendingRevealFrame;
    private pendingTransitionUnlockFrame;
    private hydrationBodySnapshot;
    previousHistoryScrollRestoration: History["scrollRestoration"] | null;
    private trackedScrollElements;
    private didInitialScrollDiscovery;
    static readonly PUBLIC_METHODS: readonly ["createContext", "mount", "redirect", "registerClient", "rpc", "socket", "enablePerf", "disablePerf", "getPerfStats", "resetPerfStats"];
    private constructor();
    /**
     * Installs the page's ahead-of-time compiled client code: the module a
     * server generates for its component scripts, bindings and handlers. The
     * runtime runs only registered code, so call this before `mount()`.
     */
    registerClient(registry: ClientRegistry): void;
    mount(): void;
    /** Bound public methods, built once and copied into each component runtime. */
    private boundPublicApi;
    createComponentRuntime<Props extends Record<string, any> = Record<string, any>>(hooks: ComponentHooksAPI<Props>, rpcScope?: RpcScope): ComponentRuntime<Props>;
    createContext<T>(defaultValue: T): PPContext<T>;
    enablePerf(): void;
    disablePerf(): void;
    getPerfStats(): Record<string, {
        renderCount: number;
        phases: Record<"bindEvents" | "bindRefs" | "bootstrapNested" | "compile" | "ctor" | "ctorPipeline" | "ctorProps" | "ctorSerialize" | "destroy" | "domDiff" | "effects" | "layoutEffects" | "restoreFocus" | "script" | "template" | "total", {
            count: number;
            totalMs: number;
            maxMs: number;
        }>;
    }>;
    resetPerfStats(): void;
    /**
     * Leaves this document for `url`: the one place the runtime asks the browser
     * for a full page load. `replace`: in the place of the entry it is on.
     */
    private leaveTo;
    /** The sheet that holds transitions still while a page is put in; adopted, so no element is written for it. */
    private transitionsOff;
    private disableTransitions;
    private enableTransitions;
    private requestFrame;
    private cancelFrame;
    private cancelScheduledHydrationReveal;
    private cancelPendingProgrammaticScrollPersistence;
    private beginProgrammaticScrollPersistencePause;
    private scheduleProgrammaticScrollPersistence;
    /**
     * The element a URL's fragment names, found as the browser finds it: by
     * `id`, then by an anchor's `name`, the fragment as written and then
     * decoded. A fragment is not a selector, so `#2024`, `#a.b` and
     * `#caf%C3%A9` name the ids `2024`, `a.b` and `café`.
     */
    private findHashTarget;
    private scrollElementIntoView;
    private normalizeHydrationBodySnapshotStyle;
    private hideBodyForHydration;
    private scheduleHydrationReveal;
    private restoreBodyAccessibility;
    static getInstance(): PPUtilities;
    private enableSPANavigation;
    private handleLinkClick;
    private getNavigationTarget;
    private handleTrackedScroll;
    private handlePopState;
    /**
     * Back or Forward to an entry of the document already on screen. Nothing is
     * fetched and no component remounts; the page's own `popstate` listeners see
     * the entry, and only scroll is restored here.
     */
    private restoreSameDocumentEntry;
    private getDocumentUrl;
    private captureOutgoing;
    /**
     * `write`: what the navigation does to the history. A link and a redirect
     * push an entry; a redirect asked to `replace` puts the page in the place of
     * the entry it is on, so Back passes it by; Back and Forward write nothing,
     * the entry being the browser's already.
     */
    private navigateTo;
    /** `kept`: components a navigation kept mounted are still on the page, and keep their names. */
    private resetGlobalCaches;
    /** The files of the route on screen (`activeRouteFiles`). */
    private routeFiles;
    /**
     * Where each saved pane was written: the index in the route of the layout
     * whose markup holds it, `-1` for the document around the route, and
     * `Infinity` for the page.
     */
    private paneWriters;
    /**
     * On a push, an unmarked pane keeps its place only where it stays what it was: in a
     * layout the new route shares (the same files from the outermost one down)
     * or in the document around the route. A pane of the page, or of a layout
     * the route left, starts at the top, as a new document's would. The
     * window always starts at the top.
     */
    private keptPanes;
    /**
     * Puts the window and each pane where `positions` says, a pane found by its
     * `id`. On a push the window starts at the top; on Back or Forward it goes
     * back where it was. `history.scrollRestoration` is `manual` while the
     * runtime navigates: the browser restores the window when the entry
     * changes, before the page it belongs to is on screen.
     */
    private handleScrollRestoration;
    private saveScrollPositions;
    private registerInitiallyScrolledElements;
    /** The panes seen scrolling that are still on the page. */
    private getTrackedScrollElements;
    private cancelPendingHistoryStateSave;
    private buildHistoryState;
    private getScrollPositionsFromHistoryState;
    private persistCurrentHistoryScrollState;
    private getCurrentUrl;
    private teardownCurrentPageComponents;
    private dispatchNavigationEvent;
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
    private beginLoadingTransition;
    private fetchPageContent;
    private updateBrowserHistory;
    private updatePageContent;
    /**
     * The next page, below the `kept` layouts its route shares with this one
     * (`sharedRouteEntries`), which stay as they are: their state, effects,
     * refs and nodes. Nothing else of the body changes; the route below them
     * mounts in place, the head and `<html>` and `<body>` attributes as for
     * any page. False when the route cannot continue (`continueRoute`).
     */
    private continuePageContent;
    /** The title, head entries, language and body attributes of the page navigated to. */
    private syncDocument;
    /**
     * The head entries that belong to the page follow it: its `<meta>`s (all but
     * the charset) and its `<link>`s that load nothing (canonical, alternate,
     * icon…). Each the next page has that this one lacks is added, each it no
     * longer has is removed, and one both have stays as it is. Scripts and
     * stylesheets stay: what has run or applied cannot be taken back.
     */
    private syncPageHead;
    /**
     * The language and direction of the page navigated to. They are written
     * on `<html>`, which a navigation keeps, so a page in another language
     * would otherwise be laid out in the direction of the one before it.
     */
    private syncDocumentLanguage;
    private syncBodyAttributes;
    private handleNavigationCompletion;
    private handleNavigationError;
    /**
     * Navigates to `url`. With `{ replace: true }` the page takes the place of
     * the history entry the reader is on instead of adding one, so Back goes to
     * the page before it: what a page that only sends the reader on asks for.
     */
    redirect(url: string, options?: RedirectOptions): Promise<void>;
    rpc<T = any>(functionName: string, data?: Record<string, any> | FormData, options?: RpcOptions): Promise<T | void>;
    socket(functionName: string, args?: Record<string, any>, options?: SocketOptions): SocketHandle;
}
