import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { claimChildren, closestBoundary, prepareNativeTree, stateOf } from "../ComponentBoundary.js";
import { EventManager } from "../EventManager.js";
import { setNodeOf, forgetNames } from "../ComponentTree.js";
import { site, stage } from "./fixtures/stage.js";

/** The root-owned bind filter Component wires in production. */
const rootOwned = (root: HTMLElement) => (element: HTMLElement) =>
  element === root ||
  (closestBoundary(element) === element
    ? element.parentElement !== null && closestBoundary(element.parentElement) === root
    : closestBoundary(element) === root);

/** Places `html` in `#root` as children the component `writer` wrote and `#root` was passed. */
function placeChildrenOf(writer: string, html: string): void {
  const holder = document.createElement("template");
  stage(holder.content, html);
  claimChildren(holder.content, writer);
  prepareNativeTree(holder.content, "root");
  document.getElementById("root")!.appendChild(holder.content);
}

/**
 * Makes `#root` the component `root`, placed under the component `writer`
 * whose scope is `scope`: the children it was passed were written there.
 */
function underWriter(root: HTMLElement, writer: string, scope: Record<string, any>): void {
  const above = { id: writer, parent: null, el: document.createElement("div"), destroyed: false, latestScope: scope, destroy() {} };
  setNodeOf(root, { id: "root", parent: above, el: root, destroyed: false, latestScope: {}, destroy() {} });
}

