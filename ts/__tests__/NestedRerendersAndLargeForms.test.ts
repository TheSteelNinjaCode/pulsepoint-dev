import { afterEach, describe, expect, it, vi } from "vitest";

import { Component } from "../Component.js";
import { boundaryIdOf, closestBoundary } from "../ComponentBoundary.js";

import { $, $$, createAppHarness, text } from "./fixtures/app-harness.js";
import { instanceNamed } from "./fixtures/components.js";

const app = createAppHarness();

const flushMicrotasks = async () => {
  await Promise.resolve();
};

const flushDeferredNativeInputRender = async () => {
  vi.advanceTimersByTime(90);
  vi.advanceTimersByTime(16);
  vi.runOnlyPendingTimers();
  await flushMicrotasks();
};

/** The id the runtime minted for the component `el` is rendered by. */
const idOf = (el: Element) => boundaryIdOf(closestBoundary(el)!)!;

/** The component `el` is rendered by. */
const instanceOf = (el: Element) => instanceNamed(idOf(el)) as Component;

afterEach(() => {
  try {
    app.teardown();
  } finally {
    Component.resetPerfStats();
    Component.setPerfEnabled(false);
  }
});

describe("Component performance behavior: nested components across parent rerenders", () => {
  it("keeps Maddex-style Slider keyboard updates, hidden inputs, and commit events stable", async () => {
    app.mount({
      "src/components/Slider.html": `
        <div class="slider-shell">
          <script>
            const {
              value,
              min,
              max,
              step,
              name,
              onValueChange,
              onValueCommit,
            } = pp.props;
            const sliderRootRef = pp.ref(null);
            const inputsHostRef = pp.ref(null);
            const thumbsHostRef = pp.ref(null);
            const onValueChangeRef = pp.ref(onValueChange);
            const onValueCommitRef = pp.ref(onValueCommit);

            const rootMin = Number(min || 0);
            const rootMax = Number(max || 100);
            const rootStep = Number(step || 1);

            function normalizeValues(rawValue) {
              if (Array.isArray(rawValue)) return rawValue.map(Number);
              if (typeof rawValue === "number") return [rawValue];
              if (typeof rawValue === "string" && rawValue.trim()) {
                try {
                  const parsed = JSON.parse(rawValue);
                  if (Array.isArray(parsed)) return parsed.map(Number);
                } catch {}

                const parsed = Number(rawValue);
                if (Number.isFinite(parsed)) return [parsed];
              }

              return [rootMin];
            }

            function clampValue(candidateValue) {
              const clamped = Math.min(rootMax, Math.max(rootMin, candidateValue));
              return Math.round((clamped - rootMin) / rootStep) * rootStep + rootMin;
            }

            function currentValues() {
              return normalizeValues(value);
            }

            function syncHiddenInputs(nextValues) {
              const host = inputsHostRef.current;
              if (!(host instanceof HTMLElement)) return;

              host.replaceChildren();

              nextValues.forEach((nextValue) => {
                const input = document.createElement("input");
                input.type = "hidden";
                input.name = name;
                input.value = String(nextValue);
                input.dataset.slot = "slider-input";
                host.appendChild(input);
              });
            }

            function syncThumbs(nextValues) {
              const host = thumbsHostRef.current;
              if (!(host instanceof HTMLElement)) return;

              while (host.children.length < nextValues.length) {
                const thumb = document.createElement("span");
                thumb.dataset.slot = "slider-thumb";
                thumb.setAttribute("role", "slider");
                host.appendChild(thumb);
              }

              while (host.children.length > nextValues.length) {
                host.lastElementChild?.remove();
              }

              Array.from(host.children).forEach((thumb, index) => {
                const valueAtIndex = nextValues[index];
                thumb.setAttribute("data-index", String(index));
                thumb.setAttribute("aria-valuemin", String(rootMin));
                thumb.setAttribute("aria-valuemax", String(rootMax));
                thumb.setAttribute("aria-valuenow", String(valueAtIndex));
                thumb.tabIndex = index === 0 ? 0 : -1;
              });
            }

            function syncDom() {
              const root = sliderRootRef.current;
              if (!(root instanceof HTMLElement)) return;

              const nextValues = currentValues();
              root.dataset.values = JSON.stringify(nextValues);
              syncHiddenInputs(nextValues);
              syncThumbs(nextValues);
            }

            function emitValueChange(nextValues, thumbIndex) {
              const root = sliderRootRef.current;
              if (!(root instanceof HTMLElement)) return;

              const detail = { value: nextValues, thumbIndex };
              if (typeof onValueChangeRef.current === "function") {
                onValueChangeRef.current(nextValues);
              }

              root.dispatchEvent(new CustomEvent("valuechange", { detail, bubbles: true }));
            }

            function emitValueCommit(nextValues, thumbIndex) {
              const root = sliderRootRef.current;
              if (!(root instanceof HTMLElement)) return;

              const detail = { value: nextValues, thumbIndex };
              if (typeof onValueCommitRef.current === "function") {
                onValueCommitRef.current(nextValues);
              }

              root.dispatchEvent(new CustomEvent("valuecommit", { detail, bubbles: true }));
            }

            function commitValue(candidateValue, thumbIndex, emitCommit = false) {
              const nextValues = [...currentValues()];
              nextValues[thumbIndex] = clampValue(candidateValue);

              emitValueChange(nextValues, thumbIndex);
              if (emitCommit) {
                emitValueCommit(nextValues, thumbIndex);
              }
            }

            pp.layoutEffect(() => {
              onValueChangeRef.current = onValueChange;
              onValueCommitRef.current = onValueCommit;
              syncDom();
            }, [JSON.stringify(value), name, onValueChange, onValueCommit]);

            pp.effect(() => {
              const root = sliderRootRef.current;
              if (!(root instanceof HTMLElement)) return;

              const onKeyDown = (event) => {
                const target = event.target instanceof Element
                  ? event.target.closest('[data-slot="slider-thumb"]')
                  : null;

                if (!(target instanceof HTMLElement) || target.closest('[data-slot="slider"]') !== root) {
                  return;
                }

                const thumbIndex = Number(target.getAttribute("data-index"));
                const currentValue = currentValues()[thumbIndex] ?? rootMin;

                if (event.key === "ArrowRight") {
                  event.preventDefault();
                  commitValue(currentValue + rootStep, thumbIndex, true);
                }

                if (event.key === "End") {
                  event.preventDefault();
                  commitValue(rootMax, thumbIndex, true);
                }
              };

              const onResize = () => {
                root.dataset.resized = "true";
              };

              root.addEventListener("keydown", onKeyDown);
              window.addEventListener("resize", onResize);

              return () => {
                root.removeEventListener("keydown", onKeyDown);
                window.removeEventListener("resize", onResize);
              };
            }, []);
          </script>

          <div id="slider-root" data-slot="slider" pp-ref="sliderRootRef">
            <div id="slider-inputs" pp-ref="inputsHostRef"></div>
            <div id="slider-thumbs" pp-ref="thumbsHostRef"></div>
          </div>
        </div>`,
      "src/app/index.html": `<!-- import Slider from "@/components/Slider.html" -->
        <div class="slider-controlled-host">
          <script>
            const [value, setValue] = pp.state([20]);
            const [committedValue, setCommittedValue] = pp.state([20]);

            function handleValueChange(nextValue) {
              setValue(nextValue);
            }

            function handleValueCommit(nextValue) {
              setCommittedValue(nextValue);
            }
          </script>

          <x-slider
            value="{value}"
            min="0"
            max="100"
            step="10"
            name="volume"
            on-value-change="{handleValueChange}"
            on-value-commit="{handleValueCommit}"
          ></x-slider>

          <span id="slider-preview">{value[0]}</span>
          <span id="slider-committed">{committedValue[0]}</span>
        </div>`,
    });

    const component = instanceOf($(".slider-controlled-host"));
    const root = $<HTMLDivElement>("#slider-root");
    const preview = $<HTMLSpanElement>("#slider-preview");
    const committed = $<HTMLSpanElement>("#slider-committed");
    const valueChanges: number[][] = [];
    const valueCommits: number[][] = [];

    root.addEventListener("valuechange", (event) => {
      valueChanges.push((event as CustomEvent<{ value: number[] }>).detail.value);
    });
    root.addEventListener("valuecommit", (event) => {
      valueCommits.push((event as CustomEvent<{ value: number[] }>).detail.value);
    });

    const thumb = () =>
      root.querySelector('[data-slot="slider-thumb"]') as HTMLElement;
    const hiddenInput = () =>
      root.querySelector('[data-slot="slider-input"]') as HTMLInputElement;

    await flushMicrotasks();

    expect(root.dataset.values).toBe("[20]");
    expect(thumb().getAttribute("aria-valuenow")).toBe("20");
    expect(hiddenInput().name).toBe("volume");
    expect(hiddenInput().value).toBe("20");

    thumb().dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
    );
    await flushMicrotasks();

    expect(preview.textContent).toBe("30");
    expect(committed.textContent).toBe("30");
    expect(root.dataset.values).toBe("[30]");
    expect(hiddenInput().value).toBe("30");
    expect(valueChanges).toEqual([[30]]);
    expect(valueCommits).toEqual([[30]]);

    thumb().dispatchEvent(
      new KeyboardEvent("keydown", { key: "End", bubbles: true }),
    );
    await flushMicrotasks();

    expect(preview.textContent).toBe("100");
    expect(committed.textContent).toBe("100");
    expect(root.dataset.values).toBe("[100]");
    expect(hiddenInput().value).toBe("100");

    component.destroy();

    delete root.dataset.resized;
    window.dispatchEvent(new Event("resize"));
    expect(root.dataset.resized).toBeUndefined();
  });

  it("preserves nested child state inside keyed real-component-style parent rerenders", async () => {
    app.mount({
      "src/components/PanelCounter.html": `
        <div>
          <script>
            const { dataVariant } = pp.props;
            const [count, setCount] = pp.state(0);

            function increment() {
              setCount((value) => value + 1);
            }
          </script>

          <button id="panel-counter-button" type="button" onclick="increment()">
            {dataVariant}:{count}
          </button>
        </div>`,
      "src/app/index.html": `<!-- import PanelCounter from "@/components/PanelCounter.html" -->
        <div class="panel-shell-host">
          <script>
            const [variant, setVariant] = pp.state("compact");
            const [tick, setTick] = pp.state(0);

            function toggleVariant() {
              setVariant((value) => value === "compact" ? "expanded" : "compact");
              setTick((value) => value + 1);
            }
          </script>

          <button id="toggle-panel-variant" onclick="toggleVariant()">
            Toggle variant
          </button>

          <article
            id="panel-shell"
            data-slot="panel-shell"
            data-variant="{variant}"
            data-tick="{tick}"
          >
            <x-panel-counter data-variant="{variant}"></x-panel-counter>
          </article>
        </div>`,
    });

    const component = instanceOf($(".panel-shell-host"));
    const toggleButton = $<HTMLButtonElement>("#toggle-panel-variant");
    const shell = $("#panel-shell");
    const counter = () => $<HTMLButtonElement>("#panel-counter-button");

    const initialCounter = counter();
    const initialBoundary = closestBoundary(initialCounter) as HTMLElement;

    expect(initialBoundary).toBe($("x-panel-counter"));
    expect(shell.dataset.variant).toBe("compact");
    expect(counter().textContent?.trim()).toBe("compact:0");

    counter().click();
    await flushMicrotasks();

    expect(counter().textContent?.trim()).toBe("compact:1");

    toggleButton.click();
    await flushMicrotasks();

    expect(shell.dataset.variant).toBe("expanded");
    expect(shell.dataset.tick).toBe("1");
    expect(counter()).toBe(initialCounter);
    expect(closestBoundary(counter())).toBe(initialBoundary);
    expect(counter().textContent?.trim()).toBe("expanded:1");

    counter().click();
    await flushMicrotasks();

    expect(counter().textContent?.trim()).toBe("expanded:2");

    component.destroy();
  });

  it("destroys disconnected nested components during parent rerenders", async () => {
    const cleanup = vi.fn();
    (window as any).__ppNestedCleanup = cleanup;

    app.mount({
      "src/components/NestedPruneChild.html": `
        <section>
          <script>
            const childId = pp.props.childId;

            pp.effect(() => {
              return () => window.__ppNestedCleanup();
            }, []);
          </script>

          <span data-child-id="{childId}">{childId}</span>
        </section>`,
      "src/app/index.html": `<!-- import NestedPruneChild from "@/components/NestedPruneChild.html" -->
        <div class="nested-prune-host">
          <script>
            const [items, setItems] = pp.state([{ id: "alpha" }]);

            function clearItems() {
              setItems([]);
            }
          </script>

          <button id="clear-nested-items" onclick="clearItems()">Clear</button>

          <template pp-for="item in items">
            <x-nested-prune-child key="{item.id}" child-id="{item.id}"></x-nested-prune-child>
          </template>
        </div>`,
    });

    const component = instanceOf($(".nested-prune-host"));
    await flushMicrotasks();

    const childId = boundaryIdOf($("x-nested-prune-child"))!;
    expect(text("x-nested-prune-child [data-child-id]")).toBe("alpha");
    expect(instanceNamed(childId)).toBeTruthy();
    expect(cleanup).not.toHaveBeenCalled();

    $("#clear-nested-items").click();
    await flushMicrotasks();

    expect($("x-nested-prune-child")).toBeNull();
    expect(instanceNamed(childId)).toBeUndefined();
    expect(cleanup).toHaveBeenCalledTimes(1);

    component.destroy();
    delete (window as any).__ppNestedCleanup;
  });

  it("refreshes loop-derived child props after keyed deletions", async () => {
    app.mount({
      "src/components/LoopDeleteChild.html": `
        <div>
          <script>
            const { post, setPosts } = pp.props;

            function removePost() {
              setPosts((current) => current.filter((item) => item.id !== post.id));
            }
          </script>

          <button type="button" onclick="removePost()">Trash {post.title}</button>
        </div>`,
      "src/app/index.html": `<!-- import LoopDeleteChild from "@/components/LoopDeleteChild.html" -->
        <div class="loop-delete-host">
          <script>
            const [posts, setPosts] = pp.state([
              { id: 1, title: "First" },
              { id: 2, title: "Second" },
              { id: 3, title: "Third" },
            ]);
          </script>

          <ul>
            <template pp-for="post in posts">
              <li key="{post.id}">
                <span data-post-title>{post.title}</span>
                <x-loop-delete-child post="{post}" set-posts="{setPosts}"></x-loop-delete-child>
              </li>
            </template>
          </ul>
        </div>`,
    });

    const component = instanceOf($(".loop-delete-host"));
    const titles = () =>
      $$("[data-post-title]").map((node) => node.textContent?.trim());
    const buttons = () => $$<HTMLButtonElement>("button");
    // The row reaches each child as a prop read from its loop row, never as
    // text baked on the child's element: the element carries no `post`, and
    // the prop the child holds is the row it sits in.
    const children = () => $$("x-loop-delete-child");
    const postProps = () =>
      children().map(
        (node) =>
          (instanceNamed(boundaryIdOf(node)!) as unknown as { props: Record<string, unknown> }).props
            .post as { id: number; title: string },
      );

    expect(titles()).toEqual(["First", "Second", "Third"]);
    expect(children()).toHaveLength(3);
    expect(children().every((node) => !node.hasAttribute("post"))).toBe(true);
    expect(postProps().map((post) => post.title)).toEqual(["First", "Second", "Third"]);

    buttons()[0]?.click();
    await flushMicrotasks();

    expect(titles()).toEqual(["Second", "Third"]);
    expect(children()).toHaveLength(2);
    expect(children().every((node) => !node.hasAttribute("post"))).toBe(true);
    expect(postProps().map((post) => post.title)).toEqual(["Second", "Third"]);
    expect(buttons()[0]?.textContent?.trim()).toBe("Trash Second");

    buttons()[0]?.click();
    await flushMicrotasks();

    expect(titles()).toEqual(["Third"]);
    expect(children()).toHaveLength(1);
    expect(children()[0]!.hasAttribute("post")).toBe(false);
    expect(postProps().map((post) => post.title)).toEqual(["Third"]);
    expect(buttons()[0]?.textContent?.trim()).toBe("Trash Third");

    component.destroy();
  });

  it("keeps props.children stable across parent rerenders", async () => {
    // Children a tag passes render at <slot />; what the component reads as
    // `pp.props.children` is `true`, on every render, and the children stay
    // the nodes they were.
    (globalThis as any).__childrenStabilitySnapshots = [];

    app.mount({
      "src/components/ChildrenStabilityCard.html": `
        <div>
          <script>
            const title = pp.props.title;
            const initialChildren = pp.props.children;
            const [count, setCount] = pp.state(0);
            globalThis.__childrenStabilitySnapshots.push({
              title,
              children: initialChildren,
              count,
            });

            function increment() {
              setCount((value) => value + 1);
            }
          </script>

          <slot />

          <button id="children-count" onclick="increment()">
            {title}:{count}
          </button>
        </div>`,
      "src/app/index.html": `<!-- import ChildrenStabilityCard from "@/components/ChildrenStabilityCard.html" -->
        <div class="children-stability-host">
          <script>
            const [label, setLabel] = pp.state("Initial");

            function rename() {
              setLabel("Updated");
            }
          </script>

          <button id="rename-child-content" onclick="rename()">Rename</button>

          <x-children-stability-card title="{label}">
            <strong data-slot="projected-child">Static child</strong>
          </x-children-stability-card>
        </div>`,
    });

    const component = instanceOf($(".children-stability-host"));
    const renameButton = $<HTMLButtonElement>("#rename-child-content");
    const countButton = () => $<HTMLButtonElement>("#children-count");
    const projected = () => $("x-children-stability-card [data-slot='projected-child']");
    const snapshots = () =>
      (globalThis as any).__childrenStabilitySnapshots as Array<{
        title: string;
        children: unknown;
        count: number;
      }>;

    const initialButton = countButton();
    const initialBoundary = closestBoundary(initialButton);
    const initialProjected = projected();

    expect(initialBoundary).toBe($("x-children-stability-card"));
    expect(countButton().textContent?.trim()).toBe("Initial:0");
    expect(snapshots()).toHaveLength(1);
    expect(snapshots()[0]?.children).toBe(true);
    expect(initialProjected.textContent).toBe("Static child");

    countButton().click();
    await flushMicrotasks();

    expect(countButton().textContent?.trim()).toBe("Initial:1");
    expect(snapshots()[1]?.children).toBe(true);
    expect(projected()).toBe(initialProjected);

    renameButton.click();
    await flushMicrotasks();

    expect(countButton()).toBe(initialButton);
    expect(closestBoundary(countButton())).toBe(initialBoundary);
    expect($("x-children-stability-card")).toBe(initialBoundary);
    expect(countButton().textContent?.trim()).toBe("Updated:1");
    expect(snapshots()[2]?.title).toBe("Updated");
    expect(snapshots()[2]?.count).toBe(1);
    expect(snapshots()[2]?.children).toBe(true);
    expect(snapshots().every((snapshot) => snapshot.children === true)).toBe(true);
    expect(projected()).toBe(initialProjected);
    expect(initialProjected.isConnected).toBe(true);
    expect(initialProjected.textContent).toBe("Static child");

    component.destroy();
    delete (globalThis as any).__childrenStabilitySnapshots;
  });
});

