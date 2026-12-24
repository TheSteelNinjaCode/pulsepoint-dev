import type { ComponentHooksAPI, RuntimeUtilityAPI, RpcContracts, SocketContracts } from "./ComponentRuntime.js";
import type { PPUtilities } from "./pp-utilities.js";

/**
 * The `pp` a component's own `<script>` uses: exactly the API of
 * `AUTHORING.md`, one entry per need, and nothing else. Markup does the rest
 * (`{expr}`, `<template pp-for>`, `pp-ref`, `<slot />`, native controls,
 * `<dialog>`, `popover`). A name outside it is a type error
 * (`types/__tests__/component-script-api.typecheck.ts`).
 */
export interface ComponentScriptAPI<
  Props extends Record<string, any> = Record<string, any>,
  Rpcs extends RpcContracts = RpcContracts,
  Sockets extends SocketContracts = SocketContracts,
> {
  /** What the tag passed: `{pp.props.title}`; a callback prop is called as `pp.props.onPick(value)`. */
  props: ComponentHooksAPI<Props>["props"];
  /** Current URL path without query or hash: `const path = pp.pathname();` */
  pathname: ComponentHooksAPI<Props>["pathname"];
  /** Read the current query: `const page = pp.searchParams().get("page");` */
  searchParams: ComponentHooksAPI<Props>["searchParams"];
  /** Read decoded route segments: `const { id } = pp.params();` */
  params: ComponentHooksAPI<Props>["params"];
  /** Local state: `const [count, setCount] = pp.state(0); setCount((n) => n + 1);` */
  state: ComponentHooksAPI<Props>["state"];
  /** A derived value kept while its inputs hold: `const visible = pp.memo(() => items.filter(match), [items]);` */
  memo: ComponentHooksAPI<Props>["memo"];
  /** A side effect after render, cleaned up before the next: `pp.effect(() => { const t = setInterval(tick, 1000); return () => clearInterval(t); }, []);` */
  effect: ComponentHooksAPI<Props>["effect"];
  /** An effect that measures before paint: `pp.layoutEffect(() => setWidth(box.current.offsetWidth), []);` */
  layoutEffect: ComponentHooksAPI<Props>["layoutEffect"];
  /** An element by `pp-ref="input"`, or a value kept across renders: `const input = pp.ref(null); input.current.focus();` */
  ref: ComponentHooksAPI<Props>["ref"];
  /** Methods for one-time commands, callable on the ref and on the element: `pp.imperativeHandle(pp.props.handle, () => ({ focus }), []);` */
  imperativeHandle: ComponentHooksAPI<Props>["imperativeHandle"];
  /** A value shared down the tree: `globalThis.Theme ??= pp.createContext("light");`, provided by `<globalThis.Theme.Provider value="{theme}">`. */
  createContext: RuntimeUtilityAPI<Rpcs, Sockets>["createContext"];
  /** The nearest provider's value: `const theme = pp.context(globalThis.Theme);` */
  context: ComponentHooksAPI<Props>["context"];
  /** What this component or one below it threw in a script, a binding or an effect (never in a handler), and a reset: `const [error, reset] = pp.errorBoundary();` */
  errorBoundary: ComponentHooksAPI<Props>["errorBoundary"];
  /** An id unique in the page, stable across renders: `const id = pp.id();` then `<label for="{id}">`. */
  id: ComponentHooksAPI<Props>["id"];
  /** Call a server function; a refused call throws, with `status` and `errors` by field: `const users = await pp.rpc("list_users", { query });` */
  rpc: RuntimeUtilityAPI<Rpcs, Sockets>["rpc"];
  /** Open a socket the server offers, in an effect that closes it: `pp.effect(() => { const chat = pp.socket("chat", { room }, { onMessage: show }); return () => chat.close(); }, [room]);` */
  socket: RuntimeUtilityAPI<Rpcs, Sockets>["socket"];
  /** Navigate within the app: `pp.redirect("/orders/" + order.id);`, in the place of this page: `pp.redirect("/login", { replace: true });` */
  redirect: RuntimeUtilityAPI<Rpcs, Sockets>["redirect"];
}

declare global {
  /**
   * The page's runtime, as `window.pp`: the server calls, navigation and
   * boot (`mount`, `registerClient`). A component's script gets
   * `ComponentScriptAPI`.
   */
  const pp: PPUtilities;

  interface Window {
    pp: PPUtilities;
  }
}

export {};
