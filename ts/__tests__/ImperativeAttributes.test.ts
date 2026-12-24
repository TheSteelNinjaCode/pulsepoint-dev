import { afterEach, describe, expect, it } from "vitest";

import { createAppHarness } from "./fixtures/app-harness.js";

const app = createAppHarness();

const settle = async () => {
  for (let i = 0; i < 4; i++) await Promise.resolve();
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  for (let i = 0; i < 4; i++) await Promise.resolve();
};

/**
 * Attributes a library writes on an element the template renders — a WebGL
 * canvas's drawing-buffer size, a chart's data attributes — are not the
 * template's to remove. React leaves an attribute it never rendered alone;
 * a re-render here must too, or a three.js canvas collapses to 300×150 the
 * first time any state in its block changes.
 */
describe("attributes written outside the template", () => {
  afterEach(() => {
    delete (globalThis as any).__setNear;
    delete (globalThis as any).__setLocked;
    delete (globalThis as any).__setNote;
    delete (globalThis as any).__setItems;
    app.teardown();
  });

  const mount = async () => {
    app.mount({
      "src/app/index.html": `<section>
        <script>
          const canvas = pp.ref(null);
          const [near, setNear] = pp.state(null);
          const [locked, setLocked] = pp.state(true);
          pp.effect(() => {
            canvas.current.setAttribute("width", "1990");
            canvas.current.setAttribute("data-engine", "three");
            document.getElementById("bare").setAttribute("data-chart", "ready");
          }, []);
          globalThis.__setNear = setNear;
          globalThis.__setLocked = setLocked;
        </script>
        <canvas id="c" pp-ref="canvas" class="block"></canvas>
        <p id="hint" hidden="{near === null}">{near === null ? "" : "Desk " + near}</p>
        <button id="b" disabled="{locked}">walk</button>
        <div id="bare"></div>
      </section>`,
    });
    await settle();
  };

  it("keeps them across re-renders of the block", async () => {
    await mount();
    const canvas = document.getElementById("c") as HTMLCanvasElement;
    expect(canvas.getAttribute("width")).toBe("1990");

    (globalThis as any).__setNear(6);
    await settle();
    expect(document.getElementById("hint")!.textContent).toBe("Desk 6");
    expect(canvas.getAttribute("width")).toBe("1990");
    expect(canvas.getAttribute("data-engine")).toBe("three");
    expect(document.getElementById("bare")!.getAttribute("data-chart")).toBe("ready");

    (globalThis as any).__setNear(null);
    await settle();
    expect(canvas.getAttribute("width")).toBe("1990");
    expect(canvas.getAttribute("class")).toBe("block");
  });

  it("still removes an attribute the template stops rendering", async () => {
    await mount();
    const hint = document.getElementById("hint")!;
    const button = document.getElementById("b") as HTMLButtonElement;

    expect(hint.hasAttribute("hidden")).toBe(true);
    expect(button.hasAttribute("disabled")).toBe(true);

    (globalThis as any).__setNear(3);
    (globalThis as any).__setLocked(false);
    await settle();
    expect(hint.hasAttribute("hidden")).toBe(false);
    expect(button.hasAttribute("disabled")).toBe(false);

    (globalThis as any).__setNear(null);
    await settle();
    expect(hint.hasAttribute("hidden")).toBe(true);
  });

  it("keeps the children a library mounts into an empty ref'd element", async () => {
    app.mount({
      "src/app/index.html": `<section>
        <script>
          const host = pp.ref(null);
          const [note, setNote] = pp.state("");
          pp.effect(() => {
            const screen = document.createElement("div");
            screen.className = "xterm";
            screen.textContent = "PS> echo hi";
            host.current.append(screen);
          }, []);
          globalThis.__setNote = setNote;
        </script>
        <span id="note">{note}</span>
        <div id="host" pp-ref="host"></div>
        <ul id="plain">{note === "" ? "" : "x"}</ul>
      </section>`,
    });
    await settle();
    expect(document.querySelector("#host .xterm")).not.toBeNull();

    (globalThis as any).__setNote("finished its turn");
    await settle();
    expect(document.getElementById("note")!.textContent).toBe("finished its turn");
    expect(document.querySelector("#host .xterm")?.textContent).toBe("PS> echo hi");

    (globalThis as any).__setNote("");
    await settle();
    expect(document.querySelector("#host .xterm")).not.toBeNull();
  });

  it("still empties an element without a ref that the template renders empty", async () => {
    app.mount({
      "src/app/index.html": `<section>
        <script>
          const [items, setItems] = pp.state(["a"]);
          globalThis.__setItems = setItems;
        </script>
        <p id="list">{items.join(",")}</p>
      </section>`,
    });
    await settle();
    expect(document.getElementById("list")!.textContent).toBe("a");

    (globalThis as any).__setItems([]);
    await settle();
    expect(document.getElementById("list")!.textContent).toBe("");
  });
});