describe("Large reactive form scalability", () => {
  type DialogHarness = {
    component: Component;
    typedInput: HTMLInputElement;
    summary: () => string | undefined;
    renderCount: () => number;
    maxRenderMs: () => number;
    fieldCount: number;
  };

  const buildLargeDialog = (fieldCount: number): DialogHarness => {
    const fields = Array.from({ length: fieldCount }, (_, index) => index);

    Component.setPerfEnabled(true);
    Component.resetPerfStats();

    // A dialog that mixes controlled text/number inputs, checkboxes and selects
    // with a derived summary that re-reads form state on every render. This is
    // the worst case for typing latency: one keystroke dirties state that the
    // whole component depends on.
    app.mount({
      "src/app/index.html": `
        <div class="large-dialog">
          <script>
            const fields = ${JSON.stringify(fields)};
            const [form, setForm] = pp.state(() => {
              const seed = { focusField: "" };
              for (const index of fields) {
                seed["text_" + index] = "v" + index;
              }
              return seed;
            });

            function updateField(name, event) {
              setForm((current) => ({ ...current, [name]: event.target.value }));
            }
          </script>
          <form>
            <input
              id="dialog-focus-input"
              name="focusField"
              value="{form.focusField}"
              oninput="updateField('focusField', event)"
            >
            <output id="dialog-summary">{form.focusField}|{fields.length}</output>
            <div id="dialog-fields">
              <template pp-for="index in fields">
                <fieldset key="{index}">
                  <input
                    data-text-field="{index}"
                    value="{form['text_' + index]}"
                    oninput="updateField('text_' + index, event)"
                  >
                  <input data-number-field="{index}" type="number" value="{index}">
                  <input data-check-field="{index}" type="checkbox">
                  <select data-select-field="{index}">
                    <option value="a">a</option>
                    <option value="b">b</option>
                  </select>
                </fieldset>
              </template>
            </div>
          </form>
        </div>`,
    });

    const root = $(".large-dialog");
    const id = idOf(root);
    const component = instanceOf(root);

    return {
      component,
      typedInput: $<HTMLInputElement>("#dialog-focus-input"),
      summary: () => $("#dialog-summary")?.textContent?.trim(),
      renderCount: () => Component.getPerfStats()[id]?.renderCount ?? 0,
      maxRenderMs: () => Component.getPerfStats()[id]?.phases.total.maxMs ?? 0,
      fieldCount,
    };
  };

  it("renders a 400-field dialog and keeps every input mounted", () => {
    const harness = buildLargeDialog(400);

    try {
      expect($$("#dialog-fields fieldset").length).toBe(400);
      expect($$("#dialog-fields input").length).toBe(1200);
      expect($$("#dialog-fields select").length).toBe(400);
      expect(harness.typedInput.value).toBe("");
      expect(harness.summary()).toBe("|400");
    } finally {
      harness.component.destroy();
    }
  });

  it("keeps typing latency off the keystroke path for a large dialog", async () => {
    vi.useFakeTimers();
    const harness = buildLargeDialog(400);
    const input = harness.typedInput;
    const valueSetterSpy = vi.spyOn(input, "value", "set");

    try {
      input.focus();
      const phrase = "Beneficiary Name";
      const rendersBefore = harness.renderCount();

      // Type the whole phrase within a single frame. Each keystroke paints
      // natively but must NOT trigger its own render; the runtime coalesces the
      // burst into a single deferred render.
      for (let i = 1; i <= phrase.length; i++) {
        const next = phrase.slice(0, i);
        input.value = next;
        input.setSelectionRange(next.length, next.length);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }
      valueSetterSpy.mockClear();
      await flushMicrotasks();

      // No render committed yet: the keystroke path stayed cheap.
      expect(harness.renderCount()).toBe(rendersBefore);
      expect(input.value).toBe(phrase);

      // The frame commits exactly one render for the whole burst.
      await flushDeferredNativeInputRender();

      expect(harness.renderCount()).toBe(rendersBefore + 1);
      expect(input.value).toBe(phrase);
      expect(input.selectionStart).toBe(phrase.length);
      expect(input.selectionEnd).toBe(phrase.length);
      // The runtime never overwrote the focused input's live value.
      expect(valueSetterSpy).not.toHaveBeenCalled();
      // Derived UI is live, not frozen.
      expect(harness.summary()).toBe(`${phrase}|400`);
    } finally {
      valueSetterSpy.mockRestore();
      harness.component.destroy();
      vi.useRealTimers();
    }
  });

  it("updates derived UI live on every frame while typing continuously", async () => {
    vi.useFakeTimers();
    const harness = buildLargeDialog(300);
    const input = harness.typedInput;
    const valueSetterSpy = vi.spyOn(input, "value", "set");

    try {
      input.focus();
      const phrase = "abcdef";
      let expectedRenders = harness.renderCount();

      // One keystroke per frame mimics real typing. The derived summary must
      // reflect the latest character after each frame (no 90ms freeze, no jump
      // to the final character once typing stops).
      for (let i = 1; i <= phrase.length; i++) {
        const next = phrase.slice(0, i);
        input.value = next;
        input.setSelectionRange(next.length, next.length);
        valueSetterSpy.mockClear();
        input.dispatchEvent(new Event("input", { bubbles: true }));
        await flushDeferredNativeInputRender();

        expectedRenders += 1;
        expect(input.value).toBe(next);
        expect(harness.summary()).toBe(`${next}|300`);
        expect(harness.renderCount()).toBe(expectedRenders);
        // The runtime never overwrote the focused input's live value.
        expect(valueSetterSpy).not.toHaveBeenCalled();
      }
    } finally {
      valueSetterSpy.mockRestore();
      harness.component.destroy();
      vi.useRealTimers();
    }
  });

  it("scales render cost sub-linearly per keystroke across dialog sizes", async () => {
    vi.useFakeTimers();

    const rendersPerKeystroke = async (fieldCount: number): Promise<number> => {
      const harness = buildLargeDialog(fieldCount);
      const input = harness.typedInput;
      try {
        input.focus();
        const before = harness.renderCount();
        input.value = "x";
        input.setSelectionRange(1, 1);
        input.dispatchEvent(new Event("input", { bubbles: true }));
        await flushDeferredNativeInputRender();
        return harness.renderCount() - before;
      } finally {
        harness.component.destroy();
        // One page per size: the next dialog mounts on a clean document.
        app.teardown();
      }
    };

    try {
      // Regardless of dialog size, a single keystroke produces exactly one
      // render (after the frame) rather than one render per field.
      expect(await rendersPerKeystroke(100)).toBe(1);
      expect(await rendersPerKeystroke(400)).toBe(1);
      expect(await rendersPerKeystroke(800)).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("refreshes the children of a component written inside a loop", async () => {
    // An imported component (<x-copy-btn>) used inside pp-for, whose children
    // read the row ({item.copyLabel}). The parent's render does not reach into
    // the component, so unless the children it was handed are refreshed the
    // label would freeze on its first render and never toggle.
    app.mount({
      "src/components/CopyBtn.html": `<button type="button"><slot /></button>`,
      "src/app/index.html": `<!-- import CopyBtn from "@/components/CopyBtn.html" -->
        <section class="copy-toggle-page">
          <script>
            const [copiedTokens, setCopiedTokens] = pp.state({});
            const items = [{ id: "host", value: "h" }];
            const buildItems = () =>
              items.map((it) => ({
                ...it,
                token: "row:" + it.id,
                copyLabel: copiedTokens["row:" + it.id] ? "Copied!" : "Copy",
              }));
            const visibleItems = buildItems();
            function copyItem(item) {
              setCopiedTokens({ [item.token]: true });
            }
          </script>
          <template pp-for="item in visibleItems">
            <div key="{item.id}" onclick="copyItem(item)">
              <x-copy-btn>{item.copyLabel}</x-copy-btn>
            </div>
          </template>
        </section>`,
    });

    const component = instanceOf($(".copy-toggle-page"));

    const button = $<HTMLButtonElement>("button");
    expect(text("button")).toBe("Copy");

    button.click();
    await flushMicrotasks();

    expect(app.console.filter((line) => line.startsWith("error: "))).toEqual([]);
    expect(text("button")).toBe("Copied!");

    component.destroy();
  });
});
