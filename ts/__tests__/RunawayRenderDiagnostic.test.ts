import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createAppHarness } from "./fixtures/app-harness.js";

const app = createAppHarness();

const flushMicrotasks = async (rounds = 5) => {
  for (let i = 0; i < rounds; i++) {
    await Promise.resolve();
  }
};

type Level = "warn" | "error";

/** What the runtime logged at `level` that mentions `text`. */
const matching = (level: Level, text: string): string[] =>
  app.console.filter(
    (message) => message.startsWith(`${level}: `) && message.includes(text),
  );

/** The id the runtime gave the announcing child, as a report quotes it. */
// A report names a component by its tag and its file.
const childName = (): string => "<x-announce-child> (src/components/";

/**
 * A loop that leaves the component, goes round through a browser callback, and
 * comes back. `MAX_NESTED_PASSIVE_UPDATES` follows a chain only while it stays
 * synchronously inside a passive effect â€” it does catch a child effect that
 * calls a parent setter directly, which `ReactEffectEdgeCases` covers. One hop
 * through a microtask, a timer, an observer or a browser-dispatched event puts
 * the next state write outside any effect, the chain is read as a fresh start,
 * and the count never reaches two. That hop is what every real version of this
 * bug has: an announcement re-sent from `requestAnimationFrame`, a
 * `ResizeObserver` tick, a scroll handler. These cover the clock-based counter,
 * which does not care what drove the render.
 */
describe("runaway render diagnostic", () => {
  beforeEach(() => {
    // The diagnostic counts renders against the clock, and wall time depends
    // on how busy the machine is: in a loaded run the 1,500 turns below can
    // take over a second, and the loop then never crosses the ceiling inside
    // one window (or crosses it in two). Here the clock moves only when it is
    // read, so what is counted is renders, not how long the machine took.
    let now = 0;
    vi.spyOn(performance, "now").mockImplementation(() => (now += 0.01));
  });

  afterEach(() => {
    try {
      app.teardown();
    } finally {
      vi.restoreAllMocks();
    }
  });

  /** The shape of a message scroller or a carousel that announces its position. */
  const announceLoop = {
    "src/app/index.html": `<!-- import AnnounceChild from "@/components/AnnounceChild.html" -->
    <div>
      <script>
        const [ticks, setTicks] = pp.state(0);
        const hostRef = pp.ref(null);

        pp.layoutEffect(() => {
          const host = hostRef.current;
          if (!host) return;
          const heard = () => setTicks((value) => value + 1);
          host.addEventListener("child-announce", heard);
          return () => host.removeEventListener("child-announce", heard);
        }, []);
      </script>

      <p id="announce-ticks">{ticks}</p>

      <div pp-ref="{hostRef}">
        <x-announce-child ticks="{ticks}"></x-announce-child>
      </div>
    </div>
  `,
    "src/components/AnnounceChild.html": `
        <section>
          <script>
            const markerRef = pp.ref(null);

            // No dependency list, so this runs after every render of this
            // component — and the prop it is passed makes every tick one of
            // those renders. The announcement is sent from a microtask rather
            // than from the effect body, which is what a real one does when it
            // is re-sent from a frame or an observer: by the time the parent
            // writes state, no effect is on the stack.
            pp.effect(() => {
              const marker = markerRef.current;
              if (!marker) return;
              void pp.props.ticks;
              queueMicrotask(() => {
                marker.dispatchEvent(
                  new CustomEvent("child-announce", { bubbles: true }),
                );
              });
            });
          </script>

          <i pp-ref="{markerRef}"></i>
        </section>
  `,
  };

  it("reports a loop that crosses a component boundary", async () => {
    app.mount(announceLoop);
    await flushMicrotasks(1500);

    expect(matching("warn", "Runaway renders").length).toBeGreaterThan(0);
  });

  /**
   * The gap this diagnostic exists to close: with a hop through a microtask on
   * the path, the nested-passive counter sees a fresh chain every lap and says
   * nothing, however fast the page is rendering.
   */
  it("is the only diagnostic that reports that loop", async () => {
    app.mount(announceLoop);
    await flushMicrotasks(1500);

    expect(matching("warn", "Maximum update depth exceeded")).toEqual([]);
    expect(matching("error", "Maximum update depth exceeded")).toEqual([]);
  });

  it("reports one runaway once, not once per render", async () => {
    app.mount(announceLoop);
    await flushMicrotasks(1500);

    const reports = matching("warn", "Runaway renders").filter(
      (message: string) => message.includes(childName()),
    );
    expect(reports.length).toBe(1);
  });

  it("names the boundary being driven and what to do about it", async () => {
    app.mount(announceLoop);
    await flushMicrotasks(1500);

    // Both boundaries are in the loop, so both report; the child is the one
    // holding the effect without a dependency list.
    const report =
      matching("warn", "Runaway renders").find((message: string) =>
        message.includes(childName()),
      ) ?? "";
    expect(report).toContain("[PP-WARN]");
    expect(report).toContain("dependency list");
  });

  it("stays silent for a component that renders normally", async () => {
    app.mount({
      "src/app/index.html": `
      <div>
        <script>
          const [count, setCount] = pp.state(0);
          function bump() { setCount((value) => value + 1); }
        </script>

        <p id="ordinary-count">{count}</p>
        <button id="ordinary-bump" onclick="bump()">up</button>
      </div>
    `,
    });
    await flushMicrotasks(20);

    const button = document.getElementById("ordinary-bump") as HTMLButtonElement;
    for (let i = 0; i < 40; i++) {
      button.click();
      await flushMicrotasks(5);
    }

    expect(document.getElementById("ordinary-count")?.textContent).toBe("40");
    expect(matching("warn", "Runaway renders")).toEqual([]);
  });

  /**
   * The diagnostic reports; it never drops a render. A busy page has to keep
   * rendering, which is the whole difference between this and the synchronous
   * rerender limit.
   */
  it("drops no render and loses no state", async () => {
    app.mount(announceLoop);
    await flushMicrotasks(1500);

    const reported = Number(
      document.getElementById("announce-ticks")?.textContent,
    );
    expect(matching("warn", "Runaway renders").length).toBeGreaterThan(0);

    await flushMicrotasks(200);
    const later = Number(document.getElementById("announce-ticks")?.textContent);
    expect(later).toBeGreaterThan(reported);
  });
});
