import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createAppHarness } from "./fixtures/app-harness.js";

const app = createAppHarness();

const settle = async () => {
  for (let i = 0; i < 4; i++) await Promise.resolve();
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  for (let i = 0; i < 4; i++) await Promise.resolve();
};

/**
 * The documented way to split a large page: state the page's parts share
 * lives in a small store (a plain object with subscribe/get), and each
 * component keeps the slice it shows in `pp.state`, subscribing in
 * `pp.effect`. A change re-renders the components whose slice changed, and
 * only those: setting state to the value it has renders nothing.
 */
describe("components sharing a store", () => {
  beforeEach(() => {
    const listeners = new Set<() => void>();
    let state = { workers: ["Ada"], hint: "" };
    (globalThis as any).officeStore = {
      subscribe(listener: () => void) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      get: () => state,
      set(patch: Partial<typeof state>) {
        state = { ...state, ...patch };
        listeners.forEach((listener) => listener());
      },
    };
    (globalThis as any).renders = { roster: 0, hint: 0 };
  });

  afterEach(() => {
    app.teardown();
    delete (globalThis as any).officeStore;
    delete (globalThis as any).renders;
  });

  it("re-renders only the components whose slice changed", async () => {
    app.mount({
      "src/components/Roster.html": `<aside>
        <script>
          globalThis.renders.roster++;
          const store = globalThis.officeStore;
          const [workers, setWorkers] = pp.state(() => store.get().workers);
          pp.effect(() => {
            const read = () => setWorkers(store.get().workers);
            read();
            return store.subscribe(read);
          }, []);
        </script>
        <p id="roster">{workers.join(", ")}</p>
      </aside>`,
      "src/components/HintBar.html": `<footer>
        <script>
          globalThis.renders.hint++;
          const store = globalThis.officeStore;
          const [hint, setHint] = pp.state(() => store.get().hint);
          pp.effect(() => {
            const read = () => setHint(store.get().hint);
            read();
            return store.subscribe(read);
          }, []);
        </script>
        <p id="hint">{hint}</p>
      </footer>`,
      "src/app/index.html": `<!-- import Roster from "@/components/Roster.html" -->
      <!-- import HintBar from "@/components/HintBar.html" -->
      <main>
        <script>const page = true;</script>
        <x-roster></x-roster>
        <x-hint-bar></x-hint-bar>
      </main>`,
    });
    await settle();

    const renders = (globalThis as any).renders;
    const store = (globalThis as any).officeStore;
    expect(document.getElementById("roster")!.textContent).toBe("Ada");
    const before = { ...renders };

    store.set({ hint: "E · hire a worker at desk 6" });
    await settle();
    expect(document.getElementById("hint")!.textContent).toBe("E · hire a worker at desk 6");
    expect(renders.hint).toBeGreaterThan(before.hint);
    expect(renders.roster).toBe(before.roster);

    const afterHint = { ...renders };
    store.set({ workers: ["Ada", "Linus"] });
    await settle();
    expect(document.getElementById("roster")!.textContent).toBe("Ada, Linus");
    expect(renders.roster).toBeGreaterThan(afterHint.roster);
    expect(renders.hint).toBe(afterHint.hint);
  });
});
