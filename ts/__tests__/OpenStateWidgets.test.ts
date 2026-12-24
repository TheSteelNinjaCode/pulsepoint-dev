import { afterEach, describe, expect, it, vi } from "vitest";

import { $, createAppHarness, settle } from "./fixtures/app-harness.js";

// Widget shells in the style of the Maddex component library: a component
// that normalizes the props it is handed, keeps its own open/value state when
// it is not controlled, and wires the rest imperatively through refs and
// custom events. Each is written as an app writes it: a page and the
// components it imports.

const flushMicrotasks = async () => {
  await Promise.resolve();
};

const app = createAppHarness();

afterEach(() => app.teardown());

describe("dialog open state", () => {
  it("treats string None dialog props as uncontrolled state", async () => {
    app.mount({
      "src/components/DialogShell.html": `<div>
        <script>
          const normalizeControlledValue = (value) => {
            if (value == null) return undefined;
            if (typeof value !== "string") return value;

            const normalized = value.trim().toLowerCase();
            if (
              normalized === "" ||
              normalized === "none" ||
              normalized === "null" ||
              normalized === "undefined"
            ) {
              return undefined;
            }

            return value;
          };

          const { isOpen: rawIsOpen, onOpenChange } = pp.props;
          const controlledIsOpen = normalizeControlledValue(rawIsOpen);
          const isControlled = controlledIsOpen !== undefined;
          const parseBool = (value) =>
            value === true || (typeof value === "string" && value.trim().toLowerCase() === "true");
          const [internalOpen, setInternalOpen] = pp.state(false);
          const open = isControlled ? parseBool(controlledIsOpen) : internalOpen;
          const rootRef = pp.ref(null);
          const dialogId = "test-dialog";

          function updateOpen(nextOpen) {
            if (isControlled) {
              if (typeof onOpenChange === "function") {
                onOpenChange(nextOpen);
              }
            } else {
              setInternalOpen(nextOpen);
            }
          }

          pp.effect(() => {
            const el = rootRef.current;
            if (!el) return;

            const onOpen = (event) => {
              event.stopPropagation();
              updateOpen(true);
            };

            const onClose = (event) => {
              event.stopPropagation();
              updateOpen(false);
            };

            el.addEventListener("dialog-open:" + dialogId, onOpen);
            el.addEventListener("dialog-close:" + dialogId, onClose);

            return () => {
              el.removeEventListener("dialog-open:" + dialogId, onOpen);
              el.removeEventListener("dialog-close:" + dialogId, onClose);
            };
          }, []);
        </script>

        <div data-slot="dialog" data-state="{open ? 'open' : 'closed'}" pp-ref="rootRef"></div>
      </div>`,
      "src/app/index.html": `<!-- import DialogShell from "@/components/DialogShell.html" -->
      <main><x-dialog-shell is-open="None" on-open-change="None"></x-dialog-shell></main>`,
    });
    await settle();

    const dialogRoot = $<HTMLDivElement>("[data-slot='dialog']");

    expect(dialogRoot.getAttribute("data-state")).toBe("closed");

    dialogRoot.dispatchEvent(
      new CustomEvent("dialog-open:test-dialog", { bubbles: true }),
    );
    await settle();

    expect(dialogRoot.getAttribute("data-state")).toBe("open");

    dialogRoot.dispatchEvent(
      new CustomEvent("dialog-close:test-dialog", { bubbles: true }),
    );
    await settle();

    expect(dialogRoot.getAttribute("data-state")).toBe("closed");
  });

  it("allows prop-open dialogs without onOpenChange to close locally until the prop changes again", async () => {
    app.mount({
      "src/components/DialogShell.html": `<div>
          <script>
            const { open = null, defaultOpen = false, onOpenChange = null } = pp.props;

            function dialogToBool(value, fallback = false) {
              if (value === null || value === undefined || value === "") {
                return fallback;
              }

              if (typeof value === "boolean") {
                return value;
              }

              if (typeof value === "number") {
                return value !== 0;
              }

              if (typeof value === "string") {
                const normalized = value.trim().toLowerCase();

                if (["false", "0", "off", "no"].includes(normalized)) {
                  return false;
                }

                if (["true", "1", "on", "yes"].includes(normalized)) {
                  return true;
                }
              }

              return Boolean(value);
            }

            const hasOpenProp = open !== null && open !== undefined && open !== "";
            const hasOpenChangeHandler = typeof onOpenChange === "function";
            const [fallbackOpen, setFallbackOpen] = pp.state(
              hasOpenProp ? dialogToBool(open, false) : dialogToBool(defaultOpen, false),
            );
            const resolvedOpen =
              hasOpenProp && hasOpenChangeHandler ? dialogToBool(open, false) : fallbackOpen;

            function requestDialogState(nextOpen) {
              if (hasOpenChangeHandler) {
                onOpenChange(nextOpen);
                if (hasOpenProp) {
                  return;
                }
              }

              setFallbackOpen(nextOpen);
            }

            pp.layoutEffect(() => {
              if (!hasOpenProp || hasOpenChangeHandler) {
                return;
              }

              const nextOpen = dialogToBool(open, false);
              setFallbackOpen((currentOpen) =>
                currentOpen === nextOpen ? currentOpen : nextOpen,
              );
            }, [open, hasOpenProp, hasOpenChangeHandler]);
          </script>

          <div id="dialog-state">{resolvedOpen ? "open" : "closed"}</div>
          <button id="dialog-close" onclick="requestDialogState(false)">Close</button>
        </div>`,
      "src/app/index.html": `<!-- import DialogShell from "@/components/DialogShell.html" -->
      <div>
        <script>
          const [isOpen, setIsOpen] = pp.state(true);

          function forceClosed() {
            setIsOpen(false);
          }

          function forceOpen() {
            setIsOpen(true);
          }
        </script>

        <x-dialog-shell open="{isOpen}"></x-dialog-shell>

        <button id="force-dialog-closed" onclick="forceClosed()">Force Closed</button>
        <button id="force-dialog-open" onclick="forceOpen()">Force Open</button>
      </div>`,
    });
    await settle();

    const state = () => document.getElementById("dialog-state") as HTMLDivElement;
    const closeButton = document.getElementById("dialog-close") as HTMLButtonElement;
    const forceClosed = document.getElementById("force-dialog-closed") as HTMLButtonElement;
    const forceOpen = document.getElementById("force-dialog-open") as HTMLButtonElement;

    expect(state().textContent).toBe("open");

    closeButton.click();
    await settle();

    expect(state().textContent).toBe("closed");

    forceClosed.click();
    await settle();

    expect(state().textContent).toBe("closed");

    forceOpen.click();
    await settle();

    expect(state().textContent).toBe("open");
  });
});