describe("EventManager", () => {
  beforeEach(() => {
    forgetNames();
    stage(document.body, "");
  });

  afterEach(() => {
    forgetNames();
    stage(document.body, "");
  });

  it("binds only root-owned handlers, removes inline attributes, and executes scope code", () => {
    stage(document.body, `
      <div id="root" ${site("root")}>
        <button id="local" onclick="{increment()}">Local</button>
        <div ${site("child")}>
          <button id="nested" onclick="{increment()}">Nested</button>
        </div>
      </div>
    `);

    const root = document.getElementById("root") as HTMLElement;
    const local = document.getElementById("local") as HTMLButtonElement;
    const nested = document.getElementById("nested") as HTMLButtonElement;
    const increment = vi.fn();
    const manager = new EventManager(root, () => ({ increment }), rootOwned(root));

    manager.bindEvents(new Set([root, local, nested]));

    expect(local.hasAttribute("onclick")).toBe(false);
    expect(nested.hasAttribute("onclick")).toBe(true);
    expect(stateOf(nested).events).toBeUndefined();

    local.click();

    expect(increment).toHaveBeenCalledTimes(1);
  });

  it("binds inert server handlers without creating a native inline handler", () => {
    stage(document.body, `<div ${site("root")}><button pp-onclick="{increment()}">Go</button></div>`);
    const root = document.body.firstElementChild as HTMLElement;
    const button = root.querySelector("button")!;
    const increment = vi.fn();
    expect(button.onclick).toBeNull();
    const manager = new EventManager(root, () => ({ increment }), rootOwned(root));
    manager.bindEvents(new Set([button]));
    expect(button.hasAttribute("pp-onclick")).toBe(false);
    expect(button.hasAttribute("onclick")).toBe(false);
    expect(EventManager.hasSameDirectBoundHandler(button, "pp-onclick", "{increment()}", null)).toBe(true);
    button.click();
    button.click();
    expect(increment).toHaveBeenCalledTimes(2);
  });

  it("runs a handler in the scope of the component above that wrote it", () => {
    stage(document.body, `<div id="root" ${site("root")}></div>`);
    placeChildrenOf("child", `<button id="action" onclick="{run()}">Run</button>`);

    const root = document.getElementById("root") as HTMLElement;
    const action = document.getElementById("action") as HTMLButtonElement;
    const fallbackRun = vi.fn();
    const liveRun = vi.fn();

    underWriter(document.getElementById("root") as HTMLElement, "child", { run: liveRun });

    const manager = new EventManager(root, () => ({ run: fallbackRun }), rootOwned(root));
    manager.bindEvents(new Set([action]));

    action.click();

    expect(liveRun).toHaveBeenCalledTimes(1);
    expect(fallbackRun).not.toHaveBeenCalled();
  });

  it("recognizes unchanged direct handlers without treating owner changes as equal", () => {
    stage(document.body, `<div id="root" ${site("root")}></div>`);
    placeChildrenOf("child", `<button id="action" onclick="{run()}">Run</button>`);

    const root = document.getElementById("root") as HTMLElement;
    const action = document.getElementById("action") as HTMLButtonElement;
    const manager = new EventManager(root, () => ({ run: vi.fn() }), rootOwned(root));

    manager.bindEvents(new Set([action]));

    expect(
      EventManager.hasSameDirectBoundHandler(
        action,
        "onclick",
        "{ run() }",
        "child",
      ),
    ).toBe(true);
    expect(
      EventManager.hasSameDirectBoundHandler(
        action,
        "onclick",
        "{run()}",
        "other-child",
      ),
    ).toBe(false);
  });

  it("does not use the direct-handler shortcut for remapped date inputs", () => {
    const input = document.createElement("input");
    input.type = "date";
    stateOf(input).events = new Map([["input", { code: "update()", owner: "", handler: () => {} }]]);

    expect(
      EventManager.hasSameDirectBoundHandler(
        input,
        "oninput",
        "{update()}",
        null,
      ),
    ).toBe(false);
  });

  it("binds explicit managed elements that live outside the root subtree", () => {
    stage(document.body, `
      <div id="root" ${site("root")}></div>
      <div id="portal-target">
        <button id="portal-action" onclick="{run()}">Run</button>
      </div>
    `);

    const root = document.getElementById("root") as HTMLElement;
    const portalTarget = document.getElementById("portal-target") as HTMLDivElement;
    const action = document.getElementById("portal-action") as HTMLButtonElement;
    const run = vi.fn();

    const manager = new EventManager(
      root,
      () => ({ run }),
      (element) => portalTarget.contains(element),
    );

    manager.bindEvents(new Set([action]));

    expect(action.hasAttribute("onclick")).toBe(false);

    action.click();

    expect(run).toHaveBeenCalledTimes(1);
  });

  it("reads current function values from a cached live scope shape", () => {
    stage(document.body, `<div id="root" ${site("root")}></div>`);
    placeChildrenOf("child", `<button id="action" onclick="{run()}">Run</button>`);

    const root = document.getElementById("root") as HTMLElement;
    const action = document.getElementById("action") as HTMLButtonElement;
    const firstRun = vi.fn();
    const secondRun = vi.fn();
    const liveScope = { run: firstRun };

    underWriter(document.getElementById("root") as HTMLElement, "child", liveScope);

    const manager = new EventManager(root, () => ({}), rootOwned(root));
    manager.bindEvents(new Set([action]));

    action.click();
    expect(firstRun).toHaveBeenCalledTimes(1);

    liveScope.run = secondRun;

    action.click();
    expect(secondRun).toHaveBeenCalledTimes(1);
  });

  it("does not redeclare event aliases that already exist in component scope", () => {
    stage(document.body, `
      <div id="root" ${site("root")}>
        <button id="action" onclick="{run(target, event.target)}">Run</button>
      </div>
    `);

    const root = document.getElementById("root") as HTMLElement;
    const action = document.getElementById("action") as HTMLButtonElement;
    const run = vi.fn();
    const portalTarget = document.createElement("div");
    const manager = new EventManager(root, () => ({
      target: portalTarget,
      run,
    }), rootOwned(root));

    manager.bindEvents(new Set([action]));
    action.click();

    expect(run).toHaveBeenCalledWith(portalTarget, action);
  });

  it("does not duplicate listeners when rebinding the same handler code", () => {
    stage(document.body, `
      <div id="root" ${site("root")}>
        <button id="action" onclick="{createHandler()}">Run</button>
      </div>
    `);

    const root = document.getElementById("root") as HTMLElement;
    const action = document.getElementById("action") as HTMLButtonElement;
    const returnedHandler = vi.fn();
    const createHandler = vi.fn(() => returnedHandler);
    const manager = new EventManager(root, () => ({ createHandler }), rootOwned(root));

    manager.bindEvents(new Set([action]));
    action.setAttribute("onclick", "{createHandler()}");
    manager.bindEvents(new Set([action]));

    action.click();

    expect(createHandler).toHaveBeenCalledTimes(1);
    expect(returnedHandler).toHaveBeenCalledTimes(1);
  });

  it("maps date-like oninput handlers to change and blur instead of native input", () => {
    stage(document.body, `
      <div id="root" ${site("root")}>
        <input id="date-control" type="date" oninput="{record(event.type)}">
        <input id="month-control" type="month" oninput="{record(event.type)}">
        <input id="time-control" type="time" oninput="{record(event.type)}">
        <input id="week-control" type="week" oninput="{record(event.type)}">
        <input id="datetime-control" type="datetime-local" oninput="{record(event.type)}">
      </div>
    `);

    const root = document.getElementById("root") as HTMLElement;
    const seenEvents: string[] = [];
    const manager = new EventManager(root, () => ({
      record: (eventType: string) => seenEvents.push(eventType),
    }), rootOwned(root));

    manager.bindEvents(
      new Set(Array.from(root.querySelectorAll("input")) as HTMLElement[]),
    );

    const controls = Array.from(
      root.querySelectorAll("input"),
    ) as HTMLInputElement[];

    controls.forEach((control) => {
      expect(control.hasAttribute("oninput")).toBe(false);

      control.dispatchEvent(new Event("input", { bubbles: true }));
      control.dispatchEvent(new Event("change", { bubbles: true }));
      control.dispatchEvent(new Event("blur", { bubbles: true }));
    });

    expect(seenEvents).toEqual([
      "change",
      "blur",
      "change",
      "blur",
      "change",
      "blur",
      "change",
      "blur",
      "change",
      "blur",
    ]);
  });

  it("logs handler execution failures instead of throwing", () => {
    stage(document.body, `
      <div id="root" ${site("root")}>
        <button id="action" onclick="{missingFunction()}">Run</button>
      </div>
    `);

    const root = document.getElementById("root") as HTMLElement;
    const action = document.getElementById("action") as HTMLButtonElement;
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const manager = new EventManager(root, () => ({}), rootOwned(root));

    manager.bindEvents(new Set([action]));
    action.click();

    expect(errorSpy).toHaveBeenCalled();
  });

  it("skips a handler whose element has left the document", () => {
    stage(document.body, `
      <div id="root" ${site("root")}>
        <dialog id="panel" onclose="{closed()}"></dialog>
      </div>
    `);

    const root = document.getElementById("root") as HTMLElement;
    const panel = document.getElementById("panel") as HTMLDialogElement;
    const closed = vi.fn();
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const manager = new EventManager(root, () => ({ closed }), rootOwned(root));

    manager.bindEvents(new Set([panel]));
    panel.dispatchEvent(new Event("close"));
    expect(closed).toHaveBeenCalledTimes(1);

    // A navigation replaces the body; the dialog's queued `close` arrives
    // after its component is gone.
    root.remove();
    panel.dispatchEvent(new Event("close"));

    expect(closed).toHaveBeenCalledTimes(1);
    expect(errorSpy).not.toHaveBeenCalled();
  });

});
