export declare class EventManager {
    /**
     * The component this manager binds for, then each one above it: the
     * props it renders with and its element.
     */
    private readonly componentChain;
    private static readonly MAX_HANDLER_CACHE_SIZE;
    private root;
    private getScope;
    private canBindElement;
    private handlerCache;
    private cachedRootElementCount;
    private static readonly LARGE_INPUT_RENDER_DEFER_THRESHOLD;
    constructor(root: HTMLElement, scopeProvider: () => Record<string, any>, canBindElement: (element: HTMLElement) => boolean, 
    /**
     * The component this manager binds for, then each one above it: the
     * props it renders with and its element.
     */
    componentChain?: () => Iterable<{
        props: Record<string, unknown> | undefined;
        el: Element;
    }>);
    clearCache(): void;
    /**
     * Returns true when a normal one-to-one DOM event is already bound with the
     * same handler and owner. Remapped events (for example date input ->
     * change/blur) deliberately fall back to the regular binding path.
     */
    static hasSameDirectBoundHandler(element: Element, attributeName: string, rawCode: string, eventOwner: string | null): boolean;
    private static normalizeHandlerCode;
    private static prepareHandler;
    invalidateElementCountCache(): void;
    /**
     * A component's own root handles its own events (`<form onsubmit=…>` as a
     * root the HTML parser places itself): the owner is this element's
     * instance. Servers that name boundaries per
     * component type give same-type siblings one id, and the runtime
     * derives a distinct one for each later sibling, so resolving the bare id
     * would pick whichever instance holds it. Any other owner (slot content's)
     * is left to ancestor resolution.
     */
    private static ownInstanceId;
    private resolveEventOwnerScope;
    bindEvents(eventElements: Set<HTMLElement>): void;
    private bindElementEvents;
    private getNativeEventNames;
    private runWithNativeInputRenderPolicy;
    /**
     * Whether pending deferred input renders are committed before this handler.
     *
     * Not for events that carry their control's own new value (`input`, `change`,
     * the `blur` date-like `oninput` maps to, a checkbox or radio `click`): the
     * browser has already changed the control, and committing a render first
     * would write the stale controlled value back before the handler reads it.
     */
    private static flushesDeferredInputBefore;
    private shouldDeferNativeInputRender;
    /**
     * How much markup an edit here can render again: this component's, and
     * while a component hands the edit up through a callback prop
     * (`<x-input on-input="{setName}">`), that of the component above it,
     * whose state the callback sets. Counting stops at the threshold.
     */
    private elementsAnEditReaches;
    private ensureDeferredNativeInputBlurFlush;
    private shouldPreserveNativeEdit;
    private executeHandler;
    private executeHandlerWithScope;
    /**
     * A handler in a loop row reads the row's loop variables, which the loop
     * hands its element; they shadow the owner's scope the way the loop's own
     * bindings do.
     */
    private static withLoopScope;
    /** The component a handler's element is written in. */
    private static ownerIdOf;
    private getCompiledHandler;
}
