import type { RefObject } from "../HooksSystem.js";
import {
  createContext,
  type ComponentHooksAPI,
  type ComponentRuntime,
  type RuntimeRpcError,
} from "../ComponentRuntime.js";
import { PPUtilities } from "../pp-utilities.js";

type CounterProps = {
  countLabel: string;
  optionalCount?: number;
  onCommit(next: number): void;
};

export function verifyComponentRuntimeTypes(
  hooks: ComponentHooksAPI<CounterProps>,
): void {
  // An empty start says nothing about what the state will hold, so it is open.
  const [missing, setMissing] = hooks.state();
  void missing;
  setMissing(undefined);
  setMissing(1);
  const [picked, setPicked] = hooks.state(null);
  setPicked({ id: 1 });
  picked.id;
  const [rows, setRows] = hooks.state([]);
  setRows([{ id: 1 }]);
  rows.map((row) => row.id);
  // @ts-expect-error a list state stays a list.
  setRows("none");
  const [errors, setErrors] = hooks.state({});
  setErrors({ name: ["Required"] });
  errors.name;

  // A type argument closes an empty start.
  const [maybeCount, setMaybeCount] = hooks.state<number>();
  setMaybeCount(maybeCount === undefined ? 1 : maybeCount + 1);
  // @ts-expect-error a typed empty state keeps its type.
  setMaybeCount("1");
  const [user, setUser] = hooks.state<{ name: string } | null>(null);
  setUser({ name: "Ada" });
  // @ts-expect-error a typed null state may be null.
  user.name;
  // @ts-expect-error a typed null state keeps its shape.
  setUser({ nmae: "Ada" });
  const [tags, setTags] = hooks.state<string[]>([]);
  setTags([...tags, "new"]);
  // @ts-expect-error a typed list keeps its element type.
  setTags([1]);

  const openRef = hooks.ref(null);
  openRef.current = document.createElement("div");
  openRef.current.focus();
  const tally = hooks.ref(0);
  tally.current = 1;
  // @ts-expect-error a ref that starts from a number holds numbers.
  tally.current = "1";
  const press = hooks.ref({ timer: 0 });
  const timer: number = press.current.timer;
  void timer;
  const typedEmpty = hooks.ref<HTMLCanvasElement>(null);
  // @ts-expect-error a typed empty ref may be null.
  typedEmpty.current.width;

  const [count, setCount] = hooks.state(0);
  setCount(count + 1);
  setCount((previous) => previous + 1);
  // @ts-expect-error numeric state cannot be set to a string.
  setCount("1");

  const [lazyLabel, setLazyLabel] = hooks.state(() => "ready");
  setLazyLabel(lazyLabel.toUpperCase());
  // @ts-expect-error lazy string state cannot be set to a boolean.
  setLazyLabel(false);

  const inputRef = hooks.ref<HTMLInputElement>(null);
  inputRef.current?.focus();
  // @ts-expect-error input refs cannot point at a div.
  inputRef.current = document.createElement("div");

  // @ts-expect-error removed: a native <dialog> or popover.
  hooks.portal(inputRef, document.body);

  const themeContext = createContext<"light" | "dark">("light");
  const theme = hooks.context(themeContext);
  const themeValue: "light" | "dark" = theme;
  void themeValue;
  // @ts-expect-error context values preserve their value type.
  const numericTheme: number = theme;
  void numericTheme;

  hooks.effect(() => undefined);
  hooks.layoutEffect(() => undefined);
  hooks.effect(() => () => undefined, [count]);
  hooks.layoutEffect(() => () => undefined, [lazyLabel]);

  const memoized = hooks.memo(() => ({ count }));

  const fieldId: string = hooks.id();
  void fieldId;
  // @ts-expect-error ids are strings, not numbers.
  const numericId: number = hooks.id();
  void numericId;

  const [boundaryError, resetBoundary] = hooks.errorBoundary();
  void boundaryError;
  resetBoundary();

  type DialogHandle = { open(): void; close(): void };
  const dialogRef = hooks.ref<DialogHandle>(null);
  hooks.imperativeHandle(
    dialogRef,
    () => ({ open: () => undefined, close: () => undefined }),
    [],
  );
  dialogRef.current?.open();
  // @ts-expect-error the handle shape is enforced against the ref.
  hooks.imperativeHandle(dialogRef, () => ({ open: () => undefined }), []);
  // @ts-expect-error a component tells its parent through a callback prop.
  hooks.emit("pick", { id: 1 });

  // @ts-expect-error removed: pp.state with a function.
  hooks.reducer((state: number) => state, 0);
  // @ts-expect-error removed: a plain function.
  hooks.callback(() => undefined, []);
  // @ts-expect-error removed: pp.effect with dependencies.
  hooks.event(() => undefined);
  // @ts-expect-error removed: pp.state for a pending flag.
  hooks.transition();
  // @ts-expect-error removed: the value itself.
  hooks.deferredValue(count);
  // @ts-expect-error removed: pp.state.
  hooks.optimistic(count);
  // @ts-expect-error removed: pp.effect to subscribe, pp.state for the snapshot.
  hooks.syncExternalStore(() => () => undefined, () => 0);

  hooks.props.onCommit(memoized.count);
  hooks.props.countLabel.toUpperCase();
  hooks.props.optionalCount?.toFixed();
  // @ts-expect-error props are typed by the component author.
  hooks.props.missingProp;
}

