import { failureDetail, threw, whereIs } from "./FailureDetail.js";
import {
  boundaryIdOf,
  handlerOwnerOf,
  type Writer,
  writerId,
  logicalOwnerId,
  rowVariablesOf,
  stateOf
} from "./ComponentBoundary.js";
import { nodeOf, ownerFrom, ownerScope } from "./ComponentTree.js";
import { setBoundedMapEntry } from "./cache-utils.js";
import { resolveHandler, type HandlerFunction } from "./ClientCode.js";
import {
  isDateLikeInput,
  isValueEditingControl,
  holdControl,
  isChoiceControl,
  restoreBoundControl,
  restoreBoundValue,
} from "./FormControlPolicy.js";
import { nativeInputUpdateScheduler } from "./StateUpdateScheduler.js";
import { HooksSystem } from "./HooksSystem.js";
import {
  isNativeEventAttributeName,
} from "./utils.js";

type PreparedEventHandler = {
  sourceCode: string;
};

export class EventManager {
  private static readonly MAX_HANDLER_CACHE_SIZE = 4096;
  private root: HTMLElement;
  private getScope: () => Record<string, any>;
  private canBindElement: (element: HTMLElement) => boolean;
  private handlerCache = new Map<string, HandlerFunction>();
  private cachedRootElementCount: number | null = null;
  private static readonly LARGE_INPUT_RENDER_DEFER_THRESHOLD = 100;

  constructor(
    root: HTMLElement,
    scopeProvider: () => Record<string, any>,
    canBindElement: (element: HTMLElement) => boolean,
    /**
     * The component this manager binds for, then each one above it: the
     * props it renders with and its element.
     */
    private readonly componentChain: () => Iterable<{ props: Record<string, unknown> | undefined; el: Element }> = () => [],
  ) {
    this.root = root;
    this.getScope = scopeProvider;
    this.canBindElement = canBindElement;
  }

  clearCache(): void {
    this.handlerCache.clear();
  }

  /**
   * Returns true when a normal one-to-one DOM event is already bound with the
   * same handler and owner. Remapped events (for example date input ->
   * change/blur) deliberately fall back to the regular binding path.
   */
  static hasSameDirectBoundHandler(
    element: Element,
    attributeName: string,
    rawCode: string,
    eventOwner: string | null,
  ): boolean {
    if (!isNativeEventAttributeName(attributeName, element)) {
      return false;
    }

    const eventName = attributeName.replace(/^pp-/, "").slice(2).toLowerCase();
    if (
      eventName === "input" &&
      element instanceof HTMLInputElement &&
      isDateLikeInput(element)
    ) {
      return false;
    }

    const bound = stateOf(element).events?.get(eventName);
    return (
      bound !== undefined &&
      bound.code === EventManager.normalizeHandlerCode(rawCode) &&
      bound.owner === (eventOwner ?? "")
    );
  }

  private static normalizeHandlerCode(rawCode: string): string {
    const code = rawCode.trim();
    const last = code.length - 1;
    // `{…}` around a handler is taken off.
    return last > 0 && code.charCodeAt(0) === 123 && code.charCodeAt(last) === 125 ? code.slice(1, last).trim() : code;
  }

  private static prepareHandler(code: string): PreparedEventHandler {
    return { sourceCode: code };
  }

  invalidateElementCountCache(): void {
    this.cachedRootElementCount = null;
  }

  /**
   * A component's own root handles its own events (`<form onsubmit=…>` as a
   * root the HTML parser places itself): the owner is this element's
   * instance. Servers that name boundaries per
   * component type give same-type siblings one id, and the runtime
   * derives a distinct one for each later sibling, so resolving the bare id
   * would pick whichever instance holds it. Any other owner (slot content's)
   * is left to ancestor resolution.
   */
  private static ownInstanceId(element: HTMLElement, ownerId: Writer): Writer {
    if (typeof ownerId !== "string") return ownerId;
    const instanceId = boundaryIdOf(element);
    if (!instanceId) return ownerId;
    const baseId =
      stateOf(element).baseId ?? instanceId;
    return baseId === ownerId ? instanceId : ownerId;
  }

  private resolveEventOwnerScope(
    ownerId: Writer | null,
  ): Record<string, any> | undefined {
    // Live variant: handlers must see in-place mutations of the owner's
    // saved scope, which the render-path memo snapshots away.
    return ownerScope(nodeOf(this.root), ownerId);
  }

  bindEvents(eventElements: Set<HTMLElement>) {
    eventElements.forEach((element) => {
      if (this.canBindElement(element)) {
        this.bindElementEvents(element);
      }
    });
  }

