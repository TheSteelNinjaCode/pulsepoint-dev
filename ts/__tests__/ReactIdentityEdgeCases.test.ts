import { afterEach, describe, expect, it, vi } from "vitest";

import { Component } from "../Component.js";
import { boundaryIdOf, closestBoundary } from "../ComponentBoundary.js";

import { $, click, createAppHarness, settle } from "./fixtures/app-harness.js";
import { instanceNamed } from "./fixtures/components.js";

const app = createAppHarness();

/** The instance of the component that wrote `el`. */
const instanceOf = (el: Element) =>
  instanceNamed(boundaryIdOf(closestBoundary(el)!)!) as Component;

describe("React-style component identity edge cases", () => {
  afterEach(() => {
    app.teardown();
    vi.restoreAllMocks();
  });

  it("resets child state, effects, and DOM identity when its key changes", async () => {
    const cleanup = vi.fn();
    (window as any).__keyedResetCleanup = cleanup;

    app.mount({
      "src/components/KeyResetCounter.html": `<section>
        <script>
          const { playerId } = pp.props;
          const [score, setScore] = pp.state(0);

          pp.effect(() => {
            return () => window.__keyedResetCleanup(playerId);
          }, []);

          function increment() {
            setScore((value) => value + 1);
          }
        </script>

        <button id="keyed-score" onclick="increment()">{playerId}:{score}</button>
      </section>`,
      "src/app/index.html": `<!-- import KeyResetCounter from "@/components/KeyResetCounter.html" -->
        <div class="host">
          <script>
            const [players, setPlayers] = pp.state([{ id: "taylor" }]);

            function nextPlayer() {
              setPlayers([{ id: "sarah" }]);
            }
          </script>

          <button id="next-keyed-player" onclick="nextPlayer()">Next</button>

          <template pp-for="player in players">
            <x-key-reset-counter key="{player.id}" player-id="{player.id}"></x-key-reset-counter>
          </template>
        </div>`,
    });

    const component = instanceOf($(".host"));
    const score = () =>
      document.getElementById("keyed-score") as HTMLButtonElement;

    await settle();
    const taylorButton = score();
    const taylorElement = $("x-key-reset-counter");

    await click("#keyed-score");
    expect(score().textContent).toBe("taylor:1");

    await click("#next-keyed-player");

    expect(score()).not.toBe(taylorButton);
    expect($("x-key-reset-counter")).not.toBe(taylorElement);
    expect(score().textContent).toBe("sarah:0");
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(cleanup).toHaveBeenCalledWith("taylor");

    component.destroy();
    expect(cleanup).toHaveBeenCalledTimes(2);
    expect(cleanup).toHaveBeenLastCalledWith("sarah");
    delete (window as any).__keyedResetCleanup;
  });

  it("commits local and parent state updates triggered by one child click", async () => {
    app.mount({
      "src/components/ComposedUpdateChild.html": `<section>
        <script>
          const { onParentUpdate } = pp.props;
          const [childCount, setChildCount] = pp.state(0);

          function incrementBoth() {
            setChildCount((value) => value + 1);
            onParentUpdate();
          }
        </script>

        <button id="increment-composed-tree" onclick="incrementBoth()">{childCount}</button>
      </section>`,
      "src/app/index.html": `<!-- import ComposedUpdateChild from "@/components/ComposedUpdateChild.html" -->
        <div class="host">
          <script>
            const [parentCount, setParentCount] = pp.state(0);

            function incrementParent() {
              setParentCount((value) => value + 1);
            }
          </script>

          <output id="parent-count">{parentCount}</output>

          <x-composed-update-child on-parent-update="{incrementParent}"></x-composed-update-child>
        </div>`,
    });

    const component = instanceOf($(".host"));
    const childButton = $<HTMLButtonElement>("#increment-composed-tree");

    childButton.click();
    await settle();

    expect(childButton.textContent).toBe("1");
    expect(document.getElementById("parent-count")?.textContent).toBe("1");

    component.destroy();
  });

  it("resets keyed child state when the child moves to a different parent", async () => {
    const cleanup = vi.fn();
    (window as any).__movedChildCleanup = cleanup;

    app.mount({
      "src/components/ParentMoveCounter.html": `<section>
        <script>
          const { location } = pp.props;
          const [count, setCount] = pp.state(0);
          pp.effect(() => () => window.__movedChildCleanup(location), []);
          function increment() { setCount((value) => value + 1); }
        </script>
        <button id="moved-counter" onclick="increment()">{location}:{count}</button>
      </section>`,
      "src/app/index.html": `<!-- import ParentMoveCounter from "@/components/ParentMoveCounter.html" -->
        <div class="host">
          <script>
            const [left, setLeft] = pp.state([{ id: "counter", location: "left" }]);
            const [right, setRight] = pp.state([]);

            function moveRight() {
              setLeft([]);
              setRight([{ id: "counter", location: "right" }]);
            }
          </script>

          <button id="move-keyed-child" onclick="moveRight()">Move</button>

          <div id="left-parent">
            <template pp-for="entry in left">
              <x-parent-move-counter key="{entry.id}" location="{entry.location}"></x-parent-move-counter>
            </template>
          </div>

          <div id="right-parent">
            <template pp-for="entry in right">
              <x-parent-move-counter key="{entry.id}" location="{entry.location}"></x-parent-move-counter>
            </template>
          </div>
        </div>`,
    });

    const component = instanceOf($(".host"));
    const counter = () =>
      document.getElementById("moved-counter") as HTMLButtonElement;

    await settle();
    const leftCounter = counter();
    expect(document.getElementById("left-parent")?.contains(leftCounter)).toBe(true);
    await click("#moved-counter");
    expect(counter().textContent).toBe("left:1");

    await click("#move-keyed-child");

    expect(counter()).not.toBe(leftCounter);
    expect(document.getElementById("right-parent")?.contains(counter())).toBe(true);
    expect(counter().textContent).toBe("right:0");
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(cleanup).toHaveBeenCalledWith("left");

    component.destroy();
    expect(cleanup).toHaveBeenCalledTimes(2);
    expect(cleanup).toHaveBeenLastCalledWith("right");
    delete (window as any).__movedChildCleanup;
  });

  it("does not resurrect a child removed after it queues its own state update", async () => {
    const cleanup = vi.fn();
    (window as any).__queuedChildCleanup = cleanup;

    app.mount({
      "src/components/QueuedRemovalChild.html": `<section>
        <script>
          const { onRemove } = pp.props;
          const [count, setCount] = pp.state(0);

          pp.effect(() => () => window.__queuedChildCleanup(), []);

          function updateThenRemove() {
            setCount((value) => value + 1);
            onRemove();
          }
        </script>

        <button id="update-then-remove" onclick="updateThenRemove()">{count}</button>
      </section>`,
      "src/app/index.html": `<!-- import QueuedRemovalChild from "@/components/QueuedRemovalChild.html" -->
        <div class="host">
          <script>
            const [children, setChildren] = pp.state([{ id: "only" }]);

            function removeChild() {
              setChildren([]);
            }
          </script>

          <template pp-for="child in children">
            <x-queued-removal-child key="{child.id}" on-remove="{removeChild}"></x-queued-removal-child>
          </template>
        </div>`,
    });

    const component = instanceOf($(".host"));

    await settle();
    const childId = boundaryIdOf($("x-queued-removal-child"))!;
    const child = instanceNamed(childId);
    expect(child).toBeDefined();

    await click("#update-then-remove");
    await settle();

    expect(document.getElementById("update-then-remove")).toBeNull();
    expect($("x-queued-removal-child")).toBeNull();
    expect(instanceNamed(childId)).toBeUndefined();
    expect(child.destroyed).toBe(true);
    expect(cleanup).toHaveBeenCalledTimes(1);

    component.destroy();
    expect(cleanup).toHaveBeenCalledTimes(1);
    delete (window as any).__queuedChildCleanup;
  });

  it("runs cleanup functions returned by callback refs on replacement and unmount", async () => {
    const calls: string[] = [];
    (window as any).__callbackRefCalls = calls;

    app.mount({
      "src/app/index.html": `<div class="host">
        <script>
          const [alternate, setAlternate] = pp.state(false);

          const firstRef = pp.memo(() => (node) => {
            window.__callbackRefCalls.push(node ? "attach:first" : "null:first");
            if (!node) return;
            return () => window.__callbackRefCalls.push("cleanup:first");
          }, []);

          const secondRef = pp.memo(() => (node) => {
            window.__callbackRefCalls.push(node ? "attach:second" : "null:second");
            if (!node) return;
            return () => window.__callbackRefCalls.push("cleanup:second");
          }, []);

          const activeRef = alternate ? secondRef : firstRef;

          function replaceRef() {
            setAlternate(true);
          }
        </script>

        <button id="replace-callback-ref" onclick="replaceRef()">Replace</button>
        <div id="callback-ref-node" pp-ref="activeRef"></div>
      </div>`,
    });

    const component = instanceOf($(".host"));

    expect(calls).toEqual(["attach:first"]);

    await click("#replace-callback-ref");

    expect(calls).toEqual([
      "attach:first",
      "cleanup:first",
      "attach:second",
    ]);

    component.destroy();

    expect(calls).toEqual([
      "attach:first",
      "cleanup:first",
      "attach:second",
      "cleanup:second",
    ]);
    delete (window as any).__callbackRefCalls;
  });
});