export function verifyRuntimeUtilityTypes(
  hooks: ComponentHooksAPI<CounterProps>,
): void {
  const runtime = PPUtilities.getInstance().createComponentRuntime(hooks);
  const typedRuntime: ComponentRuntime<CounterProps> = runtime;
  const runtimeProps: CounterProps = runtime.props;
  const ref: RefObject<HTMLInputElement> = runtime.ref<HTMLInputElement>(null);

  typedRuntime.props.onCommit(runtimeProps.optionalCount ?? 0);
  ref.current?.select();

  const modeContext = runtime.createContext<"read" | "write">("read");
  const mode: "read" | "write" = modeContext.defaultValue;
  void mode;
  // @ts-expect-error context default preserves its literal union type.
  const numericMode: number = modeContext.defaultValue;
  void numericMode;

  const redirectResult: Promise<void> = runtime.redirect("/dashboard");
  void redirectResult;
  // @ts-expect-error redirects require a string URL.
  runtime.redirect(123);
  const replaced: Promise<void> = runtime.redirect("/dashboard", { replace: true });
  void replaced;
  void runtime.redirect("/dashboard", {});
  // @ts-expect-error replace is a boolean.
  void runtime.redirect("/dashboard", { replace: "yes" });
  // @ts-expect-error an option the redirect does not take.
  void runtime.redirect("/dashboard", { push: true });

  const rpcResult: Promise<{ ok: true } | void> = runtime.rpc<{ ok: true }>(
    "save_profile",
    { name: "Ada" },
    {
      abortPrevious: true,
      onUploadProgress(info) {
        const loaded: number = info.loaded;
        const total: number | null = info.total;
        const percent: number | null = info.percent;
        void loaded;
        void total;
        void percent;
      },
    },
  );
  void rpcResult;
  // @ts-expect-error RPC payload must be an object when provided.
  runtime.rpc("save_profile", "bad-payload");
  // @ts-expect-error the third argument is the options object.
  runtime.rpc("save_profile", { name: "Ada" }, true);

  runtime.enablePerf();
  const perfStats = runtime.getPerfStats();
  const maybeEntry = perfStats["profile-card"];
  const renderCount: number | undefined = maybeEntry?.renderCount;
  const scriptCount: number | undefined = maybeEntry?.phases.script?.count;
  void renderCount;
  void scriptCount;
  runtime.resetPerfStats();
  runtime.disablePerf();
  runtime.mount();
  runtime.registerClient({ expressions: { "count + 1": (scope) => scope.count + 1 } });
  // @ts-expect-error the component runtime has only the members it names.
  runtime.native;
}

type Domain = { id: number; name: string };
type PageRpcs = {
  list_domains: { payload: { query?: string }; response: Domain[] };
  rename: { payload: { id: number; name: string }; response: Domain };
  purge: { payload: {}; response: null };
};
type PageSockets = {
  presence: {
    args: { room: string };
    send: { typing: boolean };
    receive: { online: number };
  };
  clock: { args: {}; send: never; receive: string };
};

