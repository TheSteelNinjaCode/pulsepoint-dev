/**
 * Test-only teardown for the PulsePoint singleton.
 *
 * This module is deliberately NOT imported by `pp-utilities.ts` (the bundle
 * entry), so none of it ships in the production runtime: a browser has no
 * path to a full instance reset — the singleton lives for the page lifetime,
 * and SPA navigation, once enabled by mount, is only ever torn down here.
 * Tests import this module directly to unwind document/window listeners and
 * per-instance state between cases.
 *
 * Private members are reached through runtime property access (`as any`);
 * every name touched here is pinned by the suites that call this on every
 * test, so a rename in `pp-utilities.ts` fails loudly rather than silently.
 */
import { resetHookAdvice } from "./Component.js";
import { resetComponentStyles } from "./ComponentStyles.js";
import { installParams } from "./RouteHooks.js";
import { resetAppDescription } from "./ComponentTemplates.js";
import { forgetNames } from "./ComponentTree.js";
import { resetDefaultAdvice } from "./TemplateCompiler.js";
import { PPUtilities } from "./pp-utilities.js";

export function resetPulsePointInstance(): void {
  resetComponentStyles();
  resetHookAdvice();
  resetDefaultAdvice();
  resetAppDescription();
  installParams(undefined);
  forgetNames();
  const statics = PPUtilities as unknown as {
    instance: PPUtilities | null;
  };
  const instance = statics.instance as unknown as Record<string, any> | null;
  if (!instance) return;

  if (instance.navigationEnabled) {
    // The counterpart of enableSPANavigation: unhook the document/window
    // listeners and scroll bookkeeping the mount installed.
    instance.navigationEnabled = false;
    instance.suppressTrackedScrollPersistence = false;

    if (instance.boundHandleLinkClick) {
      document.removeEventListener("click", instance.boundHandleLinkClick);
      instance.boundHandleLinkClick = null;
    }

    if (instance.boundHandlePopState) {
      window.removeEventListener("popstate", instance.boundHandlePopState);
      instance.boundHandlePopState = null;
    }

    if (instance.boundHandleTrackedScroll) {
      document.removeEventListener(
        "scroll",
        instance.boundHandleTrackedScroll,
        true,
      );
      window.removeEventListener("scroll", instance.boundHandleTrackedScroll);
      instance.boundHandleTrackedScroll = null;
    }

    instance.cancelPendingHistoryStateSave();
    instance.cancelPendingProgrammaticScrollPersistence();
    instance.trackedScrollElements.clear();
    instance.didInitialScrollDiscovery = false;

    if (
      instance.previousHistoryScrollRestoration !== null &&
      "scrollRestoration" in history
    ) {
      history.scrollRestoration = instance.previousHistoryScrollRestoration;
      instance.previousHistoryScrollRestoration = null;
    }
  }

  instance.cancelScheduledHydrationReveal();
  instance.restoreBodyAccessibility();
  instance.enableTransitions();
  instance.mounted = false;

  resetRpcClient(instance.rpcClient);
  resetSocketClient(instance.socketClient);

  statics.instance = null;
}

/**
 * Abort every call made outside a component. Test-only teardown: in the
 * browser a component's calls end with the component, and page-level calls
 * with the page.
 */
export function resetRpcClient(client: unknown): void {
  (client as { abortAll: () => void }).abortAll();
}

/** Close every socket the client opened. Test-only teardown, as above. */
export function resetSocketClient(client: unknown): void {
  // Each entry is a handle's controller: closing it also cancels a pending
  // reconnect, so no socket reopens after the test tears down.
  const sockets = (client as {
    active: Set<{ close: (code?: number, reason?: string) => void }>;
  }).active;
  for (const ws of sockets) {
    try {
      ws.close(1000, "client reset");
    } catch {}
  }
  sockets.clear();
}