describe("Maddex-style collection widgets", () => {
  it("keeps Maddex-style toggle group delegation stable across rerenders", async () => {
    app.mount({
      "src/components/ToggleGroup.html": `<div>
        <script>
          const rootRef = pp.ref(null);
          const [selectedValue, setSelectedValue] = pp.state(pp.props.defaultValue || "");
          const [tick, setTick] = pp.state(0);

          function getItems() {
            const root = rootRef.current;
            if (!root) return [];

            return Array.from(root.querySelectorAll('[data-slot="toggle-group-item"]')).filter(
              (item) => item instanceof HTMLButtonElement && item.closest('[data-slot="toggle-group"]') === root,
            );
          }

          function syncDom() {
            const root = rootRef.current;
            if (!(root instanceof HTMLElement)) return;

            root.dataset.ppHydrated = "true";

            const enabledItems = getItems().filter((item) => item.getAttribute("data-disabled") !== "true");
            const focusableValue =
              enabledItems.find((item) => item.getAttribute("data-value") === selectedValue)?.getAttribute("data-value") ||
              enabledItems[0]?.getAttribute("data-value");

            for (const item of getItems()) {
              const value = item.getAttribute("data-value");
              const pressed = value === selectedValue;

              item.dataset.state = pressed ? "on" : "off";
              item.setAttribute("aria-pressed", pressed ? "true" : "false");
              item.tabIndex = value === focusableValue ? 0 : -1;
            }
          }

          function commitValue(nextValue) {
            if (!nextValue || nextValue === selectedValue) return;

            setSelectedValue(nextValue);
            rootRef.current?.dispatchEvent(
              new CustomEvent("valuechange", {
                detail: { value: nextValue },
                bubbles: true,
              }),
            );
          }

          function moveFocus(currentItem, direction) {
            const enabledItems = getItems().filter((item) => item.getAttribute("data-disabled") !== "true");
            const currentIndex = enabledItems.indexOf(currentItem);
            const nextIndex = (currentIndex + direction + enabledItems.length) % enabledItems.length;
            enabledItems[nextIndex]?.focus();
          }

          function forceRerender() {
            setTick((value) => value + 1);
          }

          pp.layoutEffect(() => {
            syncDom();
          }, [selectedValue, tick]);

          pp.effect(() => {
            const root = rootRef.current;
            if (!(root instanceof HTMLElement)) return;

            const onClick = (event) => {
              const target = event.target instanceof Element
                ? event.target.closest('[data-slot="toggle-group-item"]')
                : null;

              if (!(target instanceof HTMLButtonElement) || target.closest('[data-slot="toggle-group"]') !== root) return;

              event.preventDefault();
              commitValue(target.getAttribute("data-value"));
            };

            const onKeyDown = (event) => {
              const target = event.target instanceof Element
                ? event.target.closest('[data-slot="toggle-group-item"]')
                : null;

              if (!(target instanceof HTMLButtonElement) || target.closest('[data-slot="toggle-group"]') !== root) return;

              if (event.key === "ArrowRight") {
                event.preventDefault();
                moveFocus(target, 1);
                return;
              }

              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                commitValue(target.getAttribute("data-value"));
              }
            };

            root.addEventListener("click", onClick);
            root.addEventListener("keydown", onKeyDown);

            return () => {
              root.removeEventListener("click", onClick);
              root.removeEventListener("keydown", onKeyDown);
            };
          }, [selectedValue]);
        </script>

        <div id="toggle-group-root" data-slot="toggle-group" pp-ref="rootRef">
          <button id="toggle-bold" data-slot="toggle-group-item" data-value="bold">Bold</button>
          <button id="toggle-italic" data-slot="toggle-group-item" data-value="italic">Italic</button>
          <button id="toggle-underline" data-slot="toggle-group-item" data-value="underline">Underline</button>
        </div>
        <button id="toggle-force-rerender" onclick="forceRerender()">{tick}</button>
      </div>`,
      "src/app/index.html": `<!-- import ToggleGroup from "@/components/ToggleGroup.html" -->
      <main><x-toggle-group default-value="bold"></x-toggle-group></main>`,
    });
    await settle();

    const group = document.getElementById("toggle-group-root") as HTMLDivElement;
    const bold = document.getElementById("toggle-bold") as HTMLButtonElement;
    const italic = document.getElementById("toggle-italic") as HTMLButtonElement;
    const underline = document.getElementById("toggle-underline") as HTMLButtonElement;
    const rerenderButton = document.getElementById(
      "toggle-force-rerender",
    ) as HTMLButtonElement;
    const valueChanges: string[] = [];

    group.addEventListener("valuechange", (event) => {
      valueChanges.push((event as CustomEvent<{ value: string }>).detail.value);
    });
    await settle();

    expect(bold.dataset.state).toBe("on");
    expect(italic.dataset.state).toBe("off");
    expect(bold.tabIndex).toBe(0);

    italic.click();
    await settle();

    expect(valueChanges).toEqual(["italic"]);
    expect(italic.dataset.state).toBe("on");
    expect(bold.dataset.state).toBe("off");

    rerenderButton.click();
    await settle();

    italic.focus();
    italic.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
    );

    expect(document.activeElement).toBe(underline);

    underline.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
    await settle();

    expect(valueChanges).toEqual(["italic", "underline"]);
    expect(underline.dataset.state).toBe("on");
    expect(italic.dataset.state).toBe("off");

  });

  it("preserves Maddex-style data table keyed rows and selection across sorting and filtering", async () => {
    app.mount({
      "src/app/index.html": `<div>
        <script>
          const [rows] = pp.state([
            { id: "driver-beta", name: "Beta Driver", status: "inactive" },
            { id: "driver-alpha", name: "Alpha Driver", status: "active" },
            { id: "driver-gamma", name: "Gamma Driver", status: "active" },
          ]);
          const [selectedRowIds, setSelectedRowIds] = pp.state(["driver-beta"]);
          const [sortAsc, setSortAsc] = pp.state(true);
          const [activeOnly, setActiveOnly] = pp.state(false);

          function getVisibleRows() {
            const filteredRows = activeOnly
              ? rows.filter((row) => row.status === "active")
              : rows;

            return [...filteredRows].sort((left, right) => {
              const order = left.name.localeCompare(right.name);
              return sortAsc ? order : -order;
            });
          }

          function isRowSelected(rowId) {
            return selectedRowIds.includes(rowId);
          }

          function toggleRow(rowId) {
            setSelectedRowIds((currentSelection) => {
              if (currentSelection.includes(rowId)) {
                return currentSelection.filter((entry) => entry !== rowId);
              }

              return [...currentSelection, rowId];
            });
          }

          function selectedVisibleCount() {
            return getVisibleRows().filter((row) => isRowSelected(row.id)).length;
          }

          function toggleSort() {
            setSortAsc((value) => !value);
          }

          function toggleActiveFilter() {
            setActiveOnly((value) => !value);
          }
        </script>

        <button id="datatable-sort" onclick="toggleSort()">Sort</button>
        <button id="datatable-filter" onclick="toggleActiveFilter()">Filter</button>
        <p id="datatable-summary">{selectedVisibleCount()} of {getVisibleRows().length} row(s) selected.</p>

        <table>
          <tbody id="datatable-body" data-slot="table-body">
            <template pp-for="row in getVisibleRows()">
              <tr
                key="{row.id}"
                data-slot="table-row"
                data-row-id="{row.id}"
                data-state="{isRowSelected(row.id) ? 'selected' : 'unchecked'}"
              >
                <td>
                  <button
                    type="button"
                    data-table-select-row="{row.id}"
                    aria-pressed="{isRowSelected(row.id) ? 'true' : 'false'}"
                    onclick="toggleRow(row.id)"
                  >
                    Select {row.name}
                  </button>
                </td>
                <td class="datatable-name">{row.name}</td>
                <td>{row.status}</td>
              </tr>
            </template>
          </tbody>
        </table>
      </div>`,
    });
    await settle();

    const body = document.getElementById("datatable-body") as HTMLTableSectionElement;
    const sortButton = document.getElementById("datatable-sort") as HTMLButtonElement;
    const filterButton = document.getElementById("datatable-filter") as HTMLButtonElement;
    const summary = () => document.getElementById("datatable-summary") as HTMLParagraphElement;
    const rows = () =>
      Array.from(body.querySelectorAll("[data-row-id]")) as HTMLTableRowElement[];
    const rowIds = () => rows().map((row) => row.getAttribute("data-row-id"));

    expect(rowIds()).toEqual(["driver-alpha", "driver-beta", "driver-gamma"]);
    expect(summary().textContent).toBe("1 of 3 row(s) selected.");

    const betaRow = body.querySelector("[data-row-id='driver-beta']") as HTMLTableRowElement;
    expect(betaRow.dataset.state).toBe("selected");

    sortButton.click();
    await settle();

    expect(rowIds()).toEqual(["driver-gamma", "driver-beta", "driver-alpha"]);
    expect(body.querySelector("[data-row-id='driver-beta']")).toBe(betaRow);
    expect(betaRow.dataset.state).toBe("selected");

    const gammaSelect = body.querySelector(
      "[data-table-select-row='driver-gamma']",
    ) as HTMLButtonElement;
    gammaSelect.click();
    await settle();

    expect(summary().textContent).toBe("2 of 3 row(s) selected.");
    expect(
      (body.querySelector("[data-row-id='driver-gamma']") as HTMLTableRowElement)
        .dataset.state,
    ).toBe("selected");

    filterButton.click();
    await settle();

    expect(rowIds()).toEqual(["driver-gamma", "driver-alpha"]);
    expect(summary().textContent).toBe("1 of 2 row(s) selected.");
    expect(document.body.contains(betaRow)).toBe(false);
  });

  it("keeps Maddex-style controlled select value, hidden input, and item UI in sync", async () => {
    app.mount({
      "src/components/SelectShell.html": `<div>
          <script>
            const { value, onValueChange } = pp.props;
            const selectRef = pp.ref(null);

            function normalizeValue(rawValue) {
              if (rawValue === undefined || rawValue === null || rawValue === "") {
                return null;
              }

              return String(rawValue);
            }

            function getItems() {
              const root = selectRef.current;
              if (!root) return [];

              return Array.from(root.querySelectorAll('[data-slot="select-item"]'));
            }

            function findItem(nextValue) {
              return getItems().find(
                (item) => item.getAttribute("data-value") === String(nextValue),
              );
            }

            function syncSelectionUI() {
              const root = selectRef.current;
              if (!(root instanceof HTMLElement)) return;

              const currentValue = normalizeValue(value);
              const hidden = root.querySelector('[data-slot="select-hidden"]');
              const valueElement = root.querySelector('[data-slot="select-value"]');
              const selectedItem = findItem(currentValue);

              root.dataset.value = currentValue || "";

              if (hidden instanceof HTMLInputElement) {
                hidden.value = currentValue || "";
              }

              if (valueElement) {
                valueElement.textContent =
                  selectedItem?.textContent?.trim() ||
                  valueElement.getAttribute("data-placeholder") ||
                  "";
              }

              getItems().forEach((item) => {
                const isSelected =
                  currentValue !== null &&
                  item.getAttribute("data-value") === currentValue;

                item.setAttribute("aria-selected", isSelected ? "true" : "false");
                item.setAttribute("data-selected", isSelected ? "true" : "false");
              });
            }

            function writeValue(nextValue) {
              if (typeof onValueChange === "function") {
                onValueChange(normalizeValue(nextValue));
              }
            }

            pp.layoutEffect(() => {
              syncSelectionUI();
            }, [value]);

            pp.effect(() => {
              const root = selectRef.current;
              if (!(root instanceof HTMLElement)) return;

              const onClick = (event) => {
                const item = event.target instanceof Element
                  ? event.target.closest('[data-slot="select-item"]')
                  : null;

                if (!(item instanceof HTMLElement) || !root.contains(item)) {
                  return;
                }

                event.preventDefault();
                writeValue(item.getAttribute("data-value"));
              };

              root.addEventListener("click", onClick);

              return () => {
                root.removeEventListener("click", onClick);
              };
            }, [onValueChange]);
          </script>

          <div id="controlled-select-root" data-slot="select" pp-ref="selectRef">
            <input id="controlled-select-hidden" data-slot="select-hidden" type="hidden" name="fruit">
            <button id="controlled-select-trigger" type="button">
              <span id="controlled-select-value" data-slot="select-value" data-placeholder="Pick fruit"></span>
            </button>
            <div data-slot="select-content">
              <button type="button" data-slot="select-item" data-value="apple">Apple</button>
              <button type="button" data-slot="select-item" data-value="pear">Pear</button>
              <button type="button" data-slot="select-item" data-value="mango">Mango</button>
            </div>
          </div>
        </div>`,
      "src/app/index.html": `<!-- import SelectShell from "@/components/SelectShell.html" -->
      <div>
        <script>
          const [selectedFruit, setSelectedFruit] = pp.state("pear");

          function resetFruit() {
            setSelectedFruit("apple");
          }
        </script>

        <x-select-shell value="{selectedFruit}" on-value-change="{setSelectedFruit}"></x-select-shell>

        <button id="controlled-select-reset" onclick="resetFruit()">Reset</button>
        <span id="controlled-select-preview">{selectedFruit}</span>
      </div>`,
    });
    await settle();

    const root = document.getElementById("controlled-select-root") as HTMLDivElement;
    const hidden = document.getElementById(
      "controlled-select-hidden",
    ) as HTMLInputElement;
    const value = document.getElementById(
      "controlled-select-value",
    ) as HTMLSpanElement;
    const preview = document.getElementById(
      "controlled-select-preview",
    ) as HTMLSpanElement;
    const mango = root.querySelector(
      '[data-slot="select-item"][data-value="mango"]',
    ) as HTMLButtonElement;
    const reset = document.getElementById(
      "controlled-select-reset",
    ) as HTMLButtonElement;
    const selectedItems = () =>
      Array.from(root.querySelectorAll('[data-selected="true"]')).map(
        (item) => item.getAttribute("data-value"),
      );

    expect(root.dataset.value).toBe("pear");
    expect(hidden.value).toBe("pear");
    expect(value.textContent).toBe("Pear");
    expect(preview.textContent).toBe("pear");
    expect(selectedItems()).toEqual(["pear"]);

    mango.click();
    await settle();

    expect(root.dataset.value).toBe("mango");
    expect(hidden.value).toBe("mango");
    expect(value.textContent).toBe("Mango");
    expect(preview.textContent).toBe("mango");
    expect(selectedItems()).toEqual(["mango"]);

    reset.click();
    await settle();

    expect(root.dataset.value).toBe("apple");
    expect(hidden.value).toBe("apple");
    expect(value.textContent).toBe("Apple");
    expect(preview.textContent).toBe("apple");
    expect(selectedItems()).toEqual(["apple"]);
  });
});

