import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { boundaryIdOf } from "../ComponentBoundary.js";
import { $, createAppHarness } from "./fixtures/app-harness.js";
import { RpcClient } from "../RpcClient.js";
import { instanceNamed } from "./fixtures/components.js";

// What the eighth field test found.

/** A report's opening words, up to where it names the place and the fix. */
const headOf = (message: string): string => message.replace(/ in (<|the page|")[\s\S]*$/, "");
const flush = async () => {
  for (let i = 0; i < 4; i++) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 40));
  for (let i = 0; i < 4; i++) await Promise.resolve();
};

const app = createAppHarness();

const LAYOUT = { "src/app/layout.html": `<div><slot /></div>` };

describe("field test, round 8", () => {
  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    // The harness records through this same spy once a page is mounted.
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    dispatchEvent(new Event("pageshow"));
    app.teardown();
    (globalThis as any).ScopeContext = undefined;
  });

  // One state change can render a host twice: its own update, then a render
  // queued for fresh children. The first render reports a failing binding in
  // its children; the second only compares, and says nothing more.
  it("reports a failing binding in children once when a change renders twice", async () => {
    app.mount({
      ...LAYOUT,
      "src/components/Card.html": `<section><slot /></section>`,
      "src/app/index.html": `<!-- import Card from "@/components/Card.html" -->
        <main><button id="tick" onclick="setTick(tick + 1)">tick</button><x-card><i>{tick > 0 ? nothing.value : "fine"}</i></x-card><script>const [tick, setTick] = pp.state(0); const nothing = null;</script></main>`,
    });
    await flush();
    expect(errorSpy.mock.calls).toEqual([]);

    (document.querySelector("#tick") as HTMLElement).click();
    await flush();
    expect(errorSpy.mock.calls.length).toBe(1);
    // A second render of the page in the same change.
    const page = instanceNamed(boundaryIdOf($("pulse-route-1"))!) as any;
    page.forceUpdate();
    await flush();
    expect(errorSpy.mock.calls.length).toBe(1);

    // The next change reports again.
    (document.querySelector("#tick") as HTMLElement).click();
    await flush();
    expect(errorSpy.mock.calls.length).toBe(2);
  });

  // A call in flight when the page is left is cut off by the browser as a
  // network error. It is cancelled, not failed: nothing is logged.
  it("does not report a call the page was left in the middle of", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => {
        dispatchEvent(new Event("pagehide"));
        return Promise.reject(new TypeError("network error"));
      }),
    );
    const client = new RpcClient(vi.fn());
    const stop = new AbortController();
    const call = client.call("live_stats", {}, { signal: stop.signal, credentials: "omit" });
    await expect(call).resolves.toEqual({ cancelled: true });
    expect(errorSpy).not.toHaveBeenCalled();
  });

  // On a page that stays, the same failure is real: logged and thrown.
  it("reports a network failure on a page that was not left", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new TypeError("Failed to fetch"))),
    );
    const client = new RpcClient(vi.fn());
    await expect(client.call("save", {}, { credentials: "omit" })).rejects.toThrow(
      "Failed to fetch",
    );
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(String(errorSpy.mock.calls[0][0])).toContain("RPC error");
  });
});

// Children that need a script of their own are a component, written as a tag
// between another component's tags. A report from inside it names it, and
// the code that failed.
describe("field test, round 8: a component in children names itself", () => {
  let errorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    app.teardown();
    (globalThis as any).ScopeContext = undefined;
  });

  it("reports a failing binding by the component that wrote it, not the page", async () => {
    app.mount({
      ...LAYOUT,
      "src/components/Frame.html": `<section><slot /></section>`,
      "src/components/Block.html": `<div class="block"><p>{b.missing.value}</p><script>const b = {};</script></div>`,
      "src/app/index.html": `<!-- import Frame from "@/components/Frame.html" -->
        <!-- import Block from "@/components/Block.html" -->
        <main><p id="a">{a}</p><x-frame><x-block></x-block></x-frame><script>const a = 1;</script></main>`,
    });
    await flush();

    expect($("#a").textContent).toBe("1");
    const block = boundaryIdOf($("x-block"))!;
    expect(block).not.toBe(boundaryIdOf($("pulse-route-1")));
    // The id the runtime mints is the component's name and a number.
    expect(block).toMatch(/^block_/);
    const reports = errorSpy.mock.calls
      .filter((call: unknown[]) => String(call[0]).startsWith("[PP-ERROR]"))
      .map((call: unknown[]) => [headOf(String(call[0])), call[call.length - 1]]);
    expect(reports).toEqual([
      [
        '[PP-ERROR] Template Expression Failed: "b.missing.value"',
        { component: block, expression: "b.missing.value" },
      ],
    ]);
  });
});

// A component written in the children of another, in a loop row, is given the
// row through its props.
describe("field test, round 8: a component in the children of a loop row", () => {
  afterEach(() => {
    app.teardown();
    (globalThis as any).ScopeContext = undefined;
  });

  it("reads the row's variable", async () => {
    app.mount({
      ...LAYOUT,
      "src/components/Frame.html": `<section><slot /></section>`,
      "src/components/Label.html": `<div><span class="label">{pp.props.name + " " + local}</span><script>const [local] = pp.state(0);</script></div>`,
      "src/app/index.html": `<!-- import Frame from "@/components/Frame.html" -->
        <!-- import Label from "@/components/Label.html" -->
        <main><template pp-for="team in teams"><div key="{team.id}" class="row"><x-frame><x-label name="{team.name}"></x-label></x-frame></div></template><script>const teams = [{ id: 1, name: "Red" }, { id: 2, name: "Blue" }];</script></main>`,
    });
    await flush();
    const labels = [...document.querySelectorAll(".label")].map((el) => el.textContent);
    expect(labels).toEqual(["Red 0", "Blue 0"]);
    expect(app.console).toEqual([]);
  });
});
