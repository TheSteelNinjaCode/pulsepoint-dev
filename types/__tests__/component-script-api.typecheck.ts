import type { ComponentRuntime } from "../ComponentRuntime.js";
import type { ComponentScriptAPI } from "../pp-global.js";

// `ComponentScriptAPI` is exactly the API of AUTHORING.md: these names, no
// more and no fewer, each one the runtime gives a component's script.

type Exactly<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

type Documented =
  | "props"
  | "pathname"
  | "searchParams"
  | "params"
  | "state"
  | "memo"
  | "effect"
  | "layoutEffect"
  | "ref"
  | "imperativeHandle"
  | "createContext"
  | "context"
  | "errorBoundary"
  | "id"
  | "rpc"
  | "socket"
  | "redirect";

export const exactlyTheDocumentedNames: Exactly<keyof ComponentScriptAPI, Documented> = true;

/** What a script receives is what the page documents: the runtime provides every entry. */
export function provided(runtime: ComponentRuntime<{ title: string; onPick(value: string): void }>): ComponentScriptAPI<{
  title: string;
  onPick(value: string): void;
}> {
  return runtime;
}

export function documentedUse(pp: ComponentScriptAPI<{ title: string; onPick(value: string): void }>): void {
  pp.pathname().startsWith("/");
  pp.searchParams().get("page")?.trim();
  pp.searchParams().getAll("tag").map((tag) => tag.trim());
  // @ts-expect-error Query snapshots cannot be mutated.
  pp.searchParams().set("page", "3");
  // @ts-expect-error A missing key is null.
  pp.searchParams().get("missing").trim();
  // @ts-expect-error Route params are immutable.
  pp.params().id = "new";
  // @ts-expect-error A shared component must narrow an unknown segment.
  pp.params().id.toUpperCase();
  const [count, setCount] = pp.state(0);
  setCount((n) => n + 1);
  const doubled = pp.memo(() => count * 2, [count]);
  pp.effect(() => () => undefined, [doubled]);
  pp.layoutEffect(() => undefined, []);
  const input = pp.ref<HTMLInputElement>(null);
  input.current?.focus();
  const handle = pp.ref<{ focus(): void }>(null);
  pp.imperativeHandle(handle, () => ({ focus: () => input.current?.focus() }), []);
  const Theme = pp.createContext("light");
  const theme: string = pp.context(Theme);
  const [error, reset] = pp.errorBoundary();
  void [theme, error, reset];
  const id: string = pp.id();
  void id;
  void pp.rpc("list_users", { query: pp.props.title });
  pp.socket("chat", {}, { onMessage: () => undefined }).close();
  void pp.redirect("/orders/1");
  void pp.redirect("/login", { replace: true });
  pp.props.onPick(pp.props.title);

  // @ts-expect-error not offered: a callback prop.
  pp.emit("pick", 1);
  // @ts-expect-error not offered: a native <dialog> or popover.
  pp.portal(null);
  // @ts-expect-error not offered: a native control inside the component.
  pp.formValue("x");
  // @ts-expect-error not offered: a plain function.
  pp.callback(() => undefined, []);
  // @ts-expect-error not offered: pp.state with a function.
  pp.reducer((state: number) => state, 0);
  // @ts-expect-error not offered: pp.effect with dependencies.
  pp.event(() => undefined);
  // @ts-expect-error not offered: pp.state for a pending flag.
  pp.transition();
  // @ts-expect-error not offered: the value itself.
  pp.deferredValue(count);
  // @ts-expect-error not offered: pp.state.
  pp.optimistic(count);
  // @ts-expect-error not offered: pp.effect to subscribe, pp.state for the snapshot.
  pp.syncExternalStore(() => () => undefined, () => 0);
  // @ts-expect-error boot and perf belong to the page, not a component's script.
  pp.mount();
}
