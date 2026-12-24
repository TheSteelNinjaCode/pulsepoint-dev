import { afterEach, describe, expect, it, vi } from "vitest";

import { Component } from "../Component.js";
import { boundaryIdOf } from "../ComponentBoundary.js";
import { nodeOf } from "../ComponentTree.js";
import { $, $$, createAppHarness, settle } from "./fixtures/app-harness.js";
import {
  createProductTreeFiles,
  PRODUCT_TREE_BOUNDARY_COUNT,
  PRODUCT_TREE_CARD_COUNT,
  PRODUCT_TREE_EVENT_TARGET,
} from "./fixtures/product-tree.js";
import { instanceNamed } from "./fixtures/components.js";

// An inventory app of 3,000 component instances, written as an app is: one
// `.html` file per component (./fixtures/product-tree.js) and a page that
// renders 199 product cards in a keyed loop.

const app = createAppHarness();

const idOf = (el: Element) => boundaryIdOf(el)!;
const instanceOf = (el: Element) => instanceNamed(idOf(el)) as Component;
const squash = (el: Element) => (el.textContent ?? "").replace(/\s+/g, " ").trim();

/** Every element that is a component's tag. */
const componentElements = () =>
  $$("*").filter((el) => el.localName.startsWith("x-"));

/** Every mounted component, the page's included: the page's and each tag's. */
const registeredInstances = () =>
  new Set(
    [...$$("pulse-route-0"), ...componentElements()].map((el) => nodeOf(el)).filter(Boolean),
  );

const ofProduct = <T extends HTMLElement>(selector: string, index: number) =>
  $<T>(`${selector}[data-product-index="${index}"]`);

afterEach(() => {
  Component.resetPerfStats();
  Component.setPerfEnabled(false);
  delete (globalThis as any).__productTreeCleanup;
  app.teardown();
});

describe("Component performance behavior", () => {
  it("mounts an exact 3,000-component product tree with children-owner and leaf isolation", async () => {
    (globalThis as any).__productTreeCleanup = 0;

    const compileSpy = vi.spyOn(Component.prototype as unknown as { reportUnrendered: (source?: string) => void }, "reportUnrendered");
    app.mount(createProductTreeFiles());
    await settle();

    const cards = $$("article.product-card");
    const target = ofProduct<HTMLButtonElement>(".stock-control", PRODUCT_TREE_EVENT_TARGET);
    const neighbor = ofProduct<HTMLButtonElement>(".stock-control", PRODUCT_TREE_EVENT_TARGET + 1);
    const ownerToggle = ofProduct<HTMLButtonElement>(".action-toggle", PRODUCT_TREE_EVENT_TARGET);
    const neighborToggle = ofProduct<HTMLButtonElement>(
      ".action-toggle",
      PRODUCT_TREE_EVENT_TARGET + 1,
    );

    // 3,000 components, each one element and one instance. The page that
    // writes them is one instance more and no component's tag.
    const elements = componentElements();
    expect(elements).toHaveLength(PRODUCT_TREE_BOUNDARY_COUNT);
    expect(new Set(elements.map(idOf)).size).toBe(PRODUCT_TREE_BOUNDARY_COUNT);
    expect(elements.every((el) => instanceOf(el) instanceof Component)).toBe(true);
    expect(registeredInstances().size).toBe(PRODUCT_TREE_BOUNDARY_COUNT + 1);

    expect(cards).toHaveLength(PRODUCT_TREE_CARD_COUNT);
    expect(cards[PRODUCT_TREE_CARD_COUNT - 1]?.textContent).toContain(
      `Product ${PRODUCT_TREE_CARD_COUNT - 1}`,
    );
    expect(squash(ownerToggle)).toBe(`Actions ${PRODUCT_TREE_EVENT_TARGET}: closed`);

    // The stock leaf renders itself and nothing beside it.
    const targetBefore = target.textContent;
    const neighborBefore = neighbor.textContent;
    const cardTexts = () => cards.map(squash);
    const cardsBefore = cardTexts();
    target.click();
    await settle();

    expect(squash(target)).toBe(`Stock ${20 + PRODUCT_TREE_EVENT_TARGET + 1}`);
    expect(target.textContent).not.toBe(targetBefore);
    expect(neighbor.textContent).toBe(neighborBefore);
    expect(
      cardTexts().filter((cardText, index) => cardText !== cardsBefore[index]),
    ).toHaveLength(1);

    // The toggle is written by the actions component and placed by the action
    // surface: its click and its text are the actions component's.
    const cardsBeforeToggle = cardTexts();
    ownerToggle.click();
    await settle();

    expect(squash(ownerToggle)).toBe(`Actions ${PRODUCT_TREE_EVENT_TARGET}: open`);
    expect(squash(neighborToggle)).toBe(`Actions ${PRODUCT_TREE_EVENT_TARGET + 1}: closed`);
    expect(
      cardTexts().filter((cardText, index) => cardText !== cardsBeforeToggle[index]),
    ).toHaveLength(1);
    expect(ownerToggle.isConnected).toBe(true);
    expect(target.isConnected).toBe(true);

    const staticWrapper = instanceOf(
      cards[PRODUCT_TREE_EVENT_TARGET]!.querySelector("x-product-media")!,
    );
    const compilesBeforeForcedRender = compileSpy.mock.calls.length;
    staticWrapper.forceUpdate();
    // The wrapper compiled its markup when it mounted; rendering it again
    // compiles nothing.
    expect(compileSpy.mock.calls.length).toBe(compilesBeforeForcedRender);
    expect(target.textContent).not.toBe(targetBefore);

    const stockId = idOf(target.closest("x-product-stock")!);
    expect(instanceNamed(stockId)).toBeInstanceOf(Component);

    instanceOf($("x-app-shell")).destroy();
    expect((globalThis as any).__productTreeCleanup).toBe(1);
    expect(instanceNamed(stockId)).toBeUndefined();
    expect(app.console).toEqual([]);
  }, 30_000);
});