describe("accordion value state", () => {
  it("treats string None accordion props as uncontrolled state in single mode and syncs descendants", async () => {
    app.mount({
      "src/components/AccordionTriggerOne.html": `<div>
                <h3 class="flex">
                  <button
                    id="accordion-trigger-one"
                    data-slot="accordion-trigger"
                    data-state="closed"
                    data-disabled="false"
                    aria-expanded="false"
                    aria-controls=""
                    pp-ref="triggerRef"
                    type="button"
                  >
                    First item
                  </button>
                </h3>

                <script>
                  const triggerRef = pp.ref(null);

                  const normalizeSingleValue = (value) => {
                    if (value == null) return undefined;

                    const normalized = String(value).trim();
                    if (!normalized) return undefined;

                    const lowered = normalized.toLowerCase();
                    if (
                      lowered === "none" ||
                      lowered === "null" ||
                      lowered === "undefined"
                    ) {
                      return undefined;
                    }

                    return normalized;
                  };

                  const slugifyValue = (value) => {
                    const normalized = String(value || "item")
                      .trim()
                      .toLowerCase()
                      .replace(/[^a-z0-9_-]+/g, "-")
                      .replace(/^-+|-+$/g, "");

                    return normalized || "item";
                  };

                  pp.layoutEffect(() => {
                    const el = triggerRef.current;
                    const accordionItem = el?.closest('[data-slot="accordion-item"]');
                    const accordionRoot = el?.closest('[data-slot="accordion"]');
                    if (!el || !accordionItem || !accordionRoot) return;

                    const isDisabled = () => accordionItem.getAttribute("data-disabled") === "true";

                    const getEnabledTriggers = () =>
                      Array.from(accordionRoot.querySelectorAll('[data-slot="accordion-trigger"]')).filter(
                        (trigger) =>
                          trigger instanceof HTMLElement &&
                          trigger.closest('[data-slot="accordion"]') === accordionRoot &&
                          trigger.getAttribute("data-disabled") !== "true",
                      );

                    const dispatchToggle = () => {
                      const itemValue = accordionItem.getAttribute("data-value");
                      if (!itemValue || isDisabled()) return;

                      el.dispatchEvent(
                        new CustomEvent("accordion-toggle", {
                          bubbles: true,
                          composed: true,
                          detail: { value: itemValue },
                        }),
                      );
                    };

                    const syncState = () => {
                      const accordionId = accordionRoot.getAttribute("data-accordion-id") || "accordion";
                      const itemValue = normalizeSingleValue(accordionItem.getAttribute("data-value"));
                      const isOpen = accordionItem.getAttribute("data-state") === "open";
                      const disabled = isDisabled();
                      const suffix = slugifyValue(itemValue);

                      el.setAttribute("id", accordionId + "-trigger-" + suffix);
                      el.setAttribute("aria-controls", accordionId + "-content-" + suffix);
                      el.setAttribute("aria-expanded", isOpen ? "true" : "false");
                      el.setAttribute("data-state", isOpen ? "open" : "closed");
                      el.setAttribute("data-disabled", disabled ? "true" : "false");

                      if (disabled) {
                        el.setAttribute("disabled", "");
                      } else {
                        el.removeAttribute("disabled");
                      }
                    };

                    const onClick = (event) => {
                      if (isDisabled()) {
                        event.preventDefault();
                        return;
                      }

                      event.preventDefault();
                      dispatchToggle();
                    };

                    const onKeyDown = (event) => {
                      if (isDisabled()) return;

                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        dispatchToggle();
                        return;
                      }

                      const triggers = getEnabledTriggers();
                      const currentIndex = triggers.indexOf(el);
                      if (currentIndex === -1) return;

                      let nextIndex = -1;

                      if (event.key === "Home") {
                        nextIndex = 0;
                      } else if (event.key === "End") {
                        nextIndex = triggers.length - 1;
                      } else if (event.key === "ArrowDown" || event.key === "ArrowRight") {
                        nextIndex = currentIndex + 1 >= triggers.length ? 0 : currentIndex + 1;
                      } else if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
                        nextIndex = currentIndex - 1 < 0 ? triggers.length - 1 : currentIndex - 1;
                      }

                      if (nextIndex === -1) return;

                      const nextTrigger = triggers[nextIndex];
                      if (!(nextTrigger instanceof HTMLElement)) return;

                      event.preventDefault();
                      nextTrigger.focus();
                    };

                    syncState();

                    const itemObserver = new MutationObserver(syncState);
                    itemObserver.observe(accordionItem, {
                      attributes: true,
                      attributeFilter: ["data-disabled", "data-state", "data-value"],
                    });

                    const rootObserver = new MutationObserver(syncState);
                    rootObserver.observe(accordionRoot, {
                      attributes: true,
                      attributeFilter: ["data-accordion-id"],
                    });

                    el.addEventListener("click", onClick);
                    el.addEventListener("keydown", onKeyDown);

                    return () => {
                      itemObserver.disconnect();
                      rootObserver.disconnect();
                      el.removeEventListener("click", onClick);
                      el.removeEventListener("keydown", onKeyDown);
                    };
                  }, []);
                </script>
              </div>`,
      "src/components/AccordionContentOne.html": `<div>
                <div
                  id="accordion-content-one"
                  data-slot="accordion-content"
                  data-state="closed"
                  role="region"
                  aria-hidden="true"
                  aria-labelledby=""
                  pp-ref="contentRef"
                >
                  <div>First body</div>
                </div>

                <script>
                  const contentRef = pp.ref(null);

                  const normalizeSingleValue = (value) => {
                    if (value == null) return undefined;

                    const normalized = String(value).trim();
                    if (!normalized) return undefined;

                    const lowered = normalized.toLowerCase();
                    if (
                      lowered === "none" ||
                      lowered === "null" ||
                      lowered === "undefined"
                    ) {
                      return undefined;
                    }

                    return normalized;
                  };

                  const slugifyValue = (value) => {
                    const normalized = String(value || "item")
                      .trim()
                      .toLowerCase()
                      .replace(/[^a-z0-9_-]+/g, "-")
                      .replace(/^-+|-+$/g, "");

                    return normalized || "item";
                  };

                  pp.layoutEffect(() => {
                    const el = contentRef.current;
                    const accordionItem = el?.closest('[data-slot="accordion-item"]');
                    const accordionRoot = el?.closest('[data-slot="accordion"]');
                    if (!el || !accordionItem || !accordionRoot) return;

                    const syncState = () => {
                      const accordionId = accordionRoot.getAttribute("data-accordion-id") || "accordion";
                      const itemValue = normalizeSingleValue(accordionItem.getAttribute("data-value"));
                      const suffix = slugifyValue(itemValue);
                      const isOpen = accordionItem.getAttribute("data-state") === "open";

                      el.setAttribute("id", accordionId + "-content-" + suffix);
                      el.setAttribute("aria-labelledby", accordionId + "-trigger-" + suffix);
                      el.setAttribute("data-state", isOpen ? "open" : "closed");
                      el.setAttribute("aria-hidden", isOpen ? "false" : "true");

                      if (isOpen) {
                        el.removeAttribute("inert");
                      } else {
                        el.setAttribute("inert", "");
                      }
                    };

                    syncState();

                    const itemObserver = new MutationObserver(syncState);
                    itemObserver.observe(accordionItem, {
                      attributes: true,
                      attributeFilter: ["data-state", "data-value"],
                    });

                    const rootObserver = new MutationObserver(syncState);
                    rootObserver.observe(accordionRoot, {
                      attributes: true,
                      attributeFilter: ["data-accordion-id"],
                    });

                    return () => {
                      itemObserver.disconnect();
                      rootObserver.disconnect();
                    };
                  }, []);
                </script>
              </div>`,
      "src/components/AccordionItemOne.html": `<!-- import AccordionTriggerOne from "@/components/AccordionTriggerOne.html" -->
      <!-- import AccordionContentOne from "@/components/AccordionContentOne.html" -->
            <div
              data-slot="accordion-item"
              data-value="item-1"
              data-state="closed"
              data-disabled="false"
              pp-ref="itemRef"
            >
              <x-accordion-trigger-one></x-accordion-trigger-one>

              <x-accordion-content-one></x-accordion-content-one>

              <script>
                const itemRef = pp.ref(null);

                const normalizeSingleValue = (value) => {
                  if (value == null) return undefined;

                  const normalized = String(value).trim();
                  if (!normalized) return undefined;

                  const lowered = normalized.toLowerCase();
                  if (
                    lowered === "none" ||
                    lowered === "null" ||
                    lowered === "undefined"
                  ) {
                    return undefined;
                  }

                  return normalized;
                };

                const readAccordionValues = (accordionRoot) => {
                  if (!accordionRoot) return [];
                  const rawValue = accordionRoot.getAttribute("data-value");
                  const singleValue = normalizeSingleValue(rawValue);
                  return singleValue ? [singleValue] : [];
                };

                pp.layoutEffect(() => {
                  const el = itemRef.current;
                  const accordionRoot = el?.closest('[data-slot="accordion"]');
                  if (!el || !accordionRoot) return;

                  const syncState = () => {
                    const itemValue = normalizeSingleValue(el.getAttribute("data-value"));
                    const openValues = readAccordionValues(accordionRoot);
                    const isOpen = !!itemValue && openValues.includes(itemValue);

                    el.setAttribute("data-state", isOpen ? "open" : "closed");
                  };

                  syncState();

                  const rootObserver = new MutationObserver(syncState);
                  rootObserver.observe(accordionRoot, {
                    attributes: true,
                    attributeFilter: ["data-value"],
                  });

                  return () => {
                    rootObserver.disconnect();
                  };
                }, []);
              </script>
            </div>`,
      "src/components/AccordionTriggerTwo.html": `<div>
                <h3 class="flex">
                  <button
                    id="accordion-trigger-two"
                    data-slot="accordion-trigger"
                    data-state="closed"
                    data-disabled="false"
                    aria-expanded="false"
                    aria-controls=""
                    pp-ref="triggerRef"
                    type="button"
                  >
                    Second item
                  </button>
                </h3>

                <script>
                  const triggerRef = pp.ref(null);

                  const normalizeSingleValue = (value) => {
                    if (value == null) return undefined;

                    const normalized = String(value).trim();
                    if (!normalized) return undefined;

                    const lowered = normalized.toLowerCase();
                    if (
                      lowered === "none" ||
                      lowered === "null" ||
                      lowered === "undefined"
                    ) {
                      return undefined;
                    }

                    return normalized;
                  };

                  const slugifyValue = (value) => {
                    const normalized = String(value || "item")
                      .trim()
                      .toLowerCase()
                      .replace(/[^a-z0-9_-]+/g, "-")
                      .replace(/^-+|-+$/g, "");

                    return normalized || "item";
                  };

                  pp.layoutEffect(() => {
                    const el = triggerRef.current;
                    const accordionItem = el?.closest('[data-slot="accordion-item"]');
                    const accordionRoot = el?.closest('[data-slot="accordion"]');
                    if (!el || !accordionItem || !accordionRoot) return;

                    const getEnabledTriggers = () =>
                      Array.from(accordionRoot.querySelectorAll('[data-slot="accordion-trigger"]')).filter(
                        (trigger) =>
                          trigger instanceof HTMLElement &&
                          trigger.closest('[data-slot="accordion"]') === accordionRoot &&
                          trigger.getAttribute("data-disabled") !== "true",
                      );

                    const dispatchToggle = () => {
                      const itemValue = accordionItem.getAttribute("data-value");
                      if (!itemValue) return;

                      el.dispatchEvent(
                        new CustomEvent("accordion-toggle", {
                          bubbles: true,
                          composed: true,
                          detail: { value: itemValue },
                        }),
                      );
                    };

                    const syncState = () => {
                      const accordionId = accordionRoot.getAttribute("data-accordion-id") || "accordion";
                      const itemValue = normalizeSingleValue(accordionItem.getAttribute("data-value"));
                      const isOpen = accordionItem.getAttribute("data-state") === "open";
                      const suffix = slugifyValue(itemValue);

                      el.setAttribute("id", accordionId + "-trigger-" + suffix);
                      el.setAttribute("aria-controls", accordionId + "-content-" + suffix);
                      el.setAttribute("aria-expanded", isOpen ? "true" : "false");
                      el.setAttribute("data-state", isOpen ? "open" : "closed");
                    };

                    const onClick = (event) => {
                      event.preventDefault();
                      dispatchToggle();
                    };

                    const onKeyDown = (event) => {
                      const triggers = getEnabledTriggers();
                      const currentIndex = triggers.indexOf(el);
                      if (currentIndex === -1) return;

                      let nextIndex = -1;

                      if (event.key === "Home") {
                        nextIndex = 0;
                      } else if (event.key === "End") {
                        nextIndex = triggers.length - 1;
                      } else if (event.key === "ArrowDown" || event.key === "ArrowRight") {
                        nextIndex = currentIndex + 1 >= triggers.length ? 0 : currentIndex + 1;
                      } else if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
                        nextIndex = currentIndex - 1 < 0 ? triggers.length - 1 : currentIndex - 1;
                      }

                      if (nextIndex === -1) return;

                      const nextTrigger = triggers[nextIndex];
                      if (!(nextTrigger instanceof HTMLElement)) return;

                      event.preventDefault();
                      nextTrigger.focus();
                    };

                    syncState();

                    const itemObserver = new MutationObserver(syncState);
                    itemObserver.observe(accordionItem, {
                      attributes: true,
                      attributeFilter: ["data-state", "data-value"],
                    });

                    const rootObserver = new MutationObserver(syncState);
                    rootObserver.observe(accordionRoot, {
                      attributes: true,
                      attributeFilter: ["data-accordion-id"],
                    });

                    el.addEventListener("click", onClick);
                    el.addEventListener("keydown", onKeyDown);

                    return () => {
                      itemObserver.disconnect();
                      rootObserver.disconnect();
                      el.removeEventListener("click", onClick);
                      el.removeEventListener("keydown", onKeyDown);
                    };
                  }, []);
                </script>
              </div>`,
      "src/components/AccordionContentTwo.html": `<div>
                <div
                  id="accordion-content-two"
                  data-slot="accordion-content"
                  data-state="closed"
                  role="region"
                  aria-hidden="true"
                  aria-labelledby=""
                  pp-ref="contentRef"
                >
                  <div>Second body</div>
                </div>

                <script>
                  const contentRef = pp.ref(null);

                  const normalizeSingleValue = (value) => {
                    if (value == null) return undefined;

                    const normalized = String(value).trim();
                    if (!normalized) return undefined;

                    const lowered = normalized.toLowerCase();
                    if (
                      lowered === "none" ||
                      lowered === "null" ||
                      lowered === "undefined"
                    ) {
                      return undefined;
                    }

                    return normalized;
                  };

                  const slugifyValue = (value) => {
                    const normalized = String(value || "item")
                      .trim()
                      .toLowerCase()
                      .replace(/[^a-z0-9_-]+/g, "-")
                      .replace(/^-+|-+$/g, "");

                    return normalized || "item";
                  };

                  pp.layoutEffect(() => {
                    const el = contentRef.current;
                    const accordionItem = el?.closest('[data-slot="accordion-item"]');
                    const accordionRoot = el?.closest('[data-slot="accordion"]');
                    if (!el || !accordionItem || !accordionRoot) return;

                    const syncState = () => {
                      const accordionId = accordionRoot.getAttribute("data-accordion-id") || "accordion";
                      const itemValue = normalizeSingleValue(accordionItem.getAttribute("data-value"));
                      const suffix = slugifyValue(itemValue);
                      const isOpen = accordionItem.getAttribute("data-state") === "open";

                      el.setAttribute("id", accordionId + "-content-" + suffix);
                      el.setAttribute("aria-labelledby", accordionId + "-trigger-" + suffix);
                      el.setAttribute("data-state", isOpen ? "open" : "closed");
                      el.setAttribute("aria-hidden", isOpen ? "false" : "true");

                      if (isOpen) {
                        el.removeAttribute("inert");
                      } else {
                        el.setAttribute("inert", "");
                      }
                    };

                    syncState();

                    const itemObserver = new MutationObserver(syncState);
                    itemObserver.observe(accordionItem, {
                      attributes: true,
                      attributeFilter: ["data-state", "data-value"],
                    });

                    const rootObserver = new MutationObserver(syncState);
                    rootObserver.observe(accordionRoot, {
                      attributes: true,
                      attributeFilter: ["data-accordion-id"],
                    });

                    return () => {
                      itemObserver.disconnect();
                      rootObserver.disconnect();
                    };
                  }, []);
                </script>
              </div>`,
      "src/components/AccordionItemTwo.html": `<!-- import AccordionTriggerTwo from "@/components/AccordionTriggerTwo.html" -->
      <!-- import AccordionContentTwo from "@/components/AccordionContentTwo.html" -->
            <div
              data-slot="accordion-item"
              data-value="item-2"
              data-state="closed"
              data-disabled="false"
              pp-ref="itemRef"
            >
              <x-accordion-trigger-two></x-accordion-trigger-two>

              <x-accordion-content-two></x-accordion-content-two>

              <script>
                const itemRef = pp.ref(null);

                const normalizeSingleValue = (value) => {
                  if (value == null) return undefined;

                  const normalized = String(value).trim();
                  if (!normalized) return undefined;

                  const lowered = normalized.toLowerCase();
                  if (
                    lowered === "none" ||
                    lowered === "null" ||
                    lowered === "undefined"
                  ) {
                    return undefined;
                  }

                  return normalized;
                };

                const readAccordionValues = (accordionRoot) => {
                  if (!accordionRoot) return [];
                  const rawValue = accordionRoot.getAttribute("data-value");
                  const singleValue = normalizeSingleValue(rawValue);
                  return singleValue ? [singleValue] : [];
                };

                pp.layoutEffect(() => {
                  const el = itemRef.current;
                  const accordionRoot = el?.closest('[data-slot="accordion"]');
                  if (!el || !accordionRoot) return;

                  const syncState = () => {
                    const itemValue = normalizeSingleValue(el.getAttribute("data-value"));
                    const openValues = readAccordionValues(accordionRoot);
                    const isOpen = !!itemValue && openValues.includes(itemValue);

                    el.setAttribute("data-state", isOpen ? "open" : "closed");
                  };

                  syncState();

                  const rootObserver = new MutationObserver(syncState);
                  rootObserver.observe(accordionRoot, {
                    attributes: true,
                    attributeFilter: ["data-value"],
                  });

                  return () => {
                    rootObserver.disconnect();
                  };
                }, []);
              </script>
            </div>`,
      "src/components/AccordionShell.html": `<!-- import AccordionItemOne from "@/components/AccordionItemOne.html" -->
      <!-- import AccordionItemTwo from "@/components/AccordionItemTwo.html" -->
      <div>
        <script>
          const normalizeSentinel = (value) => {
            if (value == null) return undefined;

            if (typeof value === "string") {
              const normalized = value.trim();
              if (!normalized) return undefined;

              const lowered = normalized.toLowerCase();
              if (
                lowered === "none" ||
                lowered === "null" ||
                lowered === "undefined"
              ) {
                return undefined;
              }

              return normalized;
            }

            return value;
          };

          const normalizeChoice = (value, allowed, fallback) => {
            const normalized = String(value || "").trim().toLowerCase();
            return allowed.has(normalized) ? normalized : fallback;
          };

          const parseBool = (value, fallback = false) => {
            if (value == null) return fallback;

            if (typeof value === "string") {
              const normalized = value.trim().toLowerCase();
              if (["true", "1", "yes", "on", ""].includes(normalized)) {
                return true;
              }
              if (["false", "0", "no", "off"].includes(normalized)) {
                return false;
              }
            }

            return value === true;
          };

          const normalizeSingleValue = (value) => {
            const normalized = normalizeSentinel(value);
            if (normalized === undefined) return undefined;

            const nextValue = String(normalized).trim();
            return nextValue || undefined;
          };

          const normalizeAccordionValues = (value, accordionType) => {
            if (accordionType === "multiple") {
              return [];
            }

            const singleValue = normalizeSingleValue(value);
            return singleValue ? [singleValue] : [];
          };

          const serializeAccordionValues = (values, accordionType) => {
            if (accordionType === "multiple") {
              return values.join(",");
            }

            return values[0] || "";
          };

          const areSameValues = (left, right) =>
            left.length === right.length && left.every((value, index) => value === right[index]);

          const {
            type: rawType,
            value: rawValue,
            defaultValue: rawDefaultValue,
            onValueChange,
            collapsible: rawCollapsible,
          } = pp.props;

          const accordionType = normalizeChoice(rawType, new Set(["single", "multiple"]), "single");
          const collapsible = parseBool(rawCollapsible, false);
          const isControlled = normalizeSentinel(rawValue) !== undefined;
          const controlledValues = normalizeAccordionValues(rawValue, accordionType);
          const defaultValues = normalizeAccordionValues(rawDefaultValue, accordionType);
          const [internalValues, setInternalValues] = pp.state(defaultValues);
          const openValues = isControlled
            ? controlledValues
            : normalizeAccordionValues(internalValues, accordionType);
          const serializedValue = serializeAccordionValues(openValues, accordionType);

          const rootRef = pp.ref(null);
          const openValuesRef = pp.ref(openValues);
          const isControlledRef = pp.ref(isControlled);
          const onValueChangeRef = pp.ref(onValueChange);
          const accordionTypeRef = pp.ref(accordionType);
          const collapsibleRef = pp.ref(collapsible);

          function commitToggle(nextValue) {
            const normalizedValue = normalizeSingleValue(nextValue);
            if (!normalizedValue) return;

            const currentValues = normalizeAccordionValues(
              openValuesRef.current,
              accordionTypeRef.current,
            );
            const isOpen = currentValues.includes(normalizedValue);

            let nextValues = currentValues;

            if (accordionTypeRef.current === "multiple") {
              nextValues = isOpen
                ? currentValues.filter((value) => value !== normalizedValue)
                : [...currentValues, normalizedValue];
            } else if (isOpen) {
              if (!collapsibleRef.current) return;
              nextValues = [];
            } else {
              nextValues = [normalizedValue];
            }

            nextValues = normalizeAccordionValues(nextValues, accordionTypeRef.current);
            if (areSameValues(currentValues, nextValues)) return;

            if (isControlledRef.current) {
              if (typeof onValueChangeRef.current === "function") {
                onValueChangeRef.current(nextValues[0]);
              }
              return;
            }

            setInternalValues(nextValues);
          }

          pp.layoutEffect(() => {
            openValuesRef.current = openValues.slice();
            isControlledRef.current = isControlled;
            onValueChangeRef.current = onValueChange;
            accordionTypeRef.current = accordionType;
            collapsibleRef.current = collapsible;
          }, [serializedValue, isControlled, onValueChange, accordionType, collapsible]);

          pp.effect(() => {
            const el = rootRef.current;
            if (!el) return;

            const onToggle = (event) => {
              const target = event.target;
              const sourceRoot = target instanceof Element
                ? target.closest('[data-slot="accordion"]')
                : null;

              if (sourceRoot !== el) return;

              event.stopPropagation();
              commitToggle(event.detail?.value);
            };

            el.addEventListener("accordion-toggle", onToggle);
            return () => {
              el.removeEventListener("accordion-toggle", onToggle);
            };
          }, []);
        </script>

        <div
          data-slot="accordion"
          data-type="{accordionType}"
          data-collapsible="{collapsible ? 'true' : 'false'}"
          data-accordion-id="test-accordion"
          data-value="{serializedValue}"
          pp-ref="rootRef"
        >
          <x-accordion-item-one></x-accordion-item-one>

          <x-accordion-item-two></x-accordion-item-two>
        </div>
      </div>`,
      "src/app/index.html": `<!-- import AccordionShell from "@/components/AccordionShell.html" -->
      <main>
        <x-accordion-shell
          type="single"
          value="None"
          default-value="item-1"
          on-value-change="None"
          collapsible="true"
        ></x-accordion-shell>
      </main>`,
    });
    await settle();

    const accordionRoot = $<HTMLDivElement>("[data-slot='accordion']");
    const firstTrigger = document.querySelector("#test-accordion-trigger-item-1") as HTMLButtonElement;
    const secondTrigger = document.querySelector("#test-accordion-trigger-item-2") as HTMLButtonElement;
    const firstContent = document.querySelector("#test-accordion-content-item-1") as HTMLDivElement;
    const secondContent = document.querySelector("#test-accordion-content-item-2") as HTMLDivElement;

    expect(accordionRoot.getAttribute("data-value")).toBe("item-1");
    expect(firstTrigger.getAttribute("aria-expanded")).toBe("true");
    expect(secondTrigger.getAttribute("aria-expanded")).toBe("false");
    expect(firstContent.getAttribute("aria-hidden")).toBe("false");
    expect(secondContent.getAttribute("aria-hidden")).toBe("true");

    firstTrigger.focus();
    firstTrigger.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));

    expect(document.activeElement).toBe(secondTrigger);

    secondTrigger.click();
    await settle();
    await settle();

    expect(accordionRoot.getAttribute("data-value")).toBe("item-2");
    expect(firstTrigger.getAttribute("aria-expanded")).toBe("false");
    expect(secondTrigger.getAttribute("aria-expanded")).toBe("true");
    expect(firstContent.getAttribute("aria-hidden")).toBe("true");
    expect(secondContent.getAttribute("aria-hidden")).toBe("false");

    secondTrigger.click();
    await settle();
    await settle();

    expect(accordionRoot.getAttribute("data-value")).toBe("");
    expect(secondTrigger.getAttribute("aria-expanded")).toBe("false");
    expect(secondContent.getAttribute("aria-hidden")).toBe("true");
  });

  it("supports multiple accordion values with comma-separated defaults", async () => {
    app.mount({
      "src/components/AccordionShell.html": `<div>
        <script>
          const normalizeSentinel = (value) => {
            if (value == null) return undefined;

            if (typeof value === "string") {
              const normalized = value.trim();
              if (!normalized) return undefined;

              const lowered = normalized.toLowerCase();
              if (
                lowered === "none" ||
                lowered === "null" ||
                lowered === "undefined"
              ) {
                return undefined;
              }

              return normalized;
            }

            return value;
          };

          const normalizeChoice = (value, allowed, fallback) => {
            const normalized = String(value || "").trim().toLowerCase();
            return allowed.has(normalized) ? normalized : fallback;
          };

          const normalizeSingleValue = (value) => {
            const normalized = normalizeSentinel(value);
            if (normalized === undefined) return undefined;

            const nextValue = String(normalized).trim();
            return nextValue || undefined;
          };

          const uniqueValues = (values) => Array.from(new Set(values));

          const normalizeValueList = (value) => {
            const normalized = normalizeSentinel(value);
            if (normalized === undefined) return [];

            if (Array.isArray(normalized)) {
              return uniqueValues(normalized.map(normalizeSingleValue).filter(Boolean));
            }

            const trimmed = String(normalized).trim();
            if (!trimmed) return [];

            return uniqueValues(trimmed.split(",").map(normalizeSingleValue).filter(Boolean));
          };

          const normalizeAccordionValues = (value, accordionType) => {
            if (accordionType === "multiple") {
              return normalizeValueList(value);
            }

            const singleValue = normalizeSingleValue(value);
            return singleValue ? [singleValue] : [];
          };

          const serializeAccordionValues = (values, accordionType) => {
            if (accordionType === "multiple") {
              return values.join(",");
            }

            return values[0] || "";
          };

          const areSameValues = (left, right) =>
            left.length === right.length && left.every((value, index) => value === right[index]);

          const { type: rawType, value: rawValue, defaultValue: rawDefaultValue } = pp.props;
          const accordionType = normalizeChoice(rawType, new Set(["single", "multiple"]), "single");
          const isControlled = normalizeSentinel(rawValue) !== undefined;
          const controlledValues = normalizeAccordionValues(rawValue, accordionType);
          const defaultValues = normalizeAccordionValues(rawDefaultValue, accordionType);
          const [internalValues, setInternalValues] = pp.state(defaultValues);
          const openValues = isControlled
            ? controlledValues
            : normalizeAccordionValues(internalValues, accordionType);
          const serializedValue = serializeAccordionValues(openValues, accordionType);

          const rootRef = pp.ref(null);
          const openValuesRef = pp.ref(openValues);

          function commitToggle(nextValue) {
            const normalizedValue = normalizeSingleValue(nextValue);
            if (!normalizedValue) return;

            const currentValues = normalizeAccordionValues(openValuesRef.current, accordionType);
            const isOpen = currentValues.includes(normalizedValue);
            const nextValues = isOpen
              ? currentValues.filter((value) => value !== normalizedValue)
              : [...currentValues, normalizedValue];

            if (areSameValues(currentValues, nextValues)) return;
            setInternalValues(nextValues);
          }

          pp.layoutEffect(() => {
            openValuesRef.current = openValues.slice();
          }, [serializedValue]);

          pp.effect(() => {
            const el = rootRef.current;
            if (!el) return;

            const onToggle = (event) => {
              const target = event.target;
              const sourceRoot = target instanceof Element
                ? target.closest('[data-slot="accordion"]')
                : null;

              if (sourceRoot !== el) return;

              event.stopPropagation();
              commitToggle(event.detail?.value);
            };

            el.addEventListener("accordion-toggle", onToggle);
            return () => {
              el.removeEventListener("accordion-toggle", onToggle);
            };
          }, []);
        </script>

        <div
          data-slot="accordion"
          data-type="{accordionType}"
          data-collapsible="false"
          data-accordion-id="multi-accordion"
          data-value="{serializedValue}"
          pp-ref="rootRef"
        ></div>
      </div>`,
      "src/app/index.html": `<!-- import AccordionShell from "@/components/AccordionShell.html" -->
      <main>
        <x-accordion-shell
          type="multiple"
          value="None"
          default-value="item-1,item-2"
          on-value-change="None"
          collapsible="false"
        ></x-accordion-shell>
      </main>`,
    });
    await settle();

    const accordionRoot = $<HTMLDivElement>("[data-slot='accordion']");

    expect(accordionRoot.getAttribute("data-value")).toBe("item-1,item-2");

    accordionRoot.dispatchEvent(
      new CustomEvent("accordion-toggle", {
        bubbles: true,
        detail: { value: "item-2" },
      }),
    );
    await settle();

    expect(accordionRoot.getAttribute("data-value")).toBe("item-1");

    accordionRoot.dispatchEvent(
      new CustomEvent("accordion-toggle", {
        bubbles: true,
        detail: { value: "item-3" },
      }),
    );
    await settle();

    expect(accordionRoot.getAttribute("data-value")).toBe("item-1,item-3");
  });
});