  private bindElementEvents(element: HTMLElement) {
    const eventOwner = handlerOwnerOf(element);

    const attributesToRemove: string[] = [];

    // Names first: an `Attr` is made for none of the element's attributes.
    element.getAttributeNames().forEach((name) => {
      if (isNativeEventAttributeName(name, element)) {
        const eventName = name.slice(name.startsWith("pp-") ? 5 : 2).toLowerCase();
        const rawCode = element.getAttribute(name)!;

        const code = EventManager.normalizeHandlerCode(rawCode);
        const preparedHandler = EventManager.prepareHandler(code);

        attributesToRemove.push(name);

        const nativeEventNames = this.getNativeEventNames(element, eventName);

        nativeEventNames.forEach((nativeEventName) => {
          const events = (stateOf(element).events ??= new Map());
          const bound = events.get(nativeEventName);
          if (bound !== undefined && bound.code === code && bound.owner === (eventOwner ?? "")) {
            return;
          }
          if (bound !== undefined) {
            element.removeEventListener(nativeEventName, bound.handler);
          }

          const handler = (e: Event) => {
            // An element the page no longer holds belongs to a component that
            // has unmounted — a dialog that fires `close` as a navigation
            // tears it down, say. Its scope is gone, so the handler would run
            // against the wrong one.
            if (!element.isConnected) return;
            const shouldPreserveNativeEdit = this.shouldPreserveNativeEdit(
              element,
              nativeEventName,
            );
            // The control the event came from, whichever element's handler
            // this is. A checkbox, a radio or a select stays as the user put
            // it until the last event of the gesture has been heard. A click
            // changes a checkbox and a radio, and nothing else.
            const edited = e.target;
            if (
              isChoiceControl(edited) &&
              (nativeEventName === "change" || nativeEventName === "input" ||
                (nativeEventName === "click" && edited instanceof HTMLInputElement))
            ) {
              holdControl(edited);
            }
            // A discrete event (submit, click, keydown, ...) must read the state
            // every earlier edit produced, as in React. Input renders deferred to
            // the next frame are committed first, so a fill + Enter or an autofill
            // + submit landing in one frame never sees stale state.
            if (EventManager.flushesDeferredInputBefore(element, nativeEventName)) {
              nativeInputUpdateScheduler.flush();
              HooksSystem.flushPendingRenders();
              // That render may have removed the element itself — a click on
              // a row the typed filter hides. Its loop scope went with it, so
              // the event is dropped, as React drops one on an unmounted node.
              if (!element.isConnected) return;
            }
            const shouldDeferNativeInputRender =
              shouldPreserveNativeEdit && this.shouldDeferNativeInputRender();
            const elementState = stateOf(element);

            if (shouldPreserveNativeEdit) {
              elementState.preserveSelection = true;
            }

            this.runWithNativeInputRenderPolicy(shouldDeferNativeInputRender, () => {
              if (eventOwner) {
                const writtenBy = EventManager.ownInstanceId(element, eventOwner);
                const liveScope = this.resolveEventOwnerScope(writtenBy);
                if (liveScope) {
                  this.executeHandlerWithScope(
                    preparedHandler,
                    e,
                    liveScope,
                    element,
                    writerId(writtenBy),
                  );
                  return;
                }
              }

              const ownerId = logicalOwnerId(element);

              if (ownerId) {
                const liveScope = this.resolveEventOwnerScope(ownerId);
                if (liveScope) {
                  this.executeHandlerWithScope(
                    preparedHandler,
                    e,
                    liveScope,
                    element,
                    ownerId,
                  );
                  return;
                }
              }

              this.executeHandler(preparedHandler, e, element);
            });

            if (
              !shouldPreserveNativeEdit &&
              !isChoiceControl(edited) &&
              (edited instanceof HTMLInputElement || edited instanceof HTMLTextAreaElement) &&
              (nativeEventName === "change" || nativeEventName === "input")
            ) {
              // The change has settled: the field it came from shows its
              // binding's value again if no handler took it, whether the
              // handler is the field's own or one around it (a form's).
              queueMicrotask(() => restoreBoundControl(edited));
            }

            if (shouldPreserveNativeEdit) {
              // The edit has settled: its renders are done, so the field
              // shows its binding's value again if the handler did not take
              // what was typed.
              const clearPreserveFlag = () => {
                if (elementState.preserveSelection) {
                  delete elementState.preserveSelection;
                }
                restoreBoundValue(element);
              };

              if (shouldDeferNativeInputRender) {
                nativeInputUpdateScheduler.enqueue(clearPreserveFlag);
                this.ensureDeferredNativeInputBlurFlush(element);
              } else {
                queueMicrotask(clearPreserveFlag);
              }
            }
          };

          events.set(nativeEventName, { code, owner: eventOwner ?? "", handler });
          element.addEventListener(nativeEventName, handler);
        });
      }
    });

    attributesToRemove.forEach((attrName) => {
      element.removeAttribute(attrName);
    });
  }

  private getNativeEventNames(element: HTMLElement, eventName: string): string[] {
    if (
      eventName === "input" &&
      element instanceof HTMLInputElement &&
      isDateLikeInput(element)
    ) {
      return ["change", "blur"];
    }

    return [eventName];
  }

  private runWithNativeInputRenderPolicy(
    shouldDefer: boolean,
    callback: () => void,
  ): void {
    nativeInputUpdateScheduler.runWithDeferral(shouldDefer, callback);
  }