export async function verifyContractTypes(
  runtime: ComponentRuntime<CounterProps, PageRpcs, PageSockets>,
  form: HTMLFormElement,
): Promise<void> {
  const renamed = await runtime.rpc("rename", { id: 1, name: "example.com" });
  const renamedName: string = renamed.name;
  void renamedName;
  // @ts-expect-error the response has only its own fields.
  renamed.nmae;
  // @ts-expect-error an rpc the page does not declare.
  runtime.rpc("renam", { id: 1, name: "example.com" });
  // @ts-expect-error a payload value of the wrong type.
  runtime.rpc("rename", { id: "1", name: "example.com" });
  // @ts-expect-error a required parameter is missing.
  runtime.rpc("rename", { id: 1 });
  // @ts-expect-error a key the function does not take.
  runtime.rpc("rename", { id: 1, name: "example.com", nmae: "x" });
  // @ts-expect-error a function with required parameters needs a payload.
  runtime.rpc("rename");

  // Optional parameters make the payload optional.
  const domains = await runtime.rpc("list_domains");
  domains.map((domain) => domain.id);
  await runtime.rpc("list_domains", { query: "ex" });
  await runtime.rpc("purge");
  await runtime.rpc("purge", {}, { onUploadComplete() {} });

  // A payload the script cannot describe is the server's to check.
  await runtime.rpc("rename", Object.fromEntries(new FormData(form)));
  const dynamic: any = {};
  await runtime.rpc("rename", dynamic);
  // A payload built from parts is checked as a whole.
  const ids = { id: 1 };
  await runtime.rpc("rename", { ...ids, name: "example.com" });
  // @ts-expect-error a spread does not supply `name`.
  await runtime.rpc("rename", { ...ids });

  // A call another call may replace can resolve to the cancellation.
  const latest = await runtime.rpc("list_domains", { query: "e" }, { abortPrevious: true });
  // @ts-expect-error a replaceable call may have been cancelled.
  latest.length;
  if (!("cancelled" in latest)) latest.length;
  const replaced = await runtime.rpc("rename", { id: 1, name: "a" }, { abortPrevious: true });
  // @ts-expect-error a replaceable call may have been cancelled.
  replaced.name;
  // @ts-expect-error the third argument is the options object.
  runtime.rpc("list_domains", { query: "e" }, true);
  // @ts-expect-error the third argument is the options object.
  runtime.rpc("list_domains", { query: "e" }, false);

  const presence = runtime.socket("presence", { room: "lobby" }, {
    onMessage(message) {
      const online: number = message.online;
      void online;
      // @ts-expect-error a message has only its own fields.
      message.onlnie;
    },
  });
  presence.send({ typing: true });
  // @ts-expect-error a frame of the wrong shape.
  presence.send({ typing: "yes" });
  // @ts-expect-error a socket the page does not declare.
  runtime.socket("presense", { room: "lobby" });
  // @ts-expect-error a socket with required arguments needs them.
  runtime.socket("presence");
  runtime.socket("clock", {}, { onMessage: (now) => now.trim() });
  runtime.socket("clock").close();

  try {
    await runtime.rpc("purge");
  } catch (failure) {
    const error = failure as RuntimeRpcError;
    const first: string | undefined = error.errors.name?.[0];
    const status: number = error.status;
    void first;
    void status;
  }
}

export function verifyGlobalPPSingletonTypes(): void {
  const globalContext = pp.createContext("global");
  const windowContext = window.pp.createContext<"client" | "server">("client");

  const globalDefault: string = globalContext.defaultValue;
  const windowDefault: "client" | "server" = windowContext.defaultValue;
  void globalDefault;
  void windowDefault;

  const navigation: Promise<void> = pp.redirect("/settings");
  void navigation;

  const globalRpc = window.pp.rpc<{ saved: boolean }>("save_settings", {
    enabled: true,
  });
  void globalRpc;

  pp.enablePerf();
  const stats = pp.getPerfStats();
  const totalMs: number | undefined = stats["settings-page"]?.phases.total?.totalMs;
  void totalMs;
  pp.resetPerfStats();
  pp.disablePerf();

  // @ts-expect-error global pp redirects still require string URLs.
  pp.redirect({ pathname: "/settings" });
  void pp.redirect("/settings", { replace: true });
  // @ts-expect-error global pp redirects take replace as a boolean.
  void pp.redirect("/settings", { replace: 1 });
  // @ts-expect-error global pp RPC payloads must be objects when provided.
  pp.rpc("save_settings", false);
  // @ts-expect-error global pp RPC options are an object.
  pp.rpc("save_settings", {}, true);
}