describe("popover open state", () => {
  it("treats string None popover props as uncontrolled state and supports toggle events", async () => {
    app.mount({
      "src/components/PopoverShell.html": `<div>
        <script>
          const normalizeControlledValue = (value) => {
            if (value == null) return undefined;
            if (typeof value !== "string") return value;

            const normalized = value.trim().toLowerCase();
            if (
              normalized === "" ||
              normalized === "none" ||
              normalized === "null" ||
              normalized === "undefined"
            ) {
              return undefined;
            }

            return value;
          };

          const { isOpen: rawIsOpen, onOpenChange } = pp.props;
          const controlledIsOpen = normalizeControlledValue(rawIsOpen);
          const isControlled = controlledIsOpen !== undefined;
          const parseBool = (value) =>
            value === true || (typeof value === "string" && value.trim().toLowerCase() === "true");
          const [internalOpen, setInternalOpen] = pp.state(false);
          const open = isControlled ? parseBool(controlledIsOpen) : internalOpen;
          const rootRef = pp.ref(null);
          const popoverId = "test-popover";

          function updateOpen(nextOpen) {
            if (isControlled) {
              if (typeof onOpenChange === "function") {
                onOpenChange(nextOpen);
              }
            } else {
              setInternalOpen(nextOpen);
            }
          }

          pp.effect(() => {
            const el = rootRef.current;
            if (!el) return;

            const onOpen = (event) => {
              event.stopPropagation();
              updateOpen(true);
            };

            const onClose = (event) => {
              event.stopPropagation();
              updateOpen(false);
            };

            const onToggle = (event) => {
              event.stopPropagation();
              const isCurrentlyOpen = el.getAttribute("data-state") === "open";
              updateOpen(!isCurrentlyOpen);
            };

            el.addEventListener("popover-open:" + popoverId, onOpen);
            el.addEventListener("popover-close:" + popoverId, onClose);
            el.addEventListener("popover-toggle:" + popoverId, onToggle);

            return () => {
              el.removeEventListener("popover-open:" + popoverId, onOpen);
              el.removeEventListener("popover-close:" + popoverId, onClose);
              el.removeEventListener("popover-toggle:" + popoverId, onToggle);
            };
          }, []);
        </script>

        <div data-slot="popover" data-state="{open ? 'open' : 'closed'}" pp-ref="rootRef"></div>
      </div>`,
      "src/app/index.html": `<!-- import PopoverShell from "@/components/PopoverShell.html" -->
      <main><x-popover-shell is-open="None" on-open-change="None"></x-popover-shell></main>`,
    });
    await settle();

    const popoverRoot = $<HTMLDivElement>("[data-slot='popover']");

    expect(popoverRoot.getAttribute("data-state")).toBe("closed");

    popoverRoot.dispatchEvent(
      new CustomEvent("popover-toggle:test-popover", { bubbles: true }),
    );
    await settle();

    expect(popoverRoot.getAttribute("data-state")).toBe("open");

    popoverRoot.dispatchEvent(
      new CustomEvent("popover-toggle:test-popover", { bubbles: true }),
    );
    await settle();

    expect(popoverRoot.getAttribute("data-state")).toBe("closed");
  });

});