  /**
   * Whether pending deferred input renders are committed before this handler.
   *
   * Not for events that carry their control's own new value (`input`, `change`,
   * the `blur` date-like `oninput` maps to, a checkbox or radio `click`): the
   * browser has already changed the control, and committing a render first
   * would write the stale controlled value back before the handler reads it.
   */
  private static flushesDeferredInputBefore(element: HTMLElement, eventName: string): boolean {
    if (
      eventName === "input" ||
      eventName === "change" ||
      eventName === "blur" ||
      eventName === "focusout"
    ) {
      return false;
    }
    if (
      eventName === "click" &&
      element instanceof HTMLInputElement &&
      (element.type === "checkbox" || element.type === "radio")
    ) {
      return false;
    }
    return true;
  }

  private shouldDeferNativeInputRender(): boolean {
    if (this.cachedRootElementCount === null) {
      this.cachedRootElementCount = this.elementsAnEditReaches();
    }

    return this.cachedRootElementCount >= EventManager.LARGE_INPUT_RENDER_DEFER_THRESHOLD;
  }

  /**
   * How much markup an edit here can render again: this component's, and
   * while a component hands the edit up through a callback prop
   * (`<x-input on-input="{setName}">`), that of the component above it,
   * whose state the callback sets. Counting stops at the threshold.
   */
  private elementsAnEditReaches(): number {
    const threshold = EventManager.LARGE_INPUT_RENDER_DEFER_THRESHOLD;
    let count = this.root.getElementsByTagName("*").length + 1;
    let handsUp = false;
    for (const { props, el } of this.componentChain()) {
      if (handsUp) count = el.getElementsByTagName("*").length + 1;
      if (count >= threshold) break;
      handsUp = false;
      for (const name in props) {
        if (typeof props[name] === "function") {
          handsUp = true;
          break;
        }
      }
      if (!handsUp) break;
    }
    return count;
  }

  private ensureDeferredNativeInputBlurFlush(element: HTMLElement): void {
    const elementState = stateOf(element);

    if (elementState.deferredInputBlurFlush) {
      return;
    }

    const flush = () => {
      delete elementState.deferredInputBlurFlush;
      nativeInputUpdateScheduler.flush();
    };

    elementState.deferredInputBlurFlush = flush;
    element.addEventListener("blur", flush, { once: true });
  }

  private shouldPreserveNativeEdit(
    element: HTMLElement,
    eventName: string,
  ): boolean {
    if (eventName !== "input") {
      return false;
    }

    return isValueEditingControl(element);
  }

  private executeHandler(
    handler: PreparedEventHandler,
    event: Event,
    thisArg?: any,
  ) {
    const rootId = boundaryIdOf(this.root);
    const liveScope = this.resolveEventOwnerScope(rootId) || this.getScope();
    this.executeHandlerWithScope(handler, event, liveScope, thisArg);
  }

  private executeHandlerWithScope(
    handler: PreparedEventHandler,
    event: Event,
    scope: Record<string, any>,
    thisArg?: any,
    ownerId: string | null = null,
  ) {
    const element = thisArg ?? (event as any).currentTarget ?? null;

    try {
      const fn = this.getCompiledHandler(handler.sourceCode);
      const result = fn.call(element, EventManager.withLoopScope(element, scope), event);

      if (typeof result === "function") {
        result(event);
      }
    } catch (err) {
      // One report for one failure. The handler's own code is the
      // expression, whatever code of the component it called threw.
      const rootId = boundaryIdOf(this.root);
      const detail = failureDetail(
        ownerId !== null
          ? (ownerFrom(nodeOf(this.root), ownerId)?.id ?? ownerId)
          : (EventManager.ownerIdOf(element) ?? rootId),
      );
      detail.expression = handler.sourceCode;
      console.error(
        `[PP-ERROR] Handler failed: ${handler.sourceCode} in ${whereIs(detail.component)}: ${threw(err)}`,
        err,
        detail,
      );
    }
  }

  /**
   * A handler in a loop row reads the row's loop variables, which the loop
   * hands its element; they shadow the owner's scope the way the loop's own
   * bindings do.
   */
  private static withLoopScope(
    element: unknown,
    scope: Record<string, any>,
  ): Record<string, any> {
    const row = element instanceof Element ? rowVariablesOf(element) : undefined;
    return row === undefined ? scope : Object.assign(Object.create(scope), row);
  }

  /** The component a handler's element is written in. */
  private static ownerIdOf(element: unknown): string | null {
    return element instanceof Element ? logicalOwnerId(element) : null;
  }

  private getCompiledHandler(code: string): HandlerFunction {
    const cached = this.handlerCache.get(code);
    if (cached) return cached;

    const fn = resolveHandler(code);
    if (!fn) {
      throw new SyntaxError(`[PP-ERROR] Unregistered client handler: ${code}. Load the client registry the server compiled from this page before pp.mount().`);
    }
    setBoundedMapEntry(
      this.handlerCache,
      code,
      fn,
      EventManager.MAX_HANDLER_CACHE_SIZE,
    );
    return fn;
  }
}