describe("tooltip open state", () => {
  it("treats string None tooltip props as uncontrolled state and supports open/close events", async () => {
    app.mount({
      "src/components/TooltipShell.html": `<div>
        <script>
          const normalizeControlledValue = (value) => {
            if (value == null) return undefined;
            if (typeof value !== "string") return value;

            const normalized = value.trim().toLowerCase();
            if (
              normalized === "" ||
              normalized === "none" ||
              normalized === "null" ||
              normalized === "undefined"
            ) {
              return undefined;
            }

            return value;
          };

          const { isOpen: rawIsOpen, onOpenChange } = pp.props;
          const controlledIsOpen = normalizeControlledValue(rawIsOpen);
          const isControlled = controlledIsOpen !== undefined;
          const parseBool = (value) =>
            value === true || (typeof value === "string" && value.trim().toLowerCase() === "true");
          const [internalOpen, setInternalOpen] = pp.state(false);
          const open = isControlled ? parseBool(controlledIsOpen) : internalOpen;
          const rootRef = pp.ref(null);
          const tooltipId = "test-tooltip";

          function updateOpen(nextOpen) {
            if (isControlled) {
              if (typeof onOpenChange === "function") {
                onOpenChange(nextOpen);
              }
            } else {
              setInternalOpen(nextOpen);
            }
          }

          pp.effect(() => {
            const el = rootRef.current;
            if (!el) return;

            const onOpen = (event) => {
              event.stopPropagation();
              updateOpen(true);
            };

            const onClose = (event) => {
              event.stopPropagation();
              updateOpen(false);
            };

            el.addEventListener("tooltip-open:" + tooltipId, onOpen);
            el.addEventListener("tooltip-close:" + tooltipId, onClose);

            return () => {
              el.removeEventListener("tooltip-open:" + tooltipId, onOpen);
              el.removeEventListener("tooltip-close:" + tooltipId, onClose);
            };
          }, []);
        </script>

        <div data-slot="tooltip" data-state="{open ? 'open' : 'closed'}" pp-ref="rootRef"></div>
      </div>`,
      "src/app/index.html": `<!-- import TooltipShell from "@/components/TooltipShell.html" -->
      <main><x-tooltip-shell is-open="None" on-open-change="None"></x-tooltip-shell></main>`,
    });
    await settle();

    const tooltipRoot = $<HTMLDivElement>("[data-slot='tooltip']");

    expect(tooltipRoot.getAttribute("data-state")).toBe("closed");

    tooltipRoot.dispatchEvent(
      new CustomEvent("tooltip-open:test-tooltip", { bubbles: true }),
    );
    await settle();

    expect(tooltipRoot.getAttribute("data-state")).toBe("open");

    tooltipRoot.dispatchEvent(
      new CustomEvent("tooltip-close:test-tooltip", { bubbles: true }),
    );
    await settle();

    expect(tooltipRoot.getAttribute("data-state")).toBe("closed");
  });

  it("opens tooltip from trigger hover after provider delay and closes on leave", async () => {
    vi.useFakeTimers();

    try {
      app.mount({
        "src/components/TooltipTrigger.html": `<div>
                <button
                  id="tooltip-trigger"
                  data-slot="tooltip-trigger"
                  data-state="closed"
                  type="button"
                  pp-ref="triggerRef"
                >
                  Hover
                </button>

                <script>
                  const triggerRef = pp.ref(null);

                  const parseBool = (value) =>
                    value === true ||
                    (typeof value === "string" && value.trim().toLowerCase() === "true");

                  pp.effect(() => {
                    const el = triggerRef.current;
                    const tooltip = el?.closest('[data-slot="tooltip"]');
                    if (!el || !tooltip) return;

                    const tooltipId = "test-tooltip";

                    const getDisableHoverableContent = () => {
                      const rootValue = tooltip.getAttribute("data-disable-hoverable-content");
                      if (rootValue != null && rootValue !== "") {
                        return parseBool(rootValue);
                      }

                      const providerValue = tooltip
                        .closest('[data-slot="tooltip-provider"]')
                        ?.getAttribute("data-disable-hoverable-content");

                      return parseBool(providerValue);
                    };

                    const syncTriggerState = () => {
                      const state = tooltip.getAttribute("data-state") || "closed";
                      el.setAttribute("data-state", state);
                    };

                    const dispatch = (eventName, detail = {}) => {
                      el.dispatchEvent(
                        new CustomEvent(eventName, {
                          bubbles: true,
                          composed: true,
                          detail,
                        }),
                      );
                    };

                    const onPointerEnter = () => {
                      dispatch("tooltip-open:" + tooltipId);
                    };

                    const onPointerLeave = () => {
                      dispatch("tooltip-close:" + tooltipId, {
                        delay: getDisableHoverableContent() ? 0 : 80,
                      });
                    };

                    syncTriggerState();

                    const observer = new MutationObserver(syncTriggerState);
                    observer.observe(tooltip, {
                      attributes: true,
                      attributeFilter: ["data-state"],
                    });

                    el.addEventListener("pointerenter", onPointerEnter);
                    el.addEventListener("pointerleave", onPointerLeave);

                    return () => {
                      observer.disconnect();
                      el.removeEventListener("pointerenter", onPointerEnter);
                      el.removeEventListener("pointerleave", onPointerLeave);
                    };
                  }, []);
                </script>
              </div>`,
        "src/components/TooltipShell.html": `<!-- import TooltipTrigger from "@/components/TooltipTrigger.html" -->
          <div>
            <script>
              const normalizeControlledValue = (value) => {
                if (value == null) return undefined;
                if (typeof value !== "string") return value;

                const normalized = value.trim().toLowerCase();
                if (
                  normalized === "" ||
                  normalized === "none" ||
                  normalized === "null" ||
                  normalized === "undefined"
                ) {
                  return undefined;
                }

                return value;
              };

              const parseBool = (value) =>
                value === true ||
                (typeof value === "string" && value.trim().toLowerCase() === "true");

              const parseNumber = (value, fallback) => {
                const parsed = Number(value);
                return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
              };

              const { isOpen: rawIsOpen, onOpenChange } = pp.props;
              const controlledIsOpen = normalizeControlledValue(rawIsOpen);
              const isControlled = controlledIsOpen !== undefined;
              const [internalOpen, setInternalOpen] = pp.state(false);
              const open = isControlled ? parseBool(controlledIsOpen) : internalOpen;
              const rootRef = pp.ref(null);
              const tooltipId = "test-tooltip";

              let openTimer = null;
              let closeTimer = null;

              const clearOpenTimer = () => {
                if (openTimer !== null) {
                  clearTimeout(openTimer);
                  openTimer = null;
                }
              };

              const clearCloseTimer = () => {
                if (closeTimer !== null) {
                  clearTimeout(closeTimer);
                  closeTimer = null;
                }
              };

              const getProvider = () =>
                rootRef.current?.closest('[data-slot="tooltip-provider"]') ?? null;

              const getDelayDuration = () =>
                parseNumber(getProvider()?.getAttribute("data-delay-duration"), 700);

              function updateOpen(nextOpen) {
                clearOpenTimer();
                clearCloseTimer();

                if (isControlled) {
                  if (typeof onOpenChange === "function") {
                    onOpenChange(nextOpen);
                  }
                } else {
                  setInternalOpen(nextOpen);
                }
              }

              function scheduleOpen(detail = {}) {
                clearCloseTimer();
                clearOpenTimer();

                const delayDuration = detail.immediate === true ? 0 : getDelayDuration();
                if (delayDuration <= 0) {
                  updateOpen(true);
                  return;
                }

                openTimer = setTimeout(() => {
                  updateOpen(true);
                }, delayDuration);
              }

              function scheduleClose(detail = {}) {
                clearOpenTimer();
                clearCloseTimer();

                const delayDuration = parseNumber(detail.delay, 0);
                if (delayDuration <= 0) {
                  updateOpen(false);
                  return;
                }

                closeTimer = setTimeout(() => {
                  updateOpen(false);
                }, delayDuration);
              }

              pp.effect(() => {
                const el = rootRef.current;
                if (!el) return;

                const onOpen = (event) => {
                  event.stopPropagation();
                  scheduleOpen(event.detail || {});
                };

                const onClose = (event) => {
                  event.stopPropagation();
                  scheduleClose(event.detail || {});
                };

                el.addEventListener("tooltip-open:" + tooltipId, onOpen);
                el.addEventListener("tooltip-close:" + tooltipId, onClose);

                return () => {
                  clearOpenTimer();
                  clearCloseTimer();
                  el.removeEventListener("tooltip-open:" + tooltipId, onOpen);
                  el.removeEventListener("tooltip-close:" + tooltipId, onClose);
                };
              }, []);
            </script>

            <div
              data-slot="tooltip"
              data-state="{open ? 'open' : 'closed'}"
              data-content-id="test-tooltip-content"
              pp-ref="rootRef"
            >
              <x-tooltip-trigger></x-tooltip-trigger>
            </div>
          </div>`,
        "src/app/index.html": `<!-- import TooltipShell from "@/components/TooltipShell.html" -->
        <div data-slot="tooltip-provider" data-delay-duration="40" data-disable-hoverable-content="false">
          <x-tooltip-shell is-open="None" on-open-change="None"></x-tooltip-shell>
        </div>`,
      });

      const tooltipRoot = $<HTMLDivElement>("[data-slot='tooltip']");
      const trigger = document.getElementById("tooltip-trigger") as HTMLButtonElement;

      await flushMicrotasks();

      expect(tooltipRoot.getAttribute("data-state")).toBe("closed");
      expect(trigger.getAttribute("data-state")).toBe("closed");

      trigger.dispatchEvent(new Event("pointerenter"));
      await flushMicrotasks();

      expect(tooltipRoot.getAttribute("data-state")).toBe("closed");

      await vi.advanceTimersByTimeAsync(40);

      expect(tooltipRoot.getAttribute("data-state")).toBe("open");
      expect(trigger.getAttribute("data-state")).toBe("open");

      trigger.dispatchEvent(new Event("pointerleave"));
      await vi.advanceTimersByTimeAsync(79);

      expect(tooltipRoot.getAttribute("data-state")).toBe("open");

      await vi.advanceTimersByTimeAsync(1);

      expect(tooltipRoot.getAttribute("data-state")).toBe("closed");
      expect(trigger.getAttribute("data-state")).toBe("closed");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("sheet open state", () => {
  it("treats string None sheet props as uncontrolled state", async () => {
    app.mount({
      "src/components/SheetShell.html": `<div>
        <script>
          const normalizeControlledValue = (value) => {
            if (value == null) return undefined;
            if (typeof value !== "string") return value;

            const normalized = value.trim().toLowerCase();
            if (
              normalized === "" ||
              normalized === "none" ||
              normalized === "null" ||
              normalized === "undefined"
            ) {
              return undefined;
            }

            return value;
          };

          const { isOpen: rawIsOpen, onOpenChange } = pp.props;
          const controlledIsOpen = normalizeControlledValue(rawIsOpen);
          const isControlled = controlledIsOpen !== undefined;
          const parseBool = (value) =>
            value === true || (typeof value === "string" && value.trim().toLowerCase() === "true");
          const [internalOpen, setInternalOpen] = pp.state(false);
          const open = isControlled ? parseBool(controlledIsOpen) : internalOpen;
          const rootRef = pp.ref(null);
          const sheetId = "test-sheet";

          function updateOpen(nextOpen) {
            if (isControlled) {
              if (typeof onOpenChange === "function") {
                onOpenChange(nextOpen);
              }
            } else {
              setInternalOpen(nextOpen);
            }
          }

          pp.effect(() => {
            const el = rootRef.current;
            if (!el) return;

            const onOpen = (event) => {
              event.stopPropagation();
              updateOpen(true);
            };

            const onClose = (event) => {
              event.stopPropagation();
              updateOpen(false);
            };

            el.addEventListener("sheet-open:" + sheetId, onOpen);
            el.addEventListener("sheet-close:" + sheetId, onClose);

            return () => {
              el.removeEventListener("sheet-open:" + sheetId, onOpen);
              el.removeEventListener("sheet-close:" + sheetId, onClose);
            };
          }, []);
        </script>

        <div data-slot="sheet" data-state="{open ? 'open' : 'closed'}" pp-ref="rootRef"></div>
      </div>`,
      "src/app/index.html": `<!-- import SheetShell from "@/components/SheetShell.html" -->
      <main><x-sheet-shell is-open="None" on-open-change="None"></x-sheet-shell></main>`,
    });
    await settle();

    const sheetRoot = $<HTMLDivElement>("[data-slot='sheet']");

    expect(sheetRoot.getAttribute("data-state")).toBe("closed");

    sheetRoot.dispatchEvent(
      new CustomEvent("sheet-open:test-sheet", { bubbles: true }),
    );
    await settle();

    expect(sheetRoot.getAttribute("data-state")).toBe("open");

    sheetRoot.dispatchEvent(
      new CustomEvent("sheet-close:test-sheet", { bubbles: true }),
    );
    await settle();

    expect(sheetRoot.getAttribute("data-state")).toBe("closed");
  });
});
