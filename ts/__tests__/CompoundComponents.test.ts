import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { $, $$, click, createAppHarness, settle, text, texts, type } from "./fixtures/app-harness.js";

// Compound components as React apps write them: a parent that provides a
// context object (a value and the callbacks that change it) and parts the
// page writes as its children, at any depth, in loops, render props, dialogs
// and under <x-dynamic>. Tabs, accordions, radio groups, menus, wizards,
// parts that register themselves with their parent, and a toaster at the
// root. Each test ends with nothing said in the console.

const app = createAppHarness();
const log = () => (globalThis as any).edgeLog as string[];

// jsdom has no `showModal` or `close`; these do what the page sees of them.
const dialog = HTMLDialogElement.prototype as { showModal?: () => void; close?: () => void };
const had = { showModal: dialog.showModal, close: dialog.close };

const CONTEXTS = ["TabsCtx", "AccordionCtx", "CartCtx", "ThemeCtx", "LocaleCtx", "GroupCtx", "RadioCtx", "MenuCtx", "WizardCtx", "ToastCtx", "DisclosureCtx", "TableCtx", "useToast"];

beforeEach(() => {
  (globalThis as any).edgeLog = [];
  dialog.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  dialog.close ??= function (this: HTMLDialogElement) {
    if (!this.open) return;
    this.open = false;
    this.dispatchEvent(new Event("close"));
  };
});

afterEach(() => {
  Object.assign(dialog, had);
  try {
    expect(app.console.join("\n")).toBe("");
  } finally {
    app.teardown();
    (globalThis as any).edgeLog = [];
    for (const name of CONTEXTS) (globalThis as any)[name] = undefined;
  }
});

const hidden = (selector: string) => $$(selector).map((el) => el.hidden);
const isOpen = (selector: string, index = 0) => ($$(selector)[index] as HTMLDialogElement).open;

const COUNTER = {
  "src/components/Counter.html": `<span class="counter">{pp.props.label}:{n}<button type="button" class="counter-inc" onclick="setN(n + 1)">+</button><script>
    const [n, setN] = pp.state(0);
    pp.effect(() => { edgeLog.push("in " + pp.props.label); return () => edgeLog.push("out " + pp.props.label); }, []);
  </script></span>`,
  "src/components/Toolbar.html": `<div class="toolbar"><span class="toolbar-n">{n}</span><button type="button" class="toolbar-inc" onclick="setN(n + 1)">+</button><slot /><script>const [n, setN] = pp.state(0);</script></div>`,
  "src/components/Each.html": `<ol class="each"><template pp-for="(item, i) in pp.props.items"><li key="{item.id ?? item}" class="each-row"><slot item="{item}" index="{i}" /></li></template></ol>`,
};

const MODAL = {
  "src/components/Modal.html": `<dialog class="modal" pp-ref="box" onclose="pp.props.onClose()">
    <header class="modal-title">{pp.props.title}</header>
    <slot />
    <script>
      const box = pp.ref(null);
      pp.effect(() => {
        if (pp.props.open && !box.current.open) box.current.showModal();
        if (!pp.props.open && box.current.open) box.current.close();
      }, [pp.props.open]);
    </script>
  </dialog>`,
};

// ---------------------------------------------------------------- tabs

const TABS_CONTEXT = `globalThis.TabsCtx ??= pp.createContext({ value: null, select() {} });`;

const TABS = {
  ...COUNTER,
  "src/components/Tabs.html": `<div class="tabs" data-value="{value}">
    <globalThis.TabsCtx.Provider value="{ctx}"><slot /></globalThis.TabsCtx.Provider>
    <script>
      ${TABS_CONTEXT}
      const [own, setOwn] = pp.state(pp.props.defaultValue ?? "a");
      const value = pp.props.value ?? own;
      const select = (next) => { setOwn(next); if (pp.props.onChange) pp.props.onChange(next); };
      const ctx = pp.memo(() => ({ value, select }), [value]);
    </script>
  </div>`,
  "src/components/TabList.html": `<div class="tab-list" role="tablist"><slot /></div>`,
  "src/components/Tab.html": `<button type="button" class="tab {on ? 'on' : ''}" role="tab" aria-selected="{on ? 'true' : 'false'}" onclick="tabs.select(pp.props.value)"><slot /><script>
    ${TABS_CONTEXT}
    const tabs = pp.context(globalThis.TabsCtx);
    const on = tabs.value === pp.props.value;
  </script></button>`,
  "src/components/TabPanel.html": `<div class="panel" role="tabpanel" data-value="{pp.props.value}" hidden="{tabs.value !== pp.props.value}"><slot /><script>
    ${TABS_CONTEXT}
    const tabs = pp.context(globalThis.TabsCtx);
  </script></div>`,
  "src/components/LazyPanel.html": `<div class="lazy" data-value="{pp.props.value}">
    <template pp-for="x in tabs.value === pp.props.value ? [1] : []"><div key="body" class="lazy-body"><slot /></div></template>
    <script>
      ${TABS_CONTEXT}
      const tabs = pp.context(globalThis.TabsCtx);
    </script>
  </div>`,
};

const active = () => texts(".tab.on");

describe("tabs whose parts the page writes as children", () => {
  it("switches from tabs at different depths, and keeps the state inside panels that are only hidden", async () => {
    app.mount({
      ...TABS,
      "src/app/index.html": `<main>
        <x-tabs default-value="b">
          <x-tab-list><x-tab value="a">A</x-tab><x-toolbar><x-tab value="b">B</x-tab></x-toolbar></x-tab-list>
          <section class="panels">
            <x-tab-panel value="a"><x-counter label="ca"></x-counter></x-tab-panel>
            <x-toolbar><div class="deep"><x-tab-panel value="b"><x-counter label="cb"></x-counter></x-tab-panel></div></x-toolbar>
          </section>
        </x-tabs>
      </main>`,
    });
    await settle();
    expect(active()).toEqual(["B"]);
    expect(hidden(".panel")).toEqual([true, false]);
    await click(".counter-inc", 1);
    await click(".tab", 0);
    expect(active()).toEqual(["A"]);
    expect($$(".tab").map((tab) => tab.getAttribute("aria-selected"))).toEqual(["true", "false"]);
    expect(hidden(".panel")).toEqual([false, true]);
    expect($(".tabs").dataset.value).toBe("a");
    await click(".toolbar-inc", 0);
    await click(".toolbar-inc", 1);
    await click(".counter-inc", 0);
    await click(".tab", 1);
    expect(active()).toEqual(["B"]);
    expect(hidden(".panel")).toEqual([true, false]);
    expect(texts(".counter")).toEqual(["ca:1+", "cb:1+"]);
    expect(log().filter((line) => line.startsWith("out"))).toEqual([]);
  });

  it("follows the page's value when controlled, also when the page refuses a change", async () => {
    app.mount({
      ...TABS,
      "src/app/index.html": `<main>
        <p class="said">{tab}/{changes}</p>
        <button class="go-c" onclick="setTab('c')">c</button>
        <button class="lock" onclick="setLocked(!locked)">lock</button>
        <x-tabs value="{tab}" on-change="{(next) => pick(next)}">
          <x-tab-list><x-tab value="a">A</x-tab><x-tab value="b">B</x-tab><x-tab value="c">C</x-tab></x-tab-list>
          <x-tab-panel value="a">pa</x-tab-panel><x-tab-panel value="b">pb</x-tab-panel><x-tab-panel value="c">pc {tab}</x-tab-panel>
        </x-tabs>
        <script>
          const [tab, setTab] = pp.state("a");
          const [changes, setChanges] = pp.state(0);
          const [locked, setLocked] = pp.state(false);
          const pick = (next) => { setChanges(changes + 1); if (!locked) setTab(next); };
        </script>
      </main>`,
    });
    await settle();
    expect(active()).toEqual(["A"]);
    await click(".tab", 1);
    expect(text(".said")).toBe("b/1");
    expect(active()).toEqual(["B"]);
    await click(".lock");
    await click(".tab", 0);
    expect(text(".said")).toBe("b/2");
    expect(active()).toEqual(["B"]);
    expect(hidden(".panel")).toEqual([true, false, true]);
    await click(".lock");
    await click(".go-c");
    expect(active()).toEqual(["C"]);
    expect(hidden(".panel")).toEqual([true, true, false]);
    expect(texts(".panel")[2]).toBe("pc c");
  });

  it("goes from controlled to uncontrolled and back, the tabs' own state kept meanwhile", async () => {
    app.mount({
      ...TABS,
      "src/app/index.html": `<main>
        <button class="go-c" onclick="setTab('c')">c</button>
        <button class="control" onclick="setControlled(!controlled)">control</button>
        <x-tabs value="{controlled ? tab : undefined}" on-change="{(next) => setTab(next)}">
          <x-tab value="a">A</x-tab><x-tab value="b">B</x-tab><x-tab value="c">C</x-tab>
        </x-tabs>
        <script>
          const [tab, setTab] = pp.state("a");
          const [controlled, setControlled] = pp.state(true);
        </script>
      </main>`,
    });
    await settle();
    await click(".tab", 1);
    expect(active()).toEqual(["B"]);
    await click(".go-c");
    expect(active()).toEqual(["C"]);
    await click(".control");
    expect(active()).toEqual(["B"]);
    await click(".tab", 0);
    expect(active()).toEqual(["A"]);
    await click(".go-c");
    expect(active()).toEqual(["A"]);
    await click(".control");
    expect(active()).toEqual(["C"]);
  });

  it("renders tabs and panels from a list: one added and selected at once, the active one removed, the order flipped", async () => {
    app.mount({
      ...TABS,
      "src/app/index.html": `<main>
        <button class="add" onclick="add()">add</button>
        <button class="drop" onclick="drop()">drop</button>
        <button class="flip" onclick="setList([...list].reverse())">flip</button>
        <x-tabs value="{tab}" on-change="{(next) => setTab(next)}">
          <x-tab-list><template pp-for="t in list"><x-tab key="{t.id}" value="{t.id}">{t.name}</x-tab></template></x-tab-list>
          <template pp-for="t in list"><x-tab-panel key="{t.id}" value="{t.id}"><x-counter label="{t.name}"></x-counter></x-tab-panel></template>
        </x-tabs>
        <script>
          const [list, setList] = pp.state([{ id: "a", name: "A" }, { id: "b", name: "B" }, { id: "c", name: "C" }]);
          const [tab, setTab] = pp.state("b");
          const add = () => { setList([...list, { id: "d", name: "D" }]); setTab("d"); };
          const drop = () => { const rest = list.filter((t) => t.id !== tab); setList(rest); setTab(rest[0].id); };
        </script>
      </main>`,
    });
    await settle();
    expect(active()).toEqual(["B"]);
    await click(".counter-inc", 1);
    await click(".add");
    expect(texts(".tab")).toEqual(["A", "B", "C", "D"]);
    expect(active()).toEqual(["D"]);
    expect(hidden(".panel")).toEqual([true, true, true, false]);
    await click(".counter-inc", 3);
    await click(".flip");
    expect(texts(".tab")).toEqual(["D", "C", "B", "A"]);
    expect(texts(".counter")).toEqual(["D:1+", "C:0+", "B:1+", "A:0+"]);
    expect(hidden(".panel")).toEqual([false, true, true, true]);
    await click(".drop");
    expect(texts(".tab")).toEqual(["C", "B", "A"]);
    expect(active()).toEqual(["C"]);
    expect(hidden(".panel")).toEqual([false, true, true]);
    expect(log().filter((line) => line.startsWith("out"))).toEqual(["out D"]);
    await click(".tab", 1);
    expect(active()).toEqual(["B"]);
    expect(texts(".counter")).toEqual(["C:0+", "B:1+", "A:0+"]);
  });

  it("mounts a lazy panel's children when its tab is chosen, a tab among them included, and starts them afresh each time", async () => {
    app.mount({
      ...TABS,
      "src/app/index.html": `<main>
        <p class="said">{note}</p>
        <x-tabs>
          <x-tab-list><x-tab value="a">A</x-tab><x-tab value="b">B</x-tab></x-tab-list>
          <x-lazy-panel value="a"><x-counter label="ca"></x-counter><x-tab value="b">next</x-tab></x-lazy-panel>
          <x-lazy-panel value="b"><x-counter label="cb"></x-counter><input class="note" value="{note}" oninput="setNote(event.target.value)"><x-tab value="a">back</x-tab></x-lazy-panel>
        </x-tabs>
        <script>const [note, setNote] = pp.state("");</script>
      </main>`,
    });
    await settle();
    expect(texts(".lazy-body")).toEqual(["ca:0+next"]);
    await click(".counter-inc");
    expect(texts(".lazy-body")).toEqual(["ca:1+next"]);
    await click(".lazy-body .tab");
    expect(texts(".lazy-body")).toEqual(["cb:0+back"]);
    expect(texts(".tab-list .tab.on")).toEqual(["B"]);
    await type(".note", "kept by the page");
    await click(".lazy-body .tab");
    expect(texts(".lazy-body")).toEqual(["ca:0+next"]);
    await click(".tab-list .tab", 1);
    expect($<HTMLInputElement>(".note").value).toBe("kept by the page");
    expect(text(".said")).toBe("kept by the page");
    expect(log()).toEqual(["in ca", "out ca", "in cb", "out cb", "in ca", "out ca", "in cb"]);
  });

  it("gives tabs inside a panel of other tabs their own value", async () => {
    app.mount({
      ...TABS,
      "src/app/index.html": `<main>
        <x-tabs default-value="b">
          <x-tab-list class="outer-list"><x-tab value="a">A</x-tab><x-tab value="b">B</x-tab></x-tab-list>
          <x-tab-panel value="a">pa</x-tab-panel>
          <x-tab-panel value="b">
            <x-tabs default-value="y">
              <x-tab value="x">X</x-tab><x-tab value="y">Y</x-tab><x-tab value="a">inner A</x-tab>
              <x-tab-panel value="x">px</x-tab-panel><x-tab-panel value="y">py</x-tab-panel><x-tab-panel value="a">inner pa</x-tab-panel>
            </x-tabs>
          </x-tab-panel>
        </x-tabs>
      </main>`,
    });
    await settle();
    expect(active()).toEqual(["B", "Y"]);
    await click(".tab", 4);
    expect(active()).toEqual(["B", "inner A"]);
    expect(hidden(".panel")).toEqual([true, false, true, true, false]);
    await click(".tab", 0);
    expect(active()).toEqual(["A", "inner A"]);
    expect(hidden(".panel")).toEqual([false, true, true, true, false]);
    await click(".tab", 2);
    expect(active()).toEqual(["A", "X"]);
    expect($$(".tabs").map((el) => el.dataset.value)).toEqual(["a", "x"]);
  });

  it("reaches parts two holders away, the provider around another component's tag in the tabs' own markup", async () => {
    app.mount({
      ...TABS,
      "src/components/TabsCard.html": `<div class="tabs-card"><button type="button" class="card-inc" onclick="setN(n + 1)">{n}</button>
        <globalThis.TabsCtx.Provider value="{ctx}"><x-toolbar><div class="card-in"><x-tab value="{first}">first</x-tab><slot /></div></x-toolbar></globalThis.TabsCtx.Provider>
        <script>
          ${TABS_CONTEXT}
          const [n, setN] = pp.state(0);
          const [value, setValue] = pp.state("b");
          const first = "a";
          const ctx = pp.memo(() => ({ value, select: setValue }), [value]);
        </script>
      </div>`,
      "src/components/Workspace.html": `<section class="workspace"><x-tabs-card><h2 class="workspace-title">{pp.props.title}</h2><slot /></x-tabs-card></section>`,
      "src/app/index.html": `<main>
        <button class="page-inc" onclick="setCount(count + 1)">+</button>
        <x-workspace title="{'W' + count}">
          <x-tab-list><x-tab value="a">A{count}</x-tab><x-tab value="b">B{count}</x-tab></x-tab-list>
          <x-tab-panel value="a"><x-counter label="{'ca' + count}"></x-counter></x-tab-panel>
          <x-tab-panel value="b"><x-counter label="{'cb' + count}"></x-counter></x-tab-panel>
        </x-workspace>
        <script>const [count, setCount] = pp.state(0);</script>
      </main>`,
    });
    await settle();
    expect(active()).toEqual(["B0"]);
    await click(".counter-inc", 1);
    await click(".tab-list .tab", 0);
    expect(active()).toEqual(["first", "A0"]);
    expect(hidden(".panel")).toEqual([false, true]);
    await click(".page-inc");
    await click(".card-inc");
    await click(".toolbar-inc");
    expect(text(".workspace-title")).toBe("W1");
    expect(active()).toEqual(["first", "A1"]);
    await click(".tab-list .tab", 1);
    expect(active()).toEqual(["B1"]);
    expect(texts(".counter")).toEqual(["ca1:0+", "cb1:1+"]);
    await click(".card-in > x-tab .tab");
    expect(active()).toEqual(["first", "A1"]);
  });

  it("reads the tabs from a consumer a part writes in its own markup", async () => {
    app.mount({
      ...TABS,
      "src/components/Crumb.html": `<i class="crumb">{pp.props.at} of {tabs.value}<script>
        ${TABS_CONTEXT}
        const tabs = pp.context(globalThis.TabsCtx);
      </script></i>`,
      "src/components/TitledPanel.html": `<x-tab-panel value="{pp.props.value}"><x-crumb at="{pp.props.value}"></x-crumb><div class="titled"><slot /></div></x-tab-panel>`,
      "src/app/index.html": `<main>
        <x-tabs>
          <x-tab value="a">A</x-tab><x-tab value="b">B</x-tab>
          <x-titled-panel value="a">body a <x-crumb at="page"></x-crumb></x-titled-panel>
          <x-titled-panel value="b">body b</x-titled-panel>
        </x-tabs>
        <x-crumb at="outside"></x-crumb>
      </main>`,
    });
    await settle();
    expect(texts(".crumb")).toEqual(["a of a", "page of a", "b of a", "outside of"]);
    expect(hidden(".panel")).toEqual([false, true]);
    await click(".tab", 1);
    expect(texts(".crumb")).toEqual(["a of b", "page of b", "b of b", "outside of"]);
    expect(hidden(".panel")).toEqual([true, false]);
  });

  it("selects the first tab that registered when the page names none", async () => {
    app.mount({
      ...COUNTER,
      "src/components/AutoTabs.html": `<div class="tabs" data-value="{value ?? ''}">
        <globalThis.TabsCtx.Provider value="{ctx}"><slot /></globalThis.TabsCtx.Provider>
        <script>
          ${TABS_CONTEXT}
          const [value, setValue] = pp.state(null);
          const [known, setKnown] = pp.state([]);
          const register = (name) => {
            setKnown((now) => [...now, name]);
            return () => setKnown((now) => now.filter((other) => other !== name));
          };
          pp.effect(() => {
            if (known.length && !known.includes(value)) setValue(known[0]);
          }, [known, value]);
          const ctx = pp.memo(() => ({ value, select: setValue, register }), [value]);
        </script>
      </div>`,
      "src/components/AutoTab.html": `<button type="button" class="tab {tabs.value === pp.props.value ? 'on' : ''}" onclick="tabs.select(pp.props.value)"><slot /><script>
        ${TABS_CONTEXT}
        const tabs = pp.context(globalThis.TabsCtx);
        pp.effect(() => tabs.register(pp.props.value), [pp.props.value]);
      </script></button>`,
      "src/app/index.html": `<main>
        <button class="drop" onclick="setList(list.slice(1))">drop</button>
        <x-auto-tabs>
          <x-toolbar><template pp-for="name in list"><x-auto-tab key="{name}" value="{name}">{name}</x-auto-tab></template></x-toolbar>
          <x-auto-tab value="last">last</x-auto-tab>
        </x-auto-tabs>
        <script>const [list, setList] = pp.state(["one", "two"]);</script>
      </main>`,
    });
    await settle();
    expect(active()).toEqual(["one"]);
    await click(".tab", 1);
    expect(active()).toEqual(["two"]);
    await click(".drop");
    expect(active()).toEqual(["two"]);
    await click(".drop");
    await settle();
    expect(texts(".tab")).toEqual(["last"]);
    expect(active()).toEqual(["last"]);
  });

  it("swaps a panel's kind under <x-dynamic>, each kind reading the tabs", async () => {
    app.mount({
      ...TABS,
      "src/app/index.html": `<!-- import { TabPanel, LazyPanel } from "@/components" -->
      <main>
        <button class="swap" onclick="setKind(kind === 'TabPanel' ? 'LazyPanel' : 'TabPanel')">swap</button>
        <x-tabs>
          <x-tab value="a">A</x-tab><x-tab value="b">B</x-tab>
          <x-dynamic is="{kind}" value="a"><x-counter label="ca"></x-counter></x-dynamic>
          <x-dynamic is="{kind}" value="b"><x-counter label="cb"></x-counter></x-dynamic>
        </x-tabs>
        <script>const [kind, setKind] = pp.state("TabPanel");</script>
      </main>`,
    });
    await settle();
    expect(hidden(".panel")).toEqual([false, true]);
    expect(texts(".counter")).toEqual(["ca:0+", "cb:0+"]);
    await click(".swap");
    expect($$(".panel")).toHaveLength(0);
    expect(texts(".lazy-body")).toEqual(["ca:0+"]);
    await click(".tab", 1);
    expect(texts(".lazy-body")).toEqual(["cb:0+"]);
    await click(".swap");
    expect(hidden(".panel")).toEqual([true, false]);
    expect(texts(".counter")).toEqual(["ca:0+", "cb:0+"]);
  });
});

// ---------------------------------------------------------------- accordion

const ACCORDION = {
  ...COUNTER,
  "src/components/Accordion.html": `<div class="accordion" data-open="{open.join(',')}">
    <globalThis.AccordionCtx.Provider value="{api}"><slot /></globalThis.AccordionCtx.Provider>
    <script>
      globalThis.AccordionCtx ??= pp.createContext(null);
      const [open, setOpen] = pp.state(pp.props.defaultOpen ?? []);
      const multiple = !!pp.props.multiple;
      const toggle = (name) => setOpen((now) => (now.includes(name) ? now.filter((other) => other !== name) : multiple ? [...now, name] : [name]));
      const api = pp.memo(() => ({ open, toggle }), [open, multiple]);
      pp.effect(() => { if (pp.props.onChange) pp.props.onChange(open); }, [open]);
    </script>
  </div>`,
  "src/components/AccordionItem.html": `<section class="item {isOpen ? 'open' : ''}">
    <h3><button type="button" class="item-head" aria-expanded="{isOpen ? 'true' : 'false'}" onclick="accordion.toggle(pp.props.name)">{pp.props.title}</button></h3>
    <template pp-for="x in isOpen ? [1] : []"><div key="body" class="item-body"><slot /></div></template>
    <script>
      const accordion = pp.context(globalThis.AccordionCtx);
      const isOpen = accordion.open.includes(pp.props.name);
    </script>
  </section>`,
};

const openItems = () => $$(".item").map((item) => item.classList.contains("open"));

describe("an accordion whose items the page writes", () => {
  it("opens one at a time, or several, and follows the prop that says which as it changes", async () => {
    app.mount({
      ...ACCORDION,
      "src/app/index.html": `<main>
        <button class="multi" onclick="setMulti(!multi)">multi</button>
        <x-accordion multiple="{multi}" default-open="{['a']}">
          <x-accordion-item name="a" title="A">body a</x-accordion-item>
          <x-toolbar><x-accordion-item name="b" title="B">body b</x-accordion-item></x-toolbar>
          <x-accordion-item name="c" title="C">body c</x-accordion-item>
        </x-accordion>
        <script>const [multi, setMulti] = pp.state(false);</script>
      </main>`,
    });
    await settle();
    expect(openItems()).toEqual([true, false, false]);
    expect(texts(".item-body")).toEqual(["body a"]);
    await click(".item-head", 1);
    expect(openItems()).toEqual([false, true, false]);
    await click(".multi");
    await click(".item-head", 2);
    await click(".item-head", 0);
    expect(openItems()).toEqual([true, true, true]);
    expect($(".accordion").dataset.open).toBe("b,c,a");
    await click(".item-head", 1);
    expect(openItems()).toEqual([true, false, true]);
    await click(".multi");
    await click(".item-head", 1);
    expect(openItems()).toEqual([false, true, false]);
    expect(texts(".item-body")).toEqual(["body b"]);
    expect($$(".item-head").map((head) => head.getAttribute("aria-expanded"))).toEqual(["false", "true", "false"]);
  });

  it("keeps each open item's body through a reorder, and goes on when an open item is removed", async () => {
    app.mount({
      ...ACCORDION,
      "src/app/index.html": `<main>
        <p class="said">{told.join(",")}</p>
        <button class="flip" onclick="setFaqs([...faqs].reverse())">flip</button>
        <button class="drop" onclick="setFaqs(faqs.filter((faq) => faq.id !== 'b'))">drop</button>
        <button class="back" onclick="setFaqs([...faqs, { id: 'b', q: 'B again' }])">back</button>
        <x-accordion multiple on-change="{(open) => setTold(open)}">
          <template pp-for="(faq, i) in faqs">
            <x-accordion-item key="{faq.id}" name="{faq.id}" title="{i + 1 + '. ' + faq.q}"><x-counter label="{faq.id}"></x-counter> answer {faq.q} at {i}</x-accordion-item>
          </template>
        </x-accordion>
        <script>
          const [faqs, setFaqs] = pp.state([{ id: "a", q: "A?" }, { id: "b", q: "B?" }, { id: "c", q: "C?" }]);
          const [told, setTold] = pp.state([]);
        </script>
      </main>`,
    });
    await settle();
    await click(".item-head", 1);
    await click(".item-head", 2);
    expect(text(".said")).toBe("b,c");
    await click(".counter-inc", 0);
    await click(".counter-inc", 0);
    await click(".counter-inc", 1);
    expect(texts(".item-body")).toEqual(["b:2+ answer B? at 1", "c:1+ answer C? at 2"]);
    await click(".flip");
    expect(texts(".item-head")).toEqual(["1. C?", "2. B?", "3. A?"]);
    expect(openItems()).toEqual([true, true, false]);
    expect(texts(".item-body")).toEqual(["c:1+ answer C? at 0", "b:2+ answer B? at 1"]);
    await click(".drop");
    expect(texts(".item-head")).toEqual(["1. C?", "2. A?"]);
    expect(openItems()).toEqual([true, false]);
    expect(log().filter((line) => line.startsWith("out"))).toEqual(["out b"]);
    await click(".item-head", 1);
    expect(openItems()).toEqual([true, true]);
    expect(texts(".item-body")).toEqual(["c:1+ answer C? at 0", "a:0+ answer A? at 1"]);
    await click(".back");
    expect(openItems()).toEqual([true, true, true]);
    expect(texts(".item-body")[2]).toBe("b:0+ answer B again at 2");
  });

  it("toggles items a render prop writes, each row's body reading the item it was handed", async () => {
    app.mount({
      ...ACCORDION,
      "src/app/index.html": `<main>
        <button class="more" onclick="setFaqs([...faqs, { id: 'c', q: 'C?' }])">more</button>
        <button class="shout" onclick="setLoud(!loud)">shout</button>
        <x-accordion>
          <x-each items="{faqs}">
            <template let="item, index"><x-accordion-item name="{item.id}" title="{item.q}"><b class="answer">{index}:{loud ? item.q.toUpperCase() : item.q}</b></x-accordion-item></template>
          </x-each>
        </x-accordion>
        <script>
          const [faqs, setFaqs] = pp.state([{ id: "a", q: "a?" }, { id: "b", q: "b?" }]);
          const [loud, setLoud] = pp.state(false);
        </script>
      </main>`,
    });
    await settle();
    await click(".item-head", 1);
    expect(texts(".answer")).toEqual(["1:b?"]);
    await click(".shout");
    expect(texts(".answer")).toEqual(["1:B?"]);
    await click(".more");
    await click(".item-head", 2);
    expect(openItems()).toEqual([false, false, true]);
    expect(texts(".answer")).toEqual(["2:C?"]);
  });
});

// ---------------------------------------------------------------- a context of callbacks

describe("a context object holding callbacks", () => {
  it("adds to the page's list from a dialog, a loop row, a render prop and <x-dynamic>, each with the newest callback", async () => {
    app.mount({
      ...COUNTER,
      ...MODAL,
      "src/components/AddButton.html": `<button type="button" class="add" data-sku="{pp.props.sku}" onclick="cart.add(pp.props.sku)">{pp.props.sku} ({cart.items.length})<script>
        const cart = pp.context(globalThis.CartCtx);
      </script></button>`,
      "src/components/CartCount.html": `<output class="cart-count">{cart.items.join(",")}<script>const cart = pp.context(globalThis.CartCtx);</script></output>`,
      "src/app/index.html": `<!-- import { AddButton, CartCount } from "@/components" -->
      <main>
        <button class="open" onclick="setOpen(true)">open</button>
        <button class="swap" onclick="setKind(kind === 'AddButton' ? 'CartCount' : 'AddButton')">swap</button>
        <globalThis.CartCtx.Provider value="{cart}">
          <x-cart-count></x-cart-count>
          <x-modal title="Add" open="{open}" on-close="{() => setOpen(false)}"><x-toolbar><x-add-button sku="modal"></x-add-button></x-toolbar></x-modal>
          <ul><template pp-for="sku in skus"><li key="{sku}"><x-add-button sku="{sku}"></x-add-button></li></template></ul>
          <x-each items="{skus}"><template let="item"><x-add-button sku="{'rp-' + item}"></x-add-button></template></x-each>
          <div class="chosen"><x-dynamic is="{kind}" sku="dyn"></x-dynamic></div>
        </globalThis.CartCtx.Provider>
        <script>
          globalThis.CartCtx ??= pp.createContext(null);
          const [open, setOpen] = pp.state(false);
          const [kind, setKind] = pp.state("AddButton");
          const [skus] = pp.state(["x", "y"]);
          const [items, setItems] = pp.state([]);
          const cart = { items, add: (sku) => setItems([...items, sku]) };
        </script>
      </main>`,
    });
    await settle();
    await click(".open");
    await click(".modal .add");
    await click("li .add", 1);
    await click(".each-row .add", 0);
    await click(".chosen .add");
    await click(".modal .add");
    expect(text(".cart-count")).toBe("modal,y,rp-x,dyn,modal");
    expect(texts(".add")).toEqual(["modal (5)", "x (5)", "y (5)", "rp-x (5)", "rp-y (5)", "dyn (5)"]);
    await click(".swap");
    expect(text(".chosen")).toBe("modal,y,rp-x,dyn,modal");
    await click("li .add", 0);
    expect(texts(".cart-count")).toEqual(["modal,y,rp-x,dyn,modal,x", "modal,y,rp-x,dyn,modal,x"]);
    expect(isOpen(".modal")).toBe(true);
  });

  it("changes the order of keyed consumers and the value they read in one update", async () => {
    app.mount({
      ...COUNTER,
      "src/components/Price.html": `<span class="price">{pp.props.name} {shop.rate * pp.props.amount}{shop.unit}:{n}<button type="button" class="price-inc" onclick="setN(n + 1)">+</button><button type="button" class="price-up" onclick="shop.promote(pp.props.name)">up</button><script>
        const shop = pp.context(globalThis.CartCtx);
        const [n, setN] = pp.state(0);
      </script></span>`,
      "src/app/index.html": `<main>
        <button class="both" onclick="setShop({ rate: shop.rate * 2, unit: '$', rows: [...shop.rows].reverse() })">both</button>
        <globalThis.CartCtx.Provider value="{value}">
          <x-toolbar><template pp-for="row in shop.rows"><x-price key="{row.name}" name="{row.name}" amount="{row.amount}"></x-price></template></x-toolbar>
        </globalThis.CartCtx.Provider>
        <script>
          globalThis.CartCtx ??= pp.createContext(null);
          const [shop, setShop] = pp.state({ rate: 1, unit: "€", rows: [{ name: "a", amount: 1 }, { name: "b", amount: 2 }, { name: "c", amount: 3 }] });
          const promote = (name) => setShop((now) => ({ ...now, rate: now.rate + 1, rows: [now.rows.find((row) => row.name === name), ...now.rows.filter((row) => row.name !== name)] }));
          const value = pp.memo(() => ({ rate: shop.rate, unit: shop.unit, promote }), [shop.rate, shop.unit]);
        </script>
      </main>`,
    });
    await settle();
    await click(".price-inc", 2);
    expect(texts(".price")).toEqual(["a 1€:0+up", "b 2€:0+up", "c 3€:1+up"]);
    await click(".both");
    expect(texts(".price")).toEqual(["c 6$:1+up", "b 4$:0+up", "a 2$:0+up"]);
    await click(".price-up", 2);
    expect(texts(".price")).toEqual(["a 3$:0+up", "c 9$:1+up", "b 6$:0+up"]);
  });
});

// ---------------------------------------------------------------- several contexts

const SCOPES = {
  "src/components/ThemeScope.html": `<div class="theme-scope"><button type="button" class="theme-next" onclick="setTheme(theme + '!')">{theme}</button>
    <globalThis.ThemeCtx.Provider value="{theme}"><slot /></globalThis.ThemeCtx.Provider>
    <script>const [theme, setTheme] = pp.state(pp.props.theme);</script>
  </div>`,
  "src/components/LocaleScope.html": `<div class="locale-scope"><button type="button" class="locale-next" onclick="setLang(lang + '+')">{lang}</button>
    <globalThis.LocaleCtx.Provider value="{locale}"><slot /></globalThis.LocaleCtx.Provider>
    <script>
      const [lang, setLang] = pp.state(pp.props.lang);
      const locale = pp.memo(() => ({ lang, greet: (name) => lang + " " + name }), [lang]);
    </script>
  </div>`,
  "src/components/Label.html": `<span class="label">{theme}/{locale.greet(pp.props.name)}<script>
    const theme = pp.context(globalThis.ThemeCtx);
    const locale = pp.context(globalThis.LocaleCtx);
    edgeLog.push("label " + pp.props.name);
  </script></span>`,
};
const SCOPE_CONTEXTS = `globalThis.ThemeCtx ??= pp.createContext("plain"); globalThis.LocaleCtx ??= pp.createContext({ lang: "xx", greet: (name) => "xx " + name });`;

describe("several contexts at once", () => {
  it("gives a consumer of two the nearest provider of each, through providers nested in turn", async () => {
    app.mount({
      ...COUNTER,
      ...SCOPES,
      "src/app/index.html": `<main>
        <x-label name="0"></x-label>
        <x-theme-scope theme="dark">
          <x-label name="1"></x-label>
          <x-locale-scope lang="en">
            <x-label name="2"></x-label>
            <x-theme-scope theme="light">
              <x-toolbar><x-label name="3"></x-label></x-toolbar>
              <x-locale-scope lang="fr"><x-label name="4"></x-label></x-locale-scope>
            </x-theme-scope>
            <x-label name="5"></x-label>
          </x-locale-scope>
        </x-theme-scope>
        <script>${SCOPE_CONTEXTS}</script>
      </main>`,
    });
    await settle();
    expect(texts(".label")).toEqual(["plain/xx 0", "dark/xx 1", "dark/en 2", "light/en 3", "light/fr 4", "dark/en 5"]);
    await click(".theme-next", 0);
    expect(texts(".label")).toEqual(["plain/xx 0", "dark!/xx 1", "dark!/en 2", "light/en 3", "light/fr 4", "dark!/en 5"]);
    await click(".locale-next", 0);
    expect(texts(".label")).toEqual(["plain/xx 0", "dark!/xx 1", "dark!/en+ 2", "light/en+ 3", "light/fr 4", "dark!/en+ 5"]);
    await click(".theme-next", 1);
    await click(".locale-next", 1);
    expect(texts(".label")).toEqual(["plain/xx 0", "dark!/xx 1", "dark!/en+ 2", "light!/en+ 3", "light!/fr+ 4", "dark!/en+ 5"]);
  });

  it("renders a consumer again only for the contexts it reads when a memoized value holds", async () => {
    app.mount({
      ...COUNTER,
      ...SCOPES,
      "src/components/Busy.html": `<div class="busy"><button type="button" class="busy-inc" onclick="setN(n + 1)">{n}</button>
        <globalThis.LocaleCtx.Provider value="{locale}"><slot /></globalThis.LocaleCtx.Provider>
        <script>
          const [n, setN] = pp.state(0);
          const locale = pp.memo(() => ({ lang: "de", greet: (name) => "de " + name }), []);
        </script>
      </div>`,
      "src/app/index.html": `<main>
        <x-theme-scope theme="dark"><x-busy><x-label name="a"></x-label></x-busy></x-theme-scope>
        <script>${SCOPE_CONTEXTS}</script>
      </main>`,
    });
    await settle();
    expect(texts(".label")).toEqual(["dark/de a"]);
    const before = log().length;
    await click(".busy-inc");
    await click(".busy-inc");
    expect(text(".busy-inc")).toBe("2");
    expect(log().length).toBe(before);
    await click(".theme-next");
    expect(texts(".label")).toEqual(["dark!/de a"]);
    expect(log().length).toBe(before + 1);
  });

  it("falls back to the default when a component stops wrapping its children in the provider", async () => {
    app.mount({
      ...COUNTER,
      ...SCOPES,
      "src/components/MaybeTheme.html": `<div class="maybe">
        <template pp-for="x in pp.props.on ? [1] : []"><globalThis.ThemeCtx.Provider value="{pp.props.theme}"><div key="on" class="with"><slot /></div></globalThis.ThemeCtx.Provider></template>
        <template pp-for="x in pp.props.on ? [] : [1]"><div key="off" class="without"><slot /></div></template>
      </div>`,
      "src/app/index.html": `<main>
        <button class="toggle" onclick="setOn(!on)">toggle</button>
        <button class="next" onclick="setTheme(theme + '!')">next</button>
        <x-theme-scope theme="outer">
          <x-maybe-theme on="{on}" theme="{theme}"><x-label name="in"></x-label><x-counter label="c"></x-counter></x-maybe-theme>
        </x-theme-scope>
        <script>${SCOPE_CONTEXTS}
          const [on, setOn] = pp.state(true);
          const [theme, setTheme] = pp.state("inner");
        </script>
      </main>`,
    });
    await settle();
    expect(text(".with .label")).toBe("inner/xx in");
    await click(".counter-inc");
    await click(".next");
    expect(text(".with")).toBe("inner!/xx inc:1+");
    await click(".toggle");
    expect($$(".with")).toHaveLength(0);
    expect(text(".without")).toBe("outer/xx inc:0+");
    await click(".theme-next");
    expect(text(".without .label")).toBe("outer!/xx in");
    await click(".toggle");
    expect(text(".with .label")).toBe("inner!/xx in");
    await click(".next");
    expect(text(".with .label")).toBe("inner!!/xx in");
  });
});

// ---------------------------------------------------------------- parts that register themselves

const GROUP = {
  ...COUNTER,
  "src/components/FieldGroup.html": `<fieldset class="group"><legend class="group-says">{pp.props.label}: {names.length} [{names.join(",")}]</legend>
    <globalThis.GroupCtx.Provider value="{api}"><slot /></globalThis.GroupCtx.Provider>
    <script>
      globalThis.GroupCtx ??= pp.createContext(null);
      const [names, setNames] = pp.state([]);
      const api = pp.memo(() => ({
        register(name) {
          setNames((now) => [...now, name]);
          return () => setNames((now) => now.filter((other) => other !== name));
        },
      }), []);
    </script>
  </fieldset>`,
  "src/components/Field.html": `<label class="field">{pp.props.name} <input class="field-input" name="{pp.props.name}"><script>
    const group = pp.context(globalThis.GroupCtx);
    pp.effect(() => group.register(pp.props.name), [pp.props.name]);
    edgeLog.push("field " + pp.props.name);
  </script></label>`,
};

describe("parts that register with their parent through the context", () => {
  it("counts fields at every depth, as rows are added, renamed, moved and removed", async () => {
    app.mount({
      ...GROUP,
      "src/app/index.html": `<main>
        <button class="more" onclick="setRows([...rows, 'r' + rows.length])">more</button>
        <button class="flip" onclick="setRows([...rows].reverse())">flip</button>
        <button class="fewer" onclick="setRows(rows.slice(1))">fewer</button>
        <button class="rename" onclick="setFirst(first + '2')">rename</button>
        <x-field-group label="G">
          <x-field name="{first}"></x-field>
          <x-toolbar><div class="rows"><template pp-for="row in rows"><x-field key="{row}" name="{row}"></x-field></template></div></x-toolbar>
        </x-field-group>
        <script>
          const [rows, setRows] = pp.state(["r0", "r1"]);
          const [first, setFirst] = pp.state("first");
        </script>
      </main>`,
    });
    await settle();
    expect(text(".group-says")).toBe("G: 3 [first,r0,r1]");
    const renders = log().length;
    await click(".toolbar-inc");
    expect(log().length).toBe(renders);
    await click(".more");
    expect(text(".group-says")).toBe("G: 4 [first,r0,r1,r2]");
    await type(".field-input", "typed", 1);
    await click(".flip");
    expect(text(".group-says")).toBe("G: 4 [first,r0,r1,r2]");
    expect(texts(".rows .field")).toEqual(["r2", "r1", "r0"]);
    expect($$<HTMLInputElement>(".field-input").map((input) => input.value)).toEqual(["", "", "", "typed"]);
    await click(".rename");
    expect(text(".group-says")).toBe("G: 4 [r0,r1,r2,first2]");
    await click(".fewer");
    expect(text(".group-says")).toBe("G: 3 [r0,r1,first2]");
  });

  it("moves a field's registration with it from one group to the other, and lets a whole group go", async () => {
    app.mount({
      ...GROUP,
      "src/app/index.html": `<main>
        <button class="move" onclick="setHome(home === 'left' ? 'right' : 'left')">move</button>
        <button class="drop" onclick="setGroups(['right'])">drop</button>
        <template pp-for="side in groups">
          <x-field-group key="{side}" label="{side}">
            <x-field name="{side + '-own'}"></x-field>
            <template pp-for="x in home === side ? [1] : []"><x-field key="guest" name="guest"></x-field></template>
          </x-field-group>
        </template>
        <script>
          const [groups, setGroups] = pp.state(["left", "right"]);
          const [home, setHome] = pp.state("left");
        </script>
      </main>`,
    });
    await settle();
    expect(texts(".group-says")).toEqual(["left: 2 [left-own,guest]", "right: 1 [right-own]"]);
    await click(".move");
    expect(texts(".group-says")).toEqual(["left: 1 [left-own]", "right: 2 [right-own,guest]"]);
    await click(".move");
    expect(texts(".group-says")).toEqual(["left: 2 [left-own,guest]", "right: 1 [right-own]"]);
    await click(".drop");
    expect(texts(".group-says")).toEqual(["right: 1 [right-own]"]);
    await click(".move");
    expect(texts(".group-says")).toEqual(["right: 2 [right-own,guest]"]);
  });
});

// ---------------------------------------------------------------- native controls in compounds

describe("a controlled or uncontrolled field around a native input", () => {
  const FILES = {
    "src/components/TextField.html": `<label class="text-field">{pp.props.label}
      <input class="text-input" value="{value}" oninput="change(event.target.value)">
      <script>
        const [own, setOwn] = pp.state(pp.props.defaultValue ?? "");
        const value = pp.props.value ?? own;
        const change = (next) => { setOwn(next); if (pp.props.onChange) pp.props.onChange(next); };
      </script>
    </label>`,
    "src/app/index.html": `<main>
      <p class="said">{name}</p>
      <button class="control" onclick="setControlled(!controlled)">control</button>
      <x-text-field label="Name" default-value="start" value="{controlled ? name : undefined}" on-change="{(next) => setName(next.slice(0, 3))}"></x-text-field>
      <script>
        const [name, setName] = pp.state("Ada");
        const [controlled, setControlled] = pp.state(false);
      </script>
    </main>`,
  };

  it("keeps what is typed while it owns the value, and what the page took once the page does", async () => {
    app.mount(FILES);
    await settle();
    const input = $<HTMLInputElement>(".text-input");
    expect(input.value).toBe("start");
    await type(".text-input", "Grace Hopper");
    expect(input.value).toBe("Grace Hopper");
    expect(text(".said")).toBe("Gra");
    await click(".control");
    expect(input.value).toBe("Gra");
    await type(".text-input", "Barbara");
    expect(input.value).toBe("Bar");
    expect(text(".said")).toBe("Bar");
    await click(".control");
    expect(input.value).toBe("Barbara");
    expect($(".text-input")).toBe(input);
  });
});

const RADIO = {
  ...COUNTER,
  "src/components/RadioGroup.html": `<div class="radio-group" role="radiogroup" data-value="{pp.props.value}">
    <globalThis.RadioCtx.Provider value="{group}"><slot /></globalThis.RadioCtx.Provider>
    <script>
      globalThis.RadioCtx ??= pp.createContext(null);
      const group = pp.memo(() => ({ name: pp.props.name, value: pp.props.value, change: (next) => pp.props.onChange(next) }), [pp.props.name, pp.props.value]);
    </script>
  </div>`,
  "src/components/Radio.html": `<label class="radio"><input type="radio" class="radio-input" name="{group.name}" value="{pp.props.value}" checked="{group.value === pp.props.value}" onchange="group.change(pp.props.value)"> <slot /><script>
    const group = pp.context(globalThis.RadioCtx);
  </script></label>`,
  "src/app/index.html": `<main>
    <p class="said">{color}</p>
    <button class="lock" onclick="setLocked(!locked)">lock</button>
    <button class="more" onclick="setExtra([...extra, 'pink'])">more</button>
    <form class="form">
      <x-radio-group name="color" value="{color}" on-change="{(next) => pick(next)}">
        <x-radio value="red">Red</x-radio>
        <x-toolbar><x-radio value="green">Green {color === 'green' ? '(yes)' : ''}</x-radio></x-toolbar>
        <template pp-for="name in extra"><x-radio key="{name}" value="{name}">{name}</x-radio></template>
      </x-radio-group>
    </form>
    <script>
      const [color, setColor] = pp.state("red");
      const [locked, setLocked] = pp.state(false);
      const [extra, setExtra] = pp.state(["blue"]);
      const pick = (next) => { if (!locked) setColor(next); };
    </script>
  </main>`,
};
const checked = () => $$<HTMLInputElement>(".radio-input").map((input) => input.checked);
const formValue = () => new FormData($<HTMLFormElement>(".form")).get("color");

describe("a radio group around native radios", () => {
  it("checks the radio the page's value names, from radios at any depth and in a loop", async () => {
    app.mount(RADIO);
    await settle();
    expect(checked()).toEqual([true, false, false]);
    expect(formValue()).toBe("red");
    await click(".radio-input", 1);
    expect(text(".said")).toBe("green");
    expect(checked()).toEqual([false, true, false]);
    expect(texts(".radio")[1]).toBe("Green (yes)");
    await click(".more");
    await click(".radio-input", 3);
    expect(text(".said")).toBe("pink");
    expect(checked()).toEqual([false, false, false, true]);
    expect(formValue()).toBe("pink");
    expect($(".radio-group").dataset.value).toBe("pink");
  });
});

// ---------------------------------------------------------------- menu

describe("a menu whose items register with it", () => {
  const FILES = {
    ...COUNTER,
    "src/components/Menu.html": `<div class="menu" onkeydown="onKey(event)">
      <button type="button" class="menu-open" popovertarget="{id}">{pp.props.label} ({items.length})</button>
      <ul id="{id}" popover class="menu-list" pp-ref="list" role="menu"><globalThis.MenuCtx.Provider value="{menu}"><slot /></globalThis.MenuCtx.Provider></ul>
      <script>
        globalThis.MenuCtx ??= pp.createContext(null);
        const id = pp.id();
        const list = pp.ref(null);
        const [items, setItems] = pp.state([]);
        const [activeItem, setActiveItem] = pp.state(null);
        const register = (value) => {
          setItems((now) => [...now, value]);
          return () => setItems((now) => now.filter((other) => other !== value));
        };
        const select = (value) => {
          pp.props.onSelect(value);
          if (list.current.hidePopover) list.current.hidePopover();
        };
        const onKey = (event) => {
          if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
          const order = Array.from(list.current.querySelectorAll("[data-item]")).map((el) => el.dataset.item);
          const at = order.indexOf(activeItem);
          const step = event.key === "ArrowDown" ? 1 : -1;
          setActiveItem(order[(at + step + order.length) % order.length]);
        };
        const menu = pp.memo(() => ({ activeItem, register, select }), [activeItem]);
      </script>
    </div>`,
    "src/components/MenuItem.html": `<li class="menu-item {menu.activeItem === pp.props.value ? 'active' : ''}" role="menuitem" data-item="{pp.props.value}"><button type="button" class="menu-pick" onclick="menu.select(pp.props.value)"><slot /></button><script>
      const menu = pp.context(globalThis.MenuCtx);
      pp.effect(() => menu.register(pp.props.value), [pp.props.value]);
    </script></li>`,
    "src/app/index.html": `<main>
      <p class="said">{picked}</p>
      <button class="more" onclick="setActions(['undo', ...actions])">more</button>
      <button class="fewer" onclick="setActions(actions.filter((a) => a !== 'copy'))">fewer</button>
      <x-menu label="Edit" on-select="{(value) => setPicked(picked + value + ';')}">
        <template pp-for="action in actions"><x-menu-item key="{action}" value="{action}">{action} {picked.length}</x-menu-item></template>
        <x-toolbar><x-menu-item value="quit">quit</x-menu-item></x-toolbar>
      </x-menu>
      <script>
        const [picked, setPicked] = pp.state("");
        const [actions, setActions] = pp.state(["copy", "paste"]);
      </script>
    </main>`,
  };
  const key = async (name: string) => {
    $(".menu-list").dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true }));
    await settle();
  };

  it("counts its items, moves the active one by the keyboard in the order on screen, and tells the page what was picked", async () => {
    app.mount(FILES);
    await settle();
    expect(text(".menu-open")).toBe("Edit (3)");
    expect($(".menu-open").getAttribute("popovertarget")).toBe($(".menu-list").id);
    await key("ArrowDown");
    expect(texts(".menu-item.active")).toEqual(["copy 0"]);
    await key("ArrowUp");
    expect(texts(".menu-item.active")).toEqual(["quit"]);
    await click(".menu-pick", 1);
    await click(".menu-pick", 2);
    expect(text(".said")).toBe("paste;quit;");
    expect(texts(".menu-item")).toEqual(["copy 11", "paste 11", "quit"]);
    await click(".more");
    expect(text(".menu-open")).toBe("Edit (4)");
    await key("ArrowDown");
    expect(texts(".menu-item.active")).toEqual(["undo 11"]);
    await key("ArrowDown");
    expect(texts(".menu-item.active")).toEqual(["copy 11"]);
    await click(".fewer");
    expect(text(".menu-open")).toBe("Edit (3)");
    expect(texts(".menu-item.active")).toEqual([]);
    await key("ArrowDown");
    expect(texts(".menu-item.active")).toEqual(["undo 11"]);
  });
});

// ---------------------------------------------------------------- disclosure per row

describe("a disclosure per row, its trigger and content written by the page", () => {
  it("keeps each row's open state through a reorder, the parts reading the row and the page", async () => {
    app.mount({
      ...COUNTER,
      "src/components/Disclosure.html": `<section class="disclosure" data-state="{open ? 'open' : 'closed'}">
        <globalThis.DisclosureCtx.Provider value="{value}"><slot /></globalThis.DisclosureCtx.Provider>
        <script>
          globalThis.DisclosureCtx ??= pp.createContext(null);
          const [open, setOpen] = pp.state(false);
          const value = pp.memo(() => ({ open, toggle: () => setOpen((now) => !now) }), [open]);
        </script>
      </section>`,
      "src/components/DisclosureTrigger.html": `<button type="button" class="trigger" aria-expanded="{disclosure.open ? 'true' : 'false'}" onclick="disclosure.toggle()"><slot /><script>
        const disclosure = pp.context(globalThis.DisclosureCtx);
      </script></button>`,
      "src/components/DisclosureContent.html": `<div class="content" hidden="{!disclosure.open}"><slot /><script>
        const disclosure = pp.context(globalThis.DisclosureCtx);
      </script></div>`,
      "src/app/index.html": `<main>
        <p class="said">{picked}</p>
        <button class="flip" onclick="setRows([...rows].reverse())">flip</button>
        <button class="rename" onclick="setRows(rows.map((row) => ({ ...row, name: row.name + '!' })))">rename</button>
        <template pp-for="(row, i) in rows">
          <x-disclosure key="{row.id}">
            <h4 class="head"><x-disclosure-trigger>{i}. {row.name}</x-disclosure-trigger></h4>
            <x-toolbar><x-disclosure-content><x-counter label="{row.name}"></x-counter><button class="pick" onclick="setPicked(row.name)">pick</button></x-disclosure-content></x-toolbar>
          </x-disclosure>
        </template>
        <script>
          const [rows, setRows] = pp.state([{ id: 1, name: "a" }, { id: 2, name: "b" }, { id: 3, name: "c" }]);
          const [picked, setPicked] = pp.state("");
        </script>
      </main>`,
    });
    await settle();
    await click(".trigger", 1);
    await click(".counter-inc", 1);
    expect(hidden(".content")).toEqual([true, false, true]);
    await click(".flip");
    expect(texts(".trigger")).toEqual(["0. c", "1. b", "2. a"]);
    expect(hidden(".content")).toEqual([true, false, true]);
    await click(".trigger", 2);
    await click(".rename");
    expect(texts(".trigger")).toEqual(["0. c!", "1. b!", "2. a!"]);
    expect(hidden(".content")).toEqual([true, false, false]);
    expect(texts(".counter")).toEqual(["c!:0+", "b!:1+", "a!:0+"]);
    await click(".pick", 2);
    expect(text(".said")).toBe("a!");
    expect($$(".disclosure").map((el) => el.dataset.state)).toEqual(["closed", "open", "open"]);
  });
});

// ---------------------------------------------------------------- wizard in a modal

describe("a wizard in a modal dialog, its steps the page's children", () => {
  const FILES = {
    ...COUNTER,
    ...MODAL,
    "src/components/Wizard.html": `<section class="wizard">
      <p class="progress">Step {step + 1} of {pp.props.steps}</p>
      <globalThis.WizardCtx.Provider value="{wizard}"><div class="wizard-steps"><slot /></div></globalThis.WizardCtx.Provider>
      <button type="button" class="back" disabled="{step === 0}" onclick="setStep(step - 1)">back</button>
      <button type="button" class="next" onclick="next()">{last ? "finish" : "next"}</button>
      <script>
        globalThis.WizardCtx ??= pp.createContext(null);
        const [step, setStep] = pp.state(0);
        const last = step === pp.props.steps - 1;
        const next = () => (last ? pp.props.onDone() : setStep(step + 1));
        const wizard = pp.memo(() => ({ step, go: setStep }), [step]);
      </script>
    </section>`,
    "src/components/Step.html": `<div class="step" data-at="{pp.props.at}" hidden="{wizard.step !== pp.props.at}"><h4 class="step-title">{pp.props.title}</h4><slot /><script>
      const wizard = pp.context(globalThis.WizardCtx);
    </script></div>`,
    "src/components/StepLink.html": `<button type="button" class="step-link" onclick="wizard.go(pp.props.to)"><slot /><script>
      const wizard = pp.context(globalThis.WizardCtx);
    </script></button>`,
    "src/app/index.html": `<main>
      <button class="open" onclick="setOpen(true)">open</button>
      <p class="said">{done}</p>
      <x-modal title="{'Sign up ' + name}" open="{open}" on-close="{() => setOpen(false)}">
        <x-wizard steps="{3}" on-done="{() => finish()}">
          <x-step at="{0}" title="Who"><input class="name" value="{name}" oninput="setName(event.target.value)"></x-step>
          <x-step at="{1}" title="{'Plan for ' + name}"><x-counter label="seats"></x-counter><input class="note"></x-step>
          <x-step at="{2}" title="Check">{name} <x-step-link to="{0}">edit name</x-step-link></x-step>
        </x-wizard>
      </x-modal>
      <script>
        const [open, setOpen] = pp.state(false);
        const [name, setName] = pp.state("");
        const [done, setDone] = pp.state("");
        const finish = () => { setDone("done " + name); setOpen(false); };
      </script>
    </main>`,
  };

  it("walks the steps, keeps what each holds, jumps from a link inside a step, and closes the dialog when done", async () => {
    app.mount(FILES);
    await settle();
    await click(".open");
    expect(isOpen(".modal")).toBe(true);
    expect(text(".progress")).toBe("Step 1 of 3");
    expect(hidden(".step")).toEqual([false, true, true]);
    expect($<HTMLButtonElement>(".back").disabled).toBe(true);
    await type(".name", "Ada");
    expect(text(".modal-title")).toBe("Sign up Ada");
    await click(".next");
    expect(hidden(".step")).toEqual([true, false, true]);
    expect(texts(".step-title")).toEqual(["Who", "Plan for Ada", "Check"]);
    await click(".counter-inc");
    $<HTMLInputElement>(".note").value = "typed, not bound";
    await click(".next");
    expect(text(".next")).toBe("finish");
    expect(texts(".step")[2]).toBe("CheckAda edit name");
    await click(".step-link");
    expect(text(".progress")).toBe("Step 1 of 3");
    expect($<HTMLInputElement>(".name").value).toBe("Ada");
    await type(".name", "Bo");
    await click(".next");
    expect(text(".counter")).toBe("seats:1+");
    expect($<HTMLInputElement>(".note").value).toBe("typed, not bound");
    await click(".next");
    await click(".next");
    expect(text(".said")).toBe("done Bo");
    expect(isOpen(".modal")).toBe(false);
    await click(".open");
    expect(text(".progress")).toBe("Step 3 of 3");
  });
});

// ---------------------------------------------------------------- toasts

const TOASTS = {
  ...COUNTER,
  ...MODAL,
  "src/components/Toaster.html": `<div class="toaster">
    <globalThis.ToastCtx.Provider value="{api}"><slot /></globalThis.ToastCtx.Provider>
    <ol class="toasts"><template pp-for="toast in toasts"><li key="{toast.id}" class="toast">{toast.text}<button type="button" class="dismiss" onclick="api.dismiss(toast.id)">x</button></li></template></ol>
    <script>
      globalThis.ToastCtx ??= pp.createContext(null);
      globalThis.useToast ??= (pp) => pp.context(globalThis.ToastCtx);
      const [toasts, setToasts] = pp.state([]);
      const next = pp.ref(1);
      const api = pp.memo(() => ({
        add: (text) => setToasts((now) => [...now, { id: next.current++, text }]),
        dismiss: (id) => setToasts((now) => now.filter((toast) => toast.id !== id)),
      }), []);
    </script>
  </div>`,
  "src/components/SaveButton.html": `<button type="button" class="save" onclick="toast.add('saved ' + pp.props.what)">save {pp.props.what}<script>
    const toast = useToast(pp);
    edgeLog.push("save " + pp.props.what);
  </script></button>`,
};

describe("a toaster at the root", () => {
  it("lists what consumers deep in the tree add through a hook-like function, without rendering them again", async () => {
    app.mount({
      ...TOASTS,
      "src/components/Row.html": `<div class="row"><x-toolbar><x-save-button what="{pp.props.name}"></x-save-button></x-toolbar></div>`,
      "src/app/index.html": `<main>
        <x-toaster>
          <button class="open" onclick="setOpen(true)">open</button>
          <button class="flip" onclick="setRows([...rows].reverse())">flip</button>
          <template pp-for="row in rows"><x-row key="{row}" name="{row}"></x-row></template>
          <x-modal title="Dialog" open="{open}" on-close="{() => setOpen(false)}"><x-each items="{rows}"><template let="item"><x-save-button what="{'modal ' + item}"></x-save-button></template></x-each></x-modal>
        </x-toaster>
        <script>
          const [open, setOpen] = pp.state(false);
          const [rows, setRows] = pp.state(["a", "b"]);
        </script>
      </main>`,
    });
    await settle();
    const renders = log().length;
    await click(".row .save", 1);
    await click(".open");
    await click(".modal .save", 0);
    await click(".row .save", 0);
    expect(texts(".toast")).toEqual(["saved bx", "saved modal ax", "saved ax"]);
    expect(log().length).toBe(renders);
    await click(".dismiss", 1);
    expect(texts(".toast")).toEqual(["saved bx", "saved ax"]);
    await click(".flip");
    await click(".row .save", 0);
    expect(texts(".toast")).toEqual(["saved bx", "saved ax", "saved bx"]);
    expect(isOpen(".modal")).toBe(true);
  });

  it("reaches the page from a layout that wraps its slot in the toaster", async () => {
    app.mount({
      ...TOASTS,
      "src/app/layout.html": `<div class="shell"><x-toaster><header class="top"><x-save-button what="layout"></x-save-button></header><slot /></x-toaster></div>`,
      "src/app/index.html": `<main>
        <x-toolbar><x-save-button what="page"></x-save-button></x-toolbar>
      </main>`,
    });
    await settle();
    await click(".top .save");
    await click("main .save");
    expect(texts(".toast")).toEqual(["saved layoutx", "saved pagex"]);
  });
});

// ---------------------------------------------------------------- table rows

describe("a table whose rows are parts that read its selection", () => {
  it("selects rows the page loops inside the table's body, through a sort", async () => {
    app.mount({
      ...COUNTER,
      "src/components/PickTable.html": `<div class="pick-table">
        <globalThis.TableCtx.Provider value="{value}"><table><caption class="picked">{picked.join(",")}</caption><tbody><slot /></tbody></table></globalThis.TableCtx.Provider>
        <script>
          globalThis.TableCtx ??= pp.createContext(null);
          const [picked, setPicked] = pp.state([]);
          const toggle = (id) => setPicked((now) => (now.includes(id) ? now.filter((other) => other !== id) : [...now, id]));
          const value = pp.memo(() => ({ picked, toggle }), [picked]);
        </script>
      </div>`,
      "src/components/PickRow.html": `<tr class="pick-row {table.picked.includes(pp.props.id) ? 'picked-row' : ''}" onclick="table.toggle(pp.props.id)"><slot /><script>
        const table = pp.context(globalThis.TableCtx);
      </script></tr>`,
      "src/app/index.html": `<main>
        <button class="sort" onclick="setPeople([...people].sort((a, b) => a.name.localeCompare(b.name)))">sort</button>
        <x-pick-table>
          <template pp-for="person in people"><x-pick-row key="{person.id}" id="{person.id}"><td class="cell">{person.name}</td><td><x-counter label="{person.name}"></x-counter></td></x-pick-row></template>
        </x-pick-table>
        <script>const [people, setPeople] = pp.state([{ id: 1, name: "Cy" }, { id: 2, name: "Ada" }, { id: 3, name: "Bo" }]);</script>
      </main>`,
    });
    await settle();
    await click(".cell", 0);
    // A click inside a component in a cell reaches the row's own handler too.
    await click(".counter-inc", 2);
    expect(text(".picked")).toBe("1,3");
    expect(texts(".picked-row .cell")).toEqual(["Cy", "Bo"]);
    await click(".sort");
    expect(texts(".cell")).toEqual(["Ada", "Bo", "Cy"]);
    expect(texts(".picked-row .cell")).toEqual(["Bo", "Cy"]);
    expect(texts(".counter")).toEqual(["Ada:0+", "Bo:1+", "Cy:0+"]);
    await click(".cell", 2);
    expect(text(".picked")).toBe("3");
  });
});

// ---------------------------------------------------------------- more compositions

describe("a provider per row of a component's loop, around the page's children", () => {
  it("gives each row's copy of the children that row's value, through rows moved, changed and added", async () => {
    app.mount({
      ...COUNTER,
      ...SCOPES,
      "src/components/Columns.html": `<div class="columns"><template pp-for="col in pp.props.cols"><globalThis.ThemeCtx.Provider value="{col.theme}"><section key="{col.id}" class="col"><h5 class="col-name">{col.id}</h5><slot /></section></globalThis.ThemeCtx.Provider></template></div>`,
      "src/app/index.html": `<main>
        <button class="page-inc" onclick="setCount(count + 1)">+</button>
        <button class="flip" onclick="setCols([...cols].reverse())">flip</button>
        <button class="repaint" onclick="setCols(cols.map((col) => (col.id === 'one' ? { ...col, theme: col.theme + '!' } : col)))">repaint</button>
        <button class="more" onclick="setCols([...cols, { id: 'three', theme: 'blue' }])">more</button>
        <x-columns cols="{cols}"><x-toolbar><x-label name="{'n' + count}"></x-label></x-toolbar><x-counter label="c"></x-counter></x-columns>
        <script>${SCOPE_CONTEXTS}
          const [count, setCount] = pp.state(0);
          const [cols, setCols] = pp.state([{ id: "one", theme: "red" }, { id: "two", theme: "green" }]);
        </script>
      </main>`,
    });
    await settle();
    expect(texts(".label")).toEqual(["red/xx n0", "green/xx n0"]);
    await click(".counter-inc", 1);
    await click(".page-inc");
    await click(".flip");
    expect(texts(".col-name")).toEqual(["two", "one"]);
    expect(texts(".label")).toEqual(["green/xx n1", "red/xx n1"]);
    expect(texts(".counter")).toEqual(["c:1+", "c:0+"]);
    await click(".repaint");
    await click(".more");
    expect(texts(".label")).toEqual(["green/xx n1", "red!/xx n1", "blue/xx n1"]);
    await click(".page-inc");
    expect(texts(".label")).toEqual(["green/xx n2", "red!/xx n2", "blue/xx n2"]);
  });
});

describe("a list that provides around the rows of its own render prop", () => {
  it("lets a part the page writes in each row pick through the list's context", async () => {
    app.mount({
      ...COUNTER,
      "src/components/Listbox.html": `<ul class="listbox" role="listbox" data-value="{pp.props.value}">
        <globalThis.CartCtx.Provider value="{box}"><template pp-for="(item, i) in pp.props.items"><li key="{item.id}" class="option-row"><slot item="{item}" index="{i}" /></li></template></globalThis.CartCtx.Provider>
        <script>
          globalThis.CartCtx ??= pp.createContext(null);
          const box = pp.memo(() => ({ value: pp.props.value, pick: (id) => pp.props.onChange(id) }), [pp.props.value]);
        </script>
      </ul>`,
      "src/components/OptionMark.html": `<button type="button" class="mark {box.value === pp.props.of ? 'chosen' : ''}" aria-selected="{box.value === pp.props.of ? 'true' : 'false'}" onclick="box.pick(pp.props.of)"><slot /><script>
        const box = pp.context(globalThis.CartCtx);
      </script></button>`,
      "src/app/index.html": `<main>
        <p class="said">{value}</p>
        <button class="flip" onclick="setItems([...items].reverse())">flip</button>
        <button class="tick" onclick="setSuffix(suffix + '.')">tick</button>
        <x-listbox items="{items}" value="{value}" on-change="{(id) => setValue(id)}">
          <template let="item, index"><x-toolbar><x-option-mark of="{item.id}">{index}:{item.name}{suffix}</x-option-mark></x-toolbar></template>
        </x-listbox>
        <script>
          const [items, setItems] = pp.state([{ id: 1, name: "a" }, { id: 2, name: "b" }, { id: 3, name: "c" }]);
          const [value, setValue] = pp.state(2);
          const [suffix, setSuffix] = pp.state("");
        </script>
      </main>`,
    });
    await settle();
    expect(texts(".mark.chosen")).toEqual(["1:b"]);
    await click(".mark", 2);
    expect(text(".said")).toBe("3");
    expect(texts(".mark.chosen")).toEqual(["2:c"]);
    await click(".toolbar-inc", 0);
    await click(".flip");
    await click(".tick");
    expect(texts(".mark")).toEqual(["0:c.", "1:b.", "2:a."]);
    expect(texts(".mark.chosen")).toEqual(["0:c."]);
    expect(texts(".toolbar-n")).toEqual(["0", "0", "1"]);
    await click(".mark", 2);
    expect(texts(".mark.chosen")).toEqual(["2:a."]);
    expect($(".listbox").dataset.value).toBe("1");
  });
});

describe("a component that provides around one of its slots only", () => {
  it("gives the value to the children placed inside the provider, and the default to the named slot outside it", async () => {
    app.mount({
      ...COUNTER,
      ...SCOPES,
      "src/components/Pop.html": `<div class="pop"><div class="pop-trigger"><slot name="trigger" /></div>
        <button type="button" class="pop-next" onclick="setTheme(theme + '!')">next</button>
        <globalThis.ThemeCtx.Provider value="{theme}"><div class="pop-body"><slot /></div></globalThis.ThemeCtx.Provider>
        <script>const [theme, setTheme] = pp.state("inside");</script>
      </div>`,
      "src/app/index.html": `<main>
        <x-theme-scope theme="outer">
          <x-pop><x-label slot="trigger" name="t"></x-label><x-label name="b"></x-label></x-pop>
        </x-theme-scope>
        <script>${SCOPE_CONTEXTS}</script>
      </main>`,
    });
    await settle();
    expect(text(".pop-trigger")).toBe("outer/xx t");
    expect(text(".pop-body")).toBe("inside/xx b");
    await click(".pop-next");
    await click(".theme-next");
    expect(text(".pop-trigger")).toBe("outer!/xx t");
    expect(text(".pop-body")).toBe("inside!/xx b");
  });
});

describe("what a provider's value can be", () => {
  const SHOW = {
    "src/components/Show.html": `<code class="show">{JSON.stringify(seen) ?? typeof seen}<script>const seen = pp.context(globalThis.ThemeCtx);</script></code>`,
  };

  it("hands a consumer 0, false, an empty string and null as they are, never the default", async () => {
    app.mount({
      ...SHOW,
      "src/app/index.html": `<main>
        <button class="next" onclick="setAt(at + 1)">next</button>
        <globalThis.ThemeCtx.Provider value="{0}"><x-show></x-show></globalThis.ThemeCtx.Provider>
        <globalThis.ThemeCtx.Provider value="{false}"><x-show></x-show></globalThis.ThemeCtx.Provider>
        <globalThis.ThemeCtx.Provider value="{''}"><x-show></x-show></globalThis.ThemeCtx.Provider>
        <globalThis.ThemeCtx.Provider value="{null}"><x-show></x-show></globalThis.ThemeCtx.Provider>
        <globalThis.ThemeCtx.Provider value="{values[at % values.length]}"><x-show></x-show></globalThis.ThemeCtx.Provider>
        <x-show></x-show>
        <script>
          globalThis.ThemeCtx ??= pp.createContext("DEFAULT");
          const values = ["text", 0, null, false, "", NaN, 7];
          const [at, setAt] = pp.state(0);
        </script>
      </main>`,
    });
    await settle();
    expect(texts(".show")).toEqual(["0", "false", `""`, "null", `"text"`, `"DEFAULT"`]);
    const seen = [];
    for (let i = 0; i < 6; i++) {
      await click(".next");
      seen.push(texts(".show")[4]);
    }
    expect(seen).toEqual(["0", "null", "false", `""`, "null", "7"]);
  });

  it("hands down a function as the value, the newest one each time the provider renders", async () => {
    app.mount({
      "src/components/Caller.html": `<button type="button" class="caller" onclick="call(pp.props.word)">{typeof call} {pp.props.word}<script>const call = pp.context(globalThis.ThemeCtx);</script></button>`,
      "src/app/index.html": `<main>
        <p class="said">{said.join(" ")}</p>
        <globalThis.ThemeCtx.Provider value="{say}"><x-caller word="a"></x-caller><div><x-caller word="b"></x-caller></div></globalThis.ThemeCtx.Provider>
        <script>
          globalThis.ThemeCtx ??= pp.createContext(null);
          const [said, setSaid] = pp.state([]);
          const say = (word) => setSaid([...said, word + said.length]);
        </script>
      </main>`,
    });
    await settle();
    expect(texts(".caller")).toEqual(["function a", "function b"]);
    await click(".caller", 0);
    await click(".caller", 1);
    await click(".caller", 0);
    expect(text(".said")).toBe("a0 b1 a2");
  });
});

describe("a form whose fields hand it a way to read them", () => {
  it("collects the fields mounted now, each with what was typed last, and none that left", async () => {
    app.mount({
      ...COUNTER,
      "src/components/SmartForm.html": `<form class="smart" onsubmit="submit(event)">
        <globalThis.GroupCtx.Provider value="{api}"><slot /></globalThis.GroupCtx.Provider>
        <button class="send">send</button>
        <script>
          globalThis.GroupCtx ??= pp.createContext(null);
          const fields = pp.ref(new Map());
          const api = pp.memo(() => ({
            register(name, read) {
              fields.current.set(name, read);
              return () => fields.current.delete(name);
            },
          }), []);
          function submit(event) {
            event.preventDefault();
            const values = {};
            for (const [name, read] of fields.current) values[name] = read();
            pp.props.onSubmit(values);
          }
        </script>
      </form>`,
      "src/components/SmartField.html": `<label class="smart-field">{pp.props.name} <input class="smart-input" value="{value}" oninput="setValue(event.target.value)"><script>
        const group = pp.context(globalThis.GroupCtx);
        const [value, setValue] = pp.state(pp.props.initial ?? "");
        const latest = pp.ref(value);
        latest.current = value;
        pp.effect(() => group.register(pp.props.name, () => latest.current), [pp.props.name]);
      </script></label>`,
      "src/app/index.html": `<main>
        <p class="said">{sent}</p>
        <button class="fewer" onclick="setNames(names.slice(1))">fewer</button>
        <button class="more" onclick="setNames([...names, 'phone'])">more</button>
        <x-smart-form on-submit="{(values) => setSent(JSON.stringify(values))}">
          <x-smart-field name="id" initial="7"></x-smart-field>
          <x-toolbar><template pp-for="name in names"><x-smart-field key="{name}" name="{name}"></x-smart-field></template></x-toolbar>
        </x-smart-form>
        <script>
          const [sent, setSent] = pp.state("");
          const [names, setNames] = pp.state(["first", "last"]);
        </script>
      </main>`,
    });
    await settle();
    const submit = async () => {
      $(".smart").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await settle();
    };
    await type(".smart-input", "Ada", 1);
    await type(".smart-input", "Lovelace", 2);
    await submit();
    expect(text(".said")).toBe(`{"id":"7","first":"Ada","last":"Lovelace"}`);
    await click(".fewer");
    await click(".more");
    await type(".smart-input", "555", 2);
    await type(".smart-input", "8", 0);
    await submit();
    expect(text(".said")).toBe(`{"id":"8","last":"Lovelace","phone":"555"}`);
  });
});

describe("a consumer that chooses its component from the context", () => {
  it("swaps what it renders under <x-dynamic> when the provider's value names another component", async () => {
    app.mount({
      ...COUNTER,
      ...SCOPES,
      "src/components/Renderer.html": `<!-- import { Counter, Label } from "@/components" -->
      <div class="renderer"><x-dynamic is="{kind}" label="{pp.props.name}" name="{pp.props.name}"></x-dynamic><script>const kind = pp.context(globalThis.CartCtx);</script></div>`,
      "src/app/index.html": `<main>
        <button class="swap" onclick="setKind(kind === 'Counter' ? 'Label' : 'Counter')">swap</button>
        <globalThis.CartCtx.Provider value="{kind}">
          <x-toolbar><x-renderer name="one"></x-renderer></x-toolbar>
          <template pp-for="name in names"><x-renderer key="{name}" name="{name}"></x-renderer></template>
        </globalThis.CartCtx.Provider>
        <script>${SCOPE_CONTEXTS}
          globalThis.CartCtx ??= pp.createContext("Counter");
          const [kind, setKind] = pp.state("Counter");
          const [names] = pp.state(["two", "three"]);
        </script>
      </main>`,
    });
    await settle();
    expect(texts(".renderer")).toEqual(["one:0+", "two:0+", "three:0+"]);
    await click(".counter-inc", 1);
    await click(".swap");
    expect(texts(".renderer")).toEqual(["plain/xx one", "plain/xx two", "plain/xx three"]);
    await click(".swap");
    expect(texts(".renderer")).toEqual(["one:0+", "two:0+", "three:0+"]);
  });
});

describe("a render prop that hands the page functions", () => {
  it("runs the newest function a slot handed from a handler the page wrote, in every row", async () => {
    app.mount({
      ...COUNTER,
      "src/components/ToggleRoot.html": `<div class="toggle-root" data-on="{on ? 'yes' : 'no'}"><slot on="{on}" toggle="{toggle}" force="{setOn}" /><script>
        const [on, setOn] = pp.state(false);
        const toggle = () => setOn(!on);
      </script></div>`,
      "src/app/index.html": `<main>
        <p class="said">{count}</p>
        <button class="flip" onclick="setRows([...rows].reverse())">flip</button>
        <template pp-for="row in rows">
          <x-toggle-root key="{row}">
            <template let="on, toggle, force"><button class="tg" onclick="toggle()">{row} {on ? "on" : "off"} {count}</button><button class="force" onclick="force(true); setCount(count + 1)">force</button><x-counter label="{row + (on ? ' on' : ' off')}"></x-counter></template>
          </x-toggle-root>
        </template>
        <script>
          const [rows, setRows] = pp.state(["a", "b"]);
          const [count, setCount] = pp.state(0);
        </script>
      </main>`,
    });
    await settle();
    await click(".tg", 1);
    expect(texts(".tg")).toEqual(["a off 0", "b on 0"]);
    await click(".tg", 1);
    await click(".tg", 1);
    expect(texts(".tg")).toEqual(["a off 0", "b on 0"]);
    await click(".counter-inc", 1);
    await click(".force", 0);
    expect(texts(".tg")).toEqual(["a on 1", "b on 1"]);
    await click(".flip");
    await click(".tg", 0);
    expect(texts(".tg")).toEqual(["b off 1", "a on 1"]);
    expect(texts(".counter")).toEqual(["b off:1+", "a on:0+"]);
    expect($$(".toggle-root").map((el) => el.dataset.on)).toEqual(["no", "yes"]);
  });
});

describe("a compound given a new key outside a loop", () => {
  it("starts again with its parts, as a React element with a new key does", async () => {
    app.mount({
      ...TABS,
      "src/app/index.html": `<main>
        <button class="reset" onclick="setVersion(version + 1)">reset</button>
        <x-tabs key="{version}">
          <x-tab value="a">A</x-tab><x-tab value="b">B</x-tab>
          <x-tab-panel value="a"><x-counter label="ca"></x-counter></x-tab-panel>
          <x-tab-panel value="b"><x-counter label="cb"></x-counter></x-tab-panel>
        </x-tabs>
        <script>const [version, setVersion] = pp.state(0);</script>
      </main>`,
    });
    await settle();
    await click(".tab", 1);
    await click(".counter-inc", 1);
    expect(active()).toEqual(["B"]);
    expect(texts(".counter")).toEqual(["ca:0+", "cb:1+"]);
    await click(".reset");
    expect(active()).toEqual(["A"]);
    expect(texts(".counter")).toEqual(["ca:0+", "cb:0+"]);
    expect(log()).toEqual(["in ca", "in cb", "out ca", "out cb", "in ca", "in cb"]);
  });
});

describe("native controls that read their value and options from the context", () => {
  const FILES = {
    ...COUNTER,
    "src/components/Filters.html": `<div class="filters" data-value="{state.color + '/' + state.sizes.join('+')}">
      <globalThis.CartCtx.Provider value="{filters}"><slot /></globalThis.CartCtx.Provider>
      <script>
        globalThis.CartCtx ??= pp.createContext(null);
        const [state, setState] = pp.state({ color: "red", sizes: ["m"] });
        const filters = pp.memo(() => ({
          ...state,
          colors: pp.props.colors,
          allSizes: pp.props.sizes,
          setColor: (color) => setState((now) => ({ ...now, color })),
          setSizes: (sizes) => setState((now) => ({ ...now, sizes })),
        }), [state, pp.props.colors, pp.props.sizes]);
      </script>
    </div>`,
    "src/components/ColorSelect.html": `<select class="color" value="{filters.color}" onchange="filters.setColor(event.target.value)">
      <template pp-for="color in filters.colors"><option key="{color}" value="{color}">{color}</option></template>
      <script>const filters = pp.context(globalThis.CartCtx);</script>
    </select>`,
    "src/components/SizeChecks.html": `<fieldset class="sizes">
      <label><input type="checkbox" class="all" checked="{filters.sizes.length === filters.allSizes.length}" onchange="filters.setSizes(event.target.checked ? filters.allSizes : [])"> all</label>
      <template pp-for="size in filters.allSizes"><label key="{size}"><input type="checkbox" class="size" value="{size}" checked="{filters.sizes.includes(size)}" onchange="toggle(size)"> {size}</label></template>
      <script>
        const filters = pp.context(globalThis.CartCtx);
        const toggle = (size) => filters.setSizes(filters.sizes.includes(size) ? filters.sizes.filter((other) => other !== size) : [...filters.sizes, size]);
      </script>
    </fieldset>`,
    "src/app/index.html": `<main>
      <button class="more" onclick="setColors(['teal', ...colors])">more</button>
      <button class="fewer" onclick="setColors(colors.filter((color) => color !== 'blue'))">fewer</button>
      <x-filters colors="{colors}" sizes="{sizes}">
        <x-toolbar><x-color-select></x-color-select></x-toolbar>
        <x-size-checks></x-size-checks>
      </x-filters>
      <script>
        const [colors, setColors] = pp.state(["red", "blue"]);
        const [sizes] = pp.state(["s", "m", "l"]);
      </script>
    </main>`,
  };
  const choose = async (value: string) => {
    const select = $<HTMLSelectElement>(".color");
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
  };
  const checks = () => $$<HTMLInputElement>(".size").map((box) => box.checked);

  it("keeps a <select> at the context's value as its options change, and checkboxes at its list", async () => {
    app.mount(FILES);
    await settle();
    expect($<HTMLSelectElement>(".color").value).toBe("red");
    expect(checks()).toEqual([false, true, false]);
    await choose("blue");
    expect($(".filters").dataset.value).toBe("blue/m");
    await click(".more");
    expect(texts(".color option")).toEqual(["teal", "red", "blue"]);
    expect($<HTMLSelectElement>(".color").value).toBe("blue");
    await click(".size", 2);
    expect($(".filters").dataset.value).toBe("blue/m+l");
    expect($<HTMLInputElement>(".all").checked).toBe(false);
    await click(".all");
    expect(checks()).toEqual([true, true, true]);
    expect($(".filters").dataset.value).toBe("blue/s+m+l");
    await click(".size", 0);
    expect($<HTMLInputElement>(".all").checked).toBe(false);
    expect(checks()).toEqual([false, true, true]);
    await click(".all");
    await click(".all");
    expect(checks()).toEqual([false, false, false]);
    await choose("teal");
    await click(".fewer");
    expect($<HTMLSelectElement>(".color").value).toBe("teal");
    expect($(".filters").dataset.value).toBe("teal/");
  });
});

describe("a tree view whose nodes write themselves", () => {
  it("expands, collapses and selects through one context at every depth, each node's own state kept", async () => {
    app.mount({
      ...COUNTER,
      "src/components/TreeView.html": `<div class="tree" data-selected="{selected ?? ''}">
        <globalThis.CartCtx.Provider value="{tree}"><ul class="tree-root"><template pp-for="node in pp.props.nodes"><x-tree-item key="{node.id}" node="{node}" depth="{0}"></x-tree-item></template></ul></globalThis.CartCtx.Provider>
        <script>
          globalThis.CartCtx ??= pp.createContext(null);
          const [open, setOpen] = pp.state(["a"]);
          const [selected, setSelected] = pp.state(null);
          const tree = pp.memo(() => ({
            open,
            selected,
            toggle: (id) => setOpen((now) => (now.includes(id) ? now.filter((other) => other !== id) : [...now, id])),
            select: setSelected,
          }), [open, selected]);
        </script>
      </div>`,
      "src/components/TreeItem.html": `<li class="tree-item {tree.selected === node.id ? 'selected' : ''}" data-depth="{pp.props.depth}">
        <button type="button" class="twist" onclick="tree.toggle(node.id)">{isOpen ? "-" : "+"}</button>
        <button type="button" class="name" onclick="tree.select(node.id)">{node.id}</button>
        <x-counter label="{node.id}"></x-counter>
        <template pp-for="x in isOpen && kids.length ? [1] : []">
          <ul key="kids" class="kids"><template pp-for="kid in kids"><x-tree-item key="{kid.id}" node="{kid}" depth="{pp.props.depth + 1}"></x-tree-item></template></ul>
        </template>
        <script>
          const tree = pp.context(globalThis.CartCtx);
          const node = pp.props.node;
          const kids = node.kids ?? [];
          const isOpen = tree.open.includes(node.id);
        </script>
      </li>`,
      "src/app/index.html": `<main>
        <button class="flip" onclick="setNodes(flip(nodes))">flip</button>
        <x-tree-view nodes="{nodes}"></x-tree-view>
        <script>
          const [nodes, setNodes] = pp.state([
            { id: "a", kids: [{ id: "a1", kids: [{ id: "a1x" }, { id: "a1y" }] }, { id: "a2" }] },
            { id: "b", kids: [{ id: "b1" }] },
          ]);
          const flip = (list) => [...list].reverse().map((node) => (node.kids ? { ...node, kids: flip(node.kids) } : node));
        </script>
      </main>`,
    });
    await settle();
    const names = () => texts(".name");
    expect(names()).toEqual(["a", "a1", "a2", "b"]);
    await click(".twist", 1);
    expect(names()).toEqual(["a", "a1", "a1x", "a1y", "a2", "b"]);
    await click(".name", 3);
    await click(".counter-inc", 3);
    await click(".counter-inc", 1);
    expect(texts(".selected > .name")).toEqual(["a1y"]);
    await click(".twist", 5);
    expect(names()).toEqual(["a", "a1", "a1x", "a1y", "a2", "b", "b1"]);
    await click(".flip");
    expect(names()).toEqual(["b", "b1", "a", "a2", "a1", "a1y", "a1x"]);
    expect(texts(".selected > .name")).toEqual(["a1y"]);
    expect(texts(".counter")).toEqual(["b:0+", "b1:0+", "a:0+", "a2:0+", "a1:1+", "a1y:1+", "a1x:0+"]);
    await click(".twist", 2);
    expect(names()).toEqual(["b", "b1", "a"]);
    await click(".twist", 2);
    expect(names()).toEqual(["b", "b1", "a", "a2", "a1", "a1y", "a1x"]);
    expect(texts(".selected > .name")).toEqual(["a1y"]);
    expect(texts(".counter")).toEqual(["b:0+", "b1:0+", "a:0+", "a2:0+", "a1:0+", "a1y:0+", "a1x:0+"]);
    expect($$(".tree-item").map((item) => item.dataset.depth)).toEqual(["0", "1", "0", "1", "1", "2", "2"]);
  });
});

// ---------------------------------------------------------------- compounds of compounds

const DISCLOSURE_PARTS = {
  "src/components/DisclosureTrigger.html": `<button type="button" class="trigger" aria-expanded="{disclosure.open ? 'true' : 'false'}" onclick="disclosure.toggle()"><slot /><script>
    const disclosure = pp.context(globalThis.DisclosureCtx);
  </script></button>`,
  "src/components/DisclosureContent.html": `<div class="content" hidden="{!disclosure.open}"><slot /><script>
    const disclosure = pp.context(globalThis.DisclosureCtx);
  </script></div>`,
};

describe("an accordion of items that each provide to their own parts", () => {
  it("opens one item from a trigger two contexts down, and keeps what hidden contents hold through a reorder", async () => {
    app.mount({
      ...ACCORDION,
      ...DISCLOSURE_PARTS,
      "src/components/AccItem.html": `<section class="acc-item" data-state="{isOpen ? 'open' : 'closed'}">
        <globalThis.DisclosureCtx.Provider value="{item}"><slot /></globalThis.DisclosureCtx.Provider>
        <script>
          globalThis.DisclosureCtx ??= pp.createContext(null);
          const accordion = pp.context(globalThis.AccordionCtx);
          const isOpen = accordion.open.includes(pp.props.name);
          const item = pp.memo(() => ({ open: isOpen, toggle: () => accordion.toggle(pp.props.name) }), [isOpen, accordion, pp.props.name]);
        </script>
      </section>`,
      "src/app/index.html": `<main>
        <button class="flip" onclick="setFaqs([...faqs].reverse())">flip</button>
        <x-accordion default-open="{['a']}">
          <template pp-for="(faq, i) in faqs">
            <x-acc-item key="{faq.id}" name="{faq.id}">
              <h4 class="head"><x-disclosure-trigger>{i}. {faq.q}</x-disclosure-trigger></h4>
              <x-toolbar><x-disclosure-content><x-counter label="{faq.id}"></x-counter></x-disclosure-content></x-toolbar>
            </x-acc-item>
          </template>
        </x-accordion>
        <script>const [faqs, setFaqs] = pp.state([{ id: "a", q: "A?" }, { id: "b", q: "B?" }, { id: "c", q: "C?" }]);</script>
      </main>`,
    });
    await settle();
    const states = () => $$(".acc-item").map((item) => item.dataset.state);
    expect(states()).toEqual(["open", "closed", "closed"]);
    expect(hidden(".content")).toEqual([false, true, true]);
    await click(".counter-inc", 0);
    await click(".trigger", 2);
    expect(states()).toEqual(["closed", "closed", "open"]);
    expect($$(".trigger").map((trigger) => trigger.getAttribute("aria-expanded"))).toEqual(["false", "false", "true"]);
    await click(".counter-inc", 2);
    await click(".flip");
    expect(texts(".trigger")).toEqual(["0. C?", "1. B?", "2. A?"]);
    expect(states()).toEqual(["open", "closed", "closed"]);
    expect(texts(".counter")).toEqual(["c:1+", "b:0+", "a:1+"]);
    await click(".trigger", 0);
    expect(states()).toEqual(["closed", "closed", "closed"]);
    expect($(".accordion").dataset.open).toBe("");
  });

  it("registers a field with a group around the accordion only while its item is open", async () => {
    app.mount({
      ...ACCORDION,
      ...GROUP,
      "src/app/index.html": `<main>
        <x-field-group label="G">
          <x-accordion multiple>
            <x-accordion-item name="a" title="A"><x-field name="fa"></x-field></x-accordion-item>
            <x-toolbar><x-accordion-item name="b" title="B"><x-field name="fb"></x-field><x-field name="fc"></x-field></x-accordion-item></x-toolbar>
          </x-accordion>
          <x-field name="always"></x-field>
        </x-field-group>
      </main>`,
    });
    await settle();
    expect(text(".group-says")).toBe("G: 1 [always]");
    await click(".item-head", 1);
    expect(text(".group-says")).toBe("G: 3 [always,fb,fc]");
    await click(".item-head", 0);
    expect(text(".group-says")).toBe("G: 4 [always,fb,fc,fa]");
    await click(".item-head", 1);
    expect(text(".group-says")).toBe("G: 2 [always,fa]");
    await click(".item-head", 1);
    expect(text(".group-says")).toBe("G: 4 [always,fa,fb,fc]");
  });
});

describe("a menu inside a menu", () => {
  it("registers each item with the nearest menu, and tells only that menu's page callback", async () => {
    app.mount({
      "src/components/Menu.html": `<div class="menu">
        <button type="button" class="menu-open" popovertarget="{id}">{pp.props.label} ({items.join(",")})</button>
        <ul id="{id}" popover class="menu-list"><globalThis.MenuCtx.Provider value="{menu}"><slot /></globalThis.MenuCtx.Provider></ul>
        <script>
          globalThis.MenuCtx ??= pp.createContext(null);
          const id = pp.id();
          const [items, setItems] = pp.state([]);
          const menu = pp.memo(() => ({
            register(value) {
              setItems((now) => [...now, value]);
              return () => setItems((now) => now.filter((other) => other !== value));
            },
            select: (value) => pp.props.onSelect(value),
          }), []);
        </script>
      </div>`,
      "src/components/MenuItem.html": `<li class="menu-item"><button type="button" class="menu-pick" onclick="menu.select(pp.props.value)">{pp.props.value}</button><slot /><script>
        const menu = pp.context(globalThis.MenuCtx);
        pp.effect(() => menu.register(pp.props.value), [pp.props.value]);
      </script></li>`,
      "src/app/index.html": `<main>
        <p class="said">{said}</p>
        <button class="more" onclick="setRecent([...recent, 'r' + recent.length])">more</button>
        <x-menu label="File" on-select="{(value) => setSaid(said + 'file:' + value + ' ')}">
          <x-menu-item value="new"></x-menu-item>
          <x-menu-item value="recent">
            <x-menu label="Recent" on-select="{(value) => setSaid(said + 'recent:' + value + ' ')}">
              <template pp-for="name in recent"><x-menu-item key="{name}" value="{name}"></x-menu-item></template>
            </x-menu>
          </x-menu-item>
          <x-menu-item value="quit"></x-menu-item>
        </x-menu>
        <script>
          const [said, setSaid] = pp.state("");
          const [recent, setRecent] = pp.state(["r0"]);
        </script>
      </main>`,
    });
    await settle();
    expect(texts(".menu-open")).toEqual(["File (new,recent,quit)", "Recent (r0)"]);
    await click(".more");
    expect(texts(".menu-open")).toEqual(["File (new,recent,quit)", "Recent (r0,r1)"]);
    expect(new Set($$(".menu-list").map((list) => list.id)).size).toBe(2);
    await click(".menu-pick", 3);
    await click(".menu-pick", 4);
    await click(".menu-pick", 1);
    expect(text(".said")).toBe("recent:r1 file:quit file:recent");
  });
});

describe("a compound with a handle and ids its parts share", () => {
  const FILES = {
    ...COUNTER,
    "src/components/HandleTabs.html": `<div class="tabs" data-value="{value}">
      <globalThis.TabsCtx.Provider value="{ctx}"><slot /></globalThis.TabsCtx.Provider>
      <script>
        ${TABS_CONTEXT}
        const baseId = pp.id();
        const [value, setValue] = pp.state("a");
        const ctx = pp.memo(() => ({ value, select: setValue, baseId }), [value]);
        pp.imperativeHandle(pp.props.handle, () => ({ choose: setValue, chosen: () => value }), [value]);
      </script>
    </div>`,
    "src/components/IdTab.html": `<button type="button" class="tab {tabs.value === pp.props.value ? 'on' : ''}" id="{tabs.baseId + '-tab-' + pp.props.value}" aria-controls="{tabs.baseId + '-panel-' + pp.props.value}" onclick="tabs.select(pp.props.value)"><slot /><script>
      ${TABS_CONTEXT}
      const tabs = pp.context(globalThis.TabsCtx);
    </script></button>`,
    "src/components/IdPanel.html": `<div class="panel" id="{tabs.baseId + '-panel-' + pp.props.value}" aria-labelledby="{tabs.baseId + '-tab-' + pp.props.value}" hidden="{tabs.value !== pp.props.value}"><slot /><script>
      ${TABS_CONTEXT}
      const tabs = pp.context(globalThis.TabsCtx);
    </script></div>`,
    "src/app/index.html": `<main>
      <button class="first-b" onclick="first.current.choose('b')">b</button>
      <p class="said">{seen}</p>
      <button class="ask" onclick="setSeen(first.current.chosen())">ask</button>
      <template pp-for="name in names">
        <x-handle-tabs key="{name}" handle="{name === 'one' ? first : null}">
          <x-id-tab value="a">{name} A</x-id-tab><x-toolbar><x-id-tab value="b">{name} B</x-id-tab></x-toolbar>
          <x-id-panel value="a">pa</x-id-panel><x-id-panel value="b">pb</x-id-panel>
        </x-handle-tabs>
      </template>
      <button class="flip" onclick="setNames([...names].reverse())">flip</button>
      <script>
        const first = pp.ref(null);
        const [names, setNames] = pp.state(["one", "two"]);
        const [seen, setSeen] = pp.state("");
      </script>
    </main>`,
  };

  it("wires every tab to its panel inside its own instance, and takes a selection from the page's ref and from the element", async () => {
    app.mount(FILES);
    await settle();
    const ids = $$(".tab, .panel").map((el) => el.id);
    expect(new Set(ids).size).toBe(8);
    for (const tab of $$(".tab")) {
      const panel = document.getElementById(tab.getAttribute("aria-controls")!)!;
      expect(panel.getAttribute("aria-labelledby")).toBe(tab.id);
      expect(panel.closest(".tabs")).toBe(tab.closest(".tabs"));
    }
    await click(".first-b");
    expect(active()).toEqual(["one B", "two A"]);
    await click(".ask");
    expect(text(".said")).toBe("b");
    ($$("x-handle-tabs")[1] as any).choose("b");
    await settle();
    expect(active()).toEqual(["one B", "two B"]);
    await click(".flip");
    expect(texts(".tab")).toEqual(["two A", "two B", "one A", "one B"]);
    expect($$(".tab, .panel").map((el) => el.id).sort()).toEqual([...ids].sort());
    await click(".tab", 2);
    await click(".ask");
    expect(text(".said")).toBe("a");
    expect(($$("x-handle-tabs")[0] as any).chosen()).toBe("b");
  });
});

describe("a switch that is controlled or keeps its own state", () => {
  it("shows the page's value while it gives one, and its own before and after", async () => {
    app.mount({
      "src/components/Switch.html": `<label class="switch"><input type="checkbox" class="switch-input" checked="{on}" onchange="change(event.target.checked)"> {on ? "on" : "off"}<script>
        const [own, setOwn] = pp.state(!!pp.props.defaultChecked);
        const on = pp.props.checked ?? own;
        const change = (next) => { setOwn(next); if (pp.props.onChange) pp.props.onChange(next); };
      </script></label>`,
      "src/app/index.html": `<main>
        <button class="control" onclick="setControlled(!controlled)">control</button>
        <button class="flip" onclick="setValue(!value)">flip</button>
        <x-switch checked="{controlled ? value : undefined}" on-change="{(next) => setValue(next)}"></x-switch>
        <script>
          const [controlled, setControlled] = pp.state(false);
          const [value, setValue] = pp.state(false);
        </script>
      </main>`,
    });
    await settle();
    const box = $<HTMLInputElement>(".switch-input");
    const shown = () => [box.checked, text(".switch")];
    expect(shown()).toEqual([false, "off"]);
    await click(".switch-input");
    expect(shown()).toEqual([true, "on"]);
    await click(".control");
    expect(shown()).toEqual([true, "on"]);
    await click(".flip");
    expect(shown()).toEqual([false, "off"]);
    await click(".switch-input");
    expect(shown()).toEqual([true, "on"]);
    await click(".flip");
    await click(".control");
    expect(shown()).toEqual([true, "on"]);
    await click(".control");
    expect(shown()).toEqual([false, "off"]);
  });
});

describe("a provider component chosen by a value", () => {
  it("gives its children the value while the chosen component provides, and the default once it does not", async () => {
    app.mount({
      ...COUNTER,
      ...SCOPES,
      "src/app/index.html": `<!-- import { ThemeScope, Toolbar } from "@/components" -->
      <main>
        <button class="swap" onclick="setKind(kind === 'ThemeScope' ? 'Toolbar' : 'ThemeScope')">swap</button>
        <button class="page-inc" onclick="setCount(count + 1)">+</button>
        <x-dynamic is="{kind}" theme="dyn"><x-label name="{'in' + count}"></x-label><x-counter label="c"></x-counter></x-dynamic>
        <script>${SCOPE_CONTEXTS}
          const [kind, setKind] = pp.state("ThemeScope");
          const [count, setCount] = pp.state(0);
        </script>
      </main>`,
    });
    await settle();
    expect(text(".label")).toBe("dyn/xx in0");
    await click(".theme-next");
    await click(".counter-inc");
    expect(text(".label")).toBe("dyn!/xx in0");
    await click(".swap");
    await click(".page-inc");
    expect(text(".toolbar .label")).toBe("plain/xx in1");
    expect(text(".counter")).toBe("c:0+");
    await click(".swap");
    expect(text(".theme-scope .label")).toBe("dyn/xx in1");
  });
});

describe("a controlled compound whose page answers later", () => {
  it("follows the page's value when it is set after the handler has returned", async () => {
    app.mount({
      ...TABS,
      "src/app/index.html": `<main>
        <x-tabs value="{tab}" on-change="{(next) => later(next)}">
          <x-tab value="a">A</x-tab><x-tab value="b">B</x-tab><x-tab value="c">C</x-tab>
          <x-tab-panel value="a">pa</x-tab-panel><x-tab-panel value="b">pb</x-tab-panel><x-tab-panel value="c">pc</x-tab-panel>
        </x-tabs>
        <script>
          const [tab, setTab] = pp.state("a");
          const later = (next) => (next === "b" ? Promise.resolve().then(() => setTab(next)) : setTimeout(() => setTab(next), 0));
        </script>
      </main>`,
    });
    await settle();
    await click(".tab", 1);
    await settle();
    expect(active()).toEqual(["B"]);
    expect(hidden(".panel")).toEqual([true, false, true]);
    await click(".tab", 2);
    await settle();
    expect(active()).toEqual(["C"]);
    expect(hidden(".panel")).toEqual([true, true, false]);
  });
});

describe("more of what a provider's value can be", () => {
  const SHOW = {
    "src/components/Show.html": `<code class="show">{JSON.stringify(seen) ?? typeof seen}<script>const seen = pp.context(globalThis.ThemeCtx);</script></code>`,
  };

  it("hands down a plain string, a number and an array written on the provider", async () => {
    app.mount({
      ...SHOW,
      "src/app/index.html": `<main>
        <globalThis.ThemeCtx.Provider value="plain text"><x-show></x-show></globalThis.ThemeCtx.Provider>
        <globalThis.ThemeCtx.Provider value="{3}"><x-show></x-show></globalThis.ThemeCtx.Provider>
        <globalThis.ThemeCtx.Provider value="{[1, 'two']}"><x-show></x-show></globalThis.ThemeCtx.Provider>
        <script>globalThis.ThemeCtx ??= pp.createContext("DEFAULT");</script>
      </main>`,
    });
    await settle();
    expect(texts(".show")).toEqual([`"plain text"`, "3", `[1,"two"]`]);
  });

  it("hands down undefined from a provider whose value is undefined, as React does, not the default", async () => {
    app.mount({
      ...SHOW,
      "src/app/index.html": `<main>
        <button class="set" onclick="setValue('now set')">set</button>
        <globalThis.ThemeCtx.Provider value="{value}"><x-show></x-show></globalThis.ThemeCtx.Provider>
        <script>
          globalThis.ThemeCtx ??= pp.createContext("DEFAULT");
          const [value, setValue] = pp.state(undefined);
        </script>
      </main>`,
    });
    await settle();
    expect(texts(".show")).toEqual(["undefined"]);
    await click(".set");
    expect(texts(".show")).toEqual([`"now set"`]);
  });
});

describe("a component that is only a provider", () => {
  it("provides to its children when its root is the provider itself", async () => {
    app.mount({
      ...COUNTER,
      ...SCOPES,
      "src/components/ThemeOnly.html": `<globalThis.ThemeCtx.Provider value="{pp.props.theme}"><slot /></globalThis.ThemeCtx.Provider>`,
      "src/app/index.html": `<main>
        <button class="next" onclick="setTheme(theme + '!')">next</button>
        <x-theme-only theme="{theme}"><x-toolbar><x-label name="a"></x-label></x-toolbar></x-theme-only>
        <x-label name="b"></x-label>
        <script>${SCOPE_CONTEXTS}
          const [theme, setTheme] = pp.state("only");
        </script>
      </main>`,
    });
    await settle();
    expect(texts(".label")).toEqual(["only/xx a", "plain/xx b"]);
    await click(".next");
    expect(texts(".label")).toEqual(["only!/xx a", "plain/xx b"]);
  });
});

describe("a card with a footer only when the page fills it", () => {
  it("provides to a consumer in a named slot the card shows by pp.props.<slot>", async () => {
    app.mount({
      ...COUNTER,
      ...SCOPES,
      "src/components/Card.html": `<article class="card"><globalThis.ThemeCtx.Provider value="{'card ' + pp.props.name}">
        <div class="card-body"><slot /></div>
        <template pp-for="x in pp.props.footer ? [1] : []"><footer key="footer" class="card-footer"><slot name="footer" /></footer></template>
      </globalThis.ThemeCtx.Provider></article>`,
      "src/app/index.html": `<main>
        <button class="page-inc" onclick="setCount(count + 1)">+</button>
        <x-card name="one"><x-label name="{'body' + count}"></x-label><x-label slot="footer" name="{'foot' + count}"></x-label></x-card>
        <x-card name="two"><x-label name="lone"></x-label></x-card>
        <script>${SCOPE_CONTEXTS}
          const [count, setCount] = pp.state(0);
        </script>
      </main>`,
    });
    await settle();
    expect($$(".card-footer")).toHaveLength(1);
    expect(texts(".label")).toEqual(["card one/xx body0", "card one/xx foot0", "card two/xx lone"]);
    await click(".page-inc");
    expect(texts(".label")).toEqual(["card one/xx body1", "card one/xx foot1", "card two/xx lone"]);
  });
});

describe("a chart whose bars read its scale inside an <svg> the page writes", () => {
  it("draws each bar from the context, follows the scale, and tells the chart which bar was clicked", async () => {
    app.mount({
      "src/components/Chart.html": `<figure class="chart"><button type="button" class="zoom" onclick="setScale(scale * 2)">zoom</button>
        <globalThis.CartCtx.Provider value="{chart}"><slot /></globalThis.CartCtx.Provider>
        <figcaption class="picked">{picked}</figcaption>
        <script>
          globalThis.CartCtx ??= pp.createContext(null);
          const [scale, setScale] = pp.state(1);
          const [picked, setPicked] = pp.state("");
          const chart = pp.memo(() => ({ scale, pick: setPicked }), [scale]);
        </script>
      </figure>`,
      "src/components/Bar.html": `<g class="bar"><rect class="bar-rect" x="{pp.props.at * 10}" width="8" height="{pp.props.value * chart.scale}" onclick="chart.pick(pp.props.name)"></rect><script>
        const chart = pp.context(globalThis.CartCtx);
      </script></g>`,
      "src/app/index.html": `<main>
        <button class="flip" onclick="setBars([...bars].reverse())">flip</button>
        <x-chart><svg class="plot" viewBox="0 0 100 100"><x-bar name="{bars[0].name}" at="{0}" value="{bars[0].value}"></x-bar><x-bar name="{bars[1].name}" at="{1}" value="{bars[1].value}"></x-bar></svg></x-chart>
        <script>const [bars, setBars] = pp.state([{ name: "a", value: 10 }, { name: "b", value: 20 }]);</script>
      </main>`,
    });
    await settle();
    const rects = () => Array.from(document.querySelectorAll(".bar-rect"));
    const attrs = (name: string) => rects().map((rect) => rect.getAttribute(name));
    expect(attrs("height")).toEqual(["10", "20"]);
    await click(".zoom");
    expect(attrs("height")).toEqual(["20", "40"]);
    rects()[1].dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await settle();
    expect(text(".picked")).toBe("b");
    await click(".flip");
    expect(attrs("height")).toEqual(["40", "20"]);
    expect(attrs("x")).toEqual(["0", "10"]);
    expect(rects().every((rect) => rect.namespaceURI === "http://www.w3.org/2000/svg")).toBe(true);
  });
});

describe("compound parts named by their folders", () => {
  it("takes <x-tabs-list> and <x-menu-list> from two files called List, each reading its own compound", async () => {
    app.mount({
      "src/components/tabs/Root.html": `<div class="tabs-root"><globalThis.TabsCtx.Provider value="{ctx}"><slot /></globalThis.TabsCtx.Provider><script>
        ${TABS_CONTEXT}
        const [value, setValue] = pp.state("a");
        const ctx = pp.memo(() => ({ value, select: setValue }), [value]);
      </script></div>`,
      "src/components/tabs/List.html": `<div class="tabs-list" data-value="{tabs.value}"><slot /><script>
        ${TABS_CONTEXT}
        const tabs = pp.context(globalThis.TabsCtx);
      </script></div>`,
      "src/components/tabs/Trigger.html": `<button type="button" class="tabs-trigger" onclick="tabs.select(pp.props.value)"><slot /><script>
        ${TABS_CONTEXT}
        const tabs = pp.context(globalThis.TabsCtx);
      </script></button>`,
      "src/components/menu/Root.html": `<div class="menu-root"><globalThis.MenuCtx.Provider value="{menu}"><slot /></globalThis.MenuCtx.Provider><script>
        globalThis.MenuCtx ??= pp.createContext(null);
        const [picked, setPicked] = pp.state("none");
        const menu = pp.memo(() => ({ picked, pick: setPicked }), [picked]);
      </script></div>`,
      "src/components/menu/List.html": `<ul class="menu-list" data-picked="{menu.picked}"><slot /><script>const menu = pp.context(globalThis.MenuCtx);</script></ul>`,
      "src/components/menu/Trigger.html": `<li><button type="button" class="menu-trigger" onclick="menu.pick(pp.props.value)"><slot /></button><script>const menu = pp.context(globalThis.MenuCtx);</script></li>`,
      "src/app/index.html": `<main>
        <x-tabs-root>
          <x-tabs-list><x-tabs-trigger value="b">B</x-tabs-trigger></x-tabs-list>
          <x-menu-root><x-menu-list><x-menu-trigger value="copy">copy</x-menu-trigger></x-menu-list></x-menu-root>
        </x-tabs-root>
      </main>`,
    });
    await settle();
    await click(".tabs-trigger");
    await click(".menu-trigger");
    expect($(".tabs-list").dataset.value).toBe("b");
    expect($(".menu-list").dataset.picked).toBe("copy");
  });
});

describe("a toaster in a layout that stays through a navigation", () => {
  it("keeps its toasts, and takes more from the next page", async () => {
    app.mount(
      {
        ...TOASTS,
        "src/app/layout.html": `<div class="shell"><x-toaster><slot /></x-toaster></div>`,
        "src/app/a/index.html": `<main class="a"><x-save-button what="a"></x-save-button></main>`,
        "src/app/b/index.html": `<main class="b"><x-toolbar><x-save-button what="b"></x-save-button></x-toolbar></main>`,
      },
      "/a",
    );
    await settle();
    await click(".save");
    await app.navigate("/b");
    await settle();
    expect(texts(".toast")).toEqual(["saved ax"]);
    await click(".b .save");
    expect(texts(".toast")).toEqual(["saved ax", "saved bx"]);
    await click(".dismiss", 0);
    expect(texts(".toast")).toEqual(["saved bx"]);
  });
});

describe("loops among passed children whose rows are more than plain elements", () => {
  it("gives each row its own provider when the provider is the row, inside children a component holds", async () => {
    app.mount({
      ...COUNTER,
      ...SCOPES,
      "src/app/index.html": `<main>
        <button class="flip" onclick="setRows([...rows].reverse())">flip</button>
        <button class="more" onclick="setRows([...rows, 'c'])">more</button>
        <x-theme-scope theme="outer">
          <x-toolbar><template pp-for="row in rows"><globalThis.ThemeCtx.Provider value="{row + '-theme'}"><div key="{row}" class="row"><x-label name="{row}"></x-label><x-counter label="{row}"></x-counter></div></globalThis.ThemeCtx.Provider></template><x-label name="after"></x-label></x-toolbar>
        </x-theme-scope>
        <script>${SCOPE_CONTEXTS}
          const [rows, setRows] = pp.state(["a", "b"]);
        </script>
      </main>`,
    });
    await settle();
    expect(texts(".label")).toEqual(["a-theme/xx a", "b-theme/xx b", "outer/xx after"]);
    await click(".counter-inc", 1);
    await click(".flip");
    await click(".more");
    await click(".theme-next");
    expect(texts(".label")).toEqual(["b-theme/xx b", "a-theme/xx a", "c-theme/xx c", "outer!/xx after"]);
    expect(texts(".counter")).toEqual(["b:1+", "a:0+", "c:0+"]);
  });

  it("chooses each row's component by a value, the rows reading a context from above", async () => {
    app.mount({
      ...COUNTER,
      ...SCOPES,
      "src/app/index.html": `<!-- import { Label, Counter } from "@/components" -->
      <main>
        <button class="flip" onclick="setRows([...rows].reverse())">flip</button>
        <button class="swap" onclick="setRows(rows.map((row) => ({ ...row, kind: row.kind === 'Label' ? 'Counter' : 'Label' })))">swap</button>
        <x-theme-scope theme="outer">
          <x-toolbar><template pp-for="row in rows"><span key="{row.id}" class="cell"><x-dynamic is="{row.kind}" name="{row.id}" label="{row.id}"></x-dynamic></span></template></x-toolbar>
        </x-theme-scope>
        <script>${SCOPE_CONTEXTS}
          const [rows, setRows] = pp.state([{ id: "a", kind: "Label" }, { id: "b", kind: "Counter" }]);
        </script>
      </main>`,
    });
    await settle();
    expect(text(".toolbar")).toBe("0+outer/xx ab:0+");
    await click(".counter-inc");
    await click(".flip");
    expect(text(".toolbar")).toBe("0+b:1+outer/xx a");
    await click(".swap");
    expect(text(".toolbar")).toBe("0+outer/xx ba:0+");
    await click(".theme-next");
    expect(text(".label")).toBe("outer!/xx b");
  });

  it("fills a named slot and the body of a card per row, each from its row", async () => {
    app.mount({
      ...COUNTER,
      ...SCOPES,
      "src/components/Card.html": `<article class="card"><header class="card-head"><slot name="head" /></header><globalThis.ThemeCtx.Provider value="{pp.props.tone}"><div class="card-body"><slot /></div></globalThis.ThemeCtx.Provider></article>`,
      "src/app/index.html": `<main>
        <button class="flip" onclick="setRows([...rows].reverse())">flip</button>
        <x-theme-scope theme="outer">
          <x-toolbar><template pp-for="(row, i) in rows"><x-card key="{row}" tone="{row + '-tone'}"><x-label slot="head" name="{'head ' + row + i}"></x-label><x-label name="{'body ' + row + i}"></x-label><x-counter label="{row}"></x-counter></x-card></template></x-toolbar>
        </x-theme-scope>
        <script>${SCOPE_CONTEXTS}
          const [rows, setRows] = pp.state(["a", "b"]);
        </script>
      </main>`,
    });
    await settle();
    expect(texts(".card-head")).toEqual(["outer/xx head a0", "outer/xx head b1"]);
    expect(texts(".card-body .label")).toEqual(["a-tone/xx body a0", "b-tone/xx body b1"]);
    await click(".counter-inc", 0);
    await click(".flip");
    await click(".theme-next");
    expect(texts(".card-head")).toEqual(["outer!/xx head b0", "outer!/xx head a1"]);
    expect(texts(".card-body .label")).toEqual(["b-tone/xx body b0", "a-tone/xx body a1"]);
    expect(texts(".counter")).toEqual(["b:0+", "a:1+"]);
  });

  it("gives each row of a render prop its own provider, the consumer written by the page", async () => {
    app.mount({
      ...COUNTER,
      ...SCOPES,
      "src/app/index.html": `<main>
        <button class="flip" onclick="setItems([...items].reverse())">flip</button>
        <button class="tick" onclick="setSuffix(suffix + '.')">tick</button>
        <x-each items="{items}">
          <template let="item, index"><globalThis.ThemeCtx.Provider value="{item + suffix}"><x-toolbar><x-label name="{index}"></x-label></x-toolbar></globalThis.ThemeCtx.Provider></template>
        </x-each>
        <script>${SCOPE_CONTEXTS}
          const [items, setItems] = pp.state(["a", "b"]);
          const [suffix, setSuffix] = pp.state("");
        </script>
      </main>`,
    });
    await settle();
    expect(texts(".label")).toEqual(["a/xx 0", "b/xx 1"]);
    await click(".toolbar-inc", 0);
    await click(".tick");
    await click(".flip");
    expect(texts(".label")).toEqual(["b./xx 0", "a./xx 1"]);
    expect(texts(".toolbar-n")).toEqual(["0", "1"]);
  });
});

describe("tabs moved by the keyboard", () => {
  it("handles a key pressed in a tab the page wrote in the list's own handler, and focuses the tab it selects", async () => {
    app.mount({
      ...COUNTER,
      "src/components/KeyTabs.html": `<div class="tabs" data-value="{value}">
        <globalThis.TabsCtx.Provider value="{ctx}"><slot /></globalThis.TabsCtx.Provider>
        <script>
          ${TABS_CONTEXT}
          const [value, setValue] = pp.state(pp.props.defaultValue);
          const [moved, setMoved] = pp.state(0);
          const move = (next) => { setValue(next); setMoved(moved + 1); };
          const ctx = pp.memo(() => ({ value, moved, select: setValue, move }), [value, moved]);
        </script>
      </div>`,
      "src/components/KeyList.html": `<div class="tab-list" role="tablist" pp-ref="list" onkeydown="onKey(event)"><slot /><script>
        ${TABS_CONTEXT}
        const tabs = pp.context(globalThis.TabsCtx);
        const list = pp.ref(null);
        const onKey = (event) => {
          const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
          if (!step) return;
          const order = Array.from(list.current.querySelectorAll("[role=tab]")).map((tab) => tab.dataset.tab);
          tabs.move(order[(order.indexOf(tabs.value) + step + order.length) % order.length]);
        };
      </script></div>`,
      "src/components/KeyTab.html": `<button type="button" class="tab {on ? 'on' : ''}" role="tab" pp-ref="root" data-tab="{pp.props.value}" tabindex="{on ? 0 : -1}" onclick="tabs.select(pp.props.value)"><slot /><script>
        ${TABS_CONTEXT}
        const tabs = pp.context(globalThis.TabsCtx);
        const root = pp.ref(null);
        const on = tabs.value === pp.props.value;
        pp.effect(() => { if (on && tabs.moved) root.current.focus(); }, [on, tabs.moved]);
      </script></button>`,
      "src/app/index.html": `<main>
        <button class="flip" onclick="setNames([...names].reverse())">flip</button>
        <button class="focus-last" onclick="last.current.focus()">focus last</button>
        <x-key-tabs default-value="a">
          <x-key-list>
            <template pp-for="name in names"><x-key-tab key="{name}" value="{name}">{name}</x-key-tab></template>
            <x-toolbar><x-key-tab pp-ref="last" value="z">z</x-key-tab></x-toolbar>
          </x-key-list>
        </x-key-tabs>
        <script>
          const last = pp.ref(null);
          const [names, setNames] = pp.state(["a", "b", "c"]);
        </script>
      </main>`,
    });
    await settle();
    const press = async (name: string) => {
      (document.activeElement ?? $(".tab")).dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true }));
      await settle();
    };
    $$(".tab")[0].focus();
    await press("ArrowRight");
    expect(active()).toEqual(["b"]);
    expect(document.activeElement).toBe($$(".tab")[1]);
    expect($$(".tab").map((tab) => tab.tabIndex)).toEqual([-1, 0, -1, -1]);
    await press("ArrowLeft");
    await press("ArrowLeft");
    expect(active()).toEqual(["z"]);
    expect(document.activeElement).toBe($$(".tab")[3]);
    await click(".flip");
    expect(texts(".tab")).toEqual(["c", "b", "a", "z"]);
    await press("ArrowRight");
    expect(active()).toEqual(["c"]);
    expect(document.activeElement).toBe($$(".tab")[0]);
    await click(".focus-last");
    expect(document.activeElement).toBe($$(".tab")[3]);
    expect(active()).toEqual(["c"]);
  });
});

describe("a dialog compound: a root, a trigger, the content and a close, each a part", () => {
  const FILES = {
    ...COUNTER,
    "src/components/DialogRoot.html": `<div class="dialog-root" data-open="{open ? 'yes' : 'no'}">
      <globalThis.DisclosureCtx.Provider value="{value}"><slot /></globalThis.DisclosureCtx.Provider>
      <script>
        globalThis.DisclosureCtx ??= pp.createContext(null);
        const [open, setOpen] = pp.state(false);
        const value = pp.memo(() => ({ open, setOpen, name: pp.props.name }), [open, pp.props.name]);
      </script>
    </div>`,
    "src/components/DialogTrigger.html": `<button type="button" class="dialog-trigger" onclick="dialog.setOpen(true)"><slot /><script>const dialog = pp.context(globalThis.DisclosureCtx);</script></button>`,
    "src/components/DialogClose.html": `<button type="button" class="dialog-close" onclick="dialog.setOpen(false)">close {dialog.name}<script>const dialog = pp.context(globalThis.DisclosureCtx);</script></button>`,
    "src/components/DialogContent.html": `<dialog class="dialog-content" pp-ref="box" onclose="dialog.setOpen(false)"><slot /><script>
      const dialog = pp.context(globalThis.DisclosureCtx);
      const box = pp.ref(null);
      pp.effect(() => {
        if (dialog.open && !box.current.open) box.current.showModal();
        if (!dialog.open && box.current.open) box.current.close();
      }, [dialog.open]);
    </script></dialog>`,
    "src/app/index.html": `<main>
      <p class="said">{name}</p>
      <template pp-for="row in rows">
        <x-dialog-root key="{row}" name="{row}">
          <x-toolbar><x-dialog-trigger>open {row}</x-dialog-trigger></x-toolbar>
          <x-dialog-content>
            <input class="name" value="{name}" oninput="setName(event.target.value)">
            <x-counter label="{row}"></x-counter>
            <x-dialog-root name="{row + ' inner'}">
              <x-dialog-trigger>more {row}</x-dialog-trigger>
              <x-dialog-content><x-dialog-close></x-dialog-close></x-dialog-content>
            </x-dialog-root>
            <x-dialog-close></x-dialog-close>
          </x-dialog-content>
        </x-dialog-root>
      </template>
      <button class="flip" onclick="setRows([...rows].reverse())">flip</button>
      <script>
        const [rows, setRows] = pp.state(["a", "b"]);
        const [name, setName] = pp.state("");
      </script>
    </main>`,
  };
  const opened = () => $$<HTMLDialogElement>(".dialog-content").map((box) => box.open);

  it("opens each from its own trigger, the inner one apart from the outer, through a reorder and a native close", async () => {
    app.mount(FILES);
    await settle();
    expect(texts(".dialog-close")).toEqual(["close a inner", "close a", "close b inner", "close b"]);
    await click(".dialog-trigger", 2);
    expect(opened()).toEqual([false, false, true, false]);
    await click(".dialog-trigger", 3);
    expect(opened()).toEqual([false, false, true, true]);
    await type(".name", "Ada", 1);
    await click(".counter-inc", 1);
    await click(".flip");
    expect(texts(".dialog-close")).toEqual(["close b inner", "close b", "close a inner", "close a"]);
    expect(opened()).toEqual([true, true, false, false]);
    expect($$<HTMLInputElement>(".name").map((input) => input.value)).toEqual(["Ada", "Ada"]);
    expect(texts(".counter")).toEqual(["b:1+", "a:0+"]);
    await click(".dialog-close", 0);
    expect(opened()).toEqual([true, false, false, false]);
    $$<HTMLDialogElement>(".dialog-content")[0].close();
    await settle();
    expect(opened()).toEqual([false, false, false, false]);
    expect($$(".dialog-root").map((root) => root.dataset.open)).toEqual(["no", "no", "no", "no"]);
    await click(".dialog-trigger", 0);
    expect(opened()).toEqual([true, false, false, false]);
  });
});

describe("two hundred tabs", () => {
  it("switches between any two, only the chosen panel shown", async () => {
    app.mount({
      ...TABS,
      "src/app/index.html": `<main>
        <x-tabs default-value="{0}">
          <x-tab-list><template pp-for="n in all"><x-tab key="{n}" value="{n}">t{n}</x-tab></template></x-tab-list>
          <template pp-for="n in all"><x-tab-panel key="{n}" value="{n}">p{n}</x-tab-panel></template>
        </x-tabs>
        <script>const all = Array.from({ length: 200 }, (_, n) => n);</script>
      </main>`,
    });
    await settle();
    expect(active()).toEqual(["t0"]);
    await click(".tab", 150);
    await click(".tab", 199);
    await click(".tab", 73);
    expect(active()).toEqual(["t73"]);
    expect(
      $$(".panel")
        .filter((panel) => !panel.hidden)
        .map((panel) => panel.textContent),
    ).toEqual(["p73"]);
  });
});

// ---------------------------------------------------------------- what compounds found

describe("a click a controlled checkbox or radio's handler refuses", () => {
  it("shows the state again in a checkbox and a radio pair whose handler did not take the click, as a text field does", async () => {
    app.mount({
      "src/app/index.html": `<main>
        <input type="checkbox" class="ck" checked="{on}" onchange="refuse(event.target.checked)">
        <input type="radio" name="pick" class="rd" checked="{pick === 'a'}" onchange="refuse('a')">
        <input type="radio" name="pick" class="rd" checked="{pick === 'b'}" onchange="refuse('b')">
        <input class="tx" value="{name}" oninput="refuse(event.target.value)">
        <script>
          const [on] = pp.state(false);
          const [pick] = pp.state("a");
          const [name] = pp.state("ada");
          const refuse = () => {};
        </script>
      </main>`,
    });
    await settle();
    await type(".tx", "bob");
    expect($<HTMLInputElement>(".tx").value).toBe("ada");
    await click(".ck");
    expect($<HTMLInputElement>(".ck").checked).toBe(false);
    await click(".rd", 1);
    expect($$<HTMLInputElement>(".rd").map((radio) => radio.checked)).toEqual([true, false]);
  });

  it("keeps the checked radio where the page's value is when the page refuses the change", async () => {
    app.mount(RADIO);
    await settle();
    await click(".lock");
    await click(".radio-input", 2);
    expect(text(".said")).toBe("red");
    expect(checked()).toEqual([true, false, false]);
    expect(formValue()).toBe("red");
    await click(".lock");
    await click(".radio-input", 2);
    expect(checked()).toEqual([false, false, true]);
    expect(formValue()).toBe("blue");
  });
});

describe("the effect cleanups of one render all run before its effects", () => {
  it("runs the cleanup of the sibling that stops being active before the effect of the one that starts", async () => {
    app.mount({
      "src/components/Live.html": `<i class="live">{pp.props.name}<script>
        pp.effect(() => {
          if (!pp.props.on) return;
          edgeLog.push("show " + pp.props.name);
          return () => edgeLog.push("hide " + pp.props.name);
        }, [pp.props.on]);
      </script></i>`,
      "src/app/index.html": `<main>
        <button class="go-a" onclick="setAt('a')">a</button>
        <button class="go-b" onclick="setAt('b')">b</button>
        <x-live name="a" on="{at === 'a'}"></x-live>
        <x-live name="b" on="{at === 'b'}"></x-live>
        <script>const [at, setAt] = pp.state("a");</script>
      </main>`,
    });
    await settle();
    await click(".go-b");
    expect(log()).toEqual(["show a", "hide a", "show b"]);
    await click(".go-a");
    expect(log()).toEqual(["show a", "hide a", "show b", "hide b", "show a"]);
  });

  it("runs the cleanup of the part that stops being active before the effect of the part that starts", async () => {
    app.mount({
      ...TABS,
      "src/components/Live.html": `<div class="live" data-on="{on ? 'yes' : 'no'}"><slot /><script>
        ${TABS_CONTEXT}
        const tabs = pp.context(globalThis.TabsCtx);
        const on = tabs.value === pp.props.value;
        pp.effect(() => {
          if (!on) return;
          edgeLog.push("show " + pp.props.value);
          return () => edgeLog.push("hide " + pp.props.value);
        }, [on]);
      </script></div>`,
      "src/app/index.html": `<main>
        <x-tabs>
          <x-tab value="a">A</x-tab><x-tab value="b">B</x-tab><x-tab value="c">C</x-tab>
          <x-live value="a">a</x-live><x-toolbar><x-live value="b">b</x-live></x-toolbar><x-live value="c">c</x-live>
        </x-tabs>
      </main>`,
    });
    await settle();
    expect(log()).toEqual(["show a"]);
    await click(".tab", 1);
    expect(log()).toEqual(["show a", "hide a", "show b"]);
    await click(".tab", 0);
    expect(log()).toEqual(["show a", "hide a", "show b", "hide b", "show a"]);
    await click(".tab", 2);
    await click(".tab", 1);
    expect(log().slice(5)).toEqual(["hide a", "show c", "hide c", "show b"]);
  });
});

describe("a component in a loop inside an <svg> among passed children", () => {
  it("renders the shape of each row's component, as it does when the page's own <svg> holds the loop", async () => {
    app.mount({
      "src/components/Frame.html": `<figure class="frame"><slot /></figure>`,
      "src/components/Bar.html": `<g class="bar"><rect class="bar-rect" width="8"></rect></g>`,
      "src/app/index.html": `<main>
        <svg class="own"><template pp-for="bar in bars"><x-bar key="{bar}"></x-bar></template></svg>
        <x-frame><svg class="passed"><template pp-for="bar in bars"><x-bar key="{bar}"></x-bar></template></svg></x-frame>
        <script>const bars = [1, 2];</script>
      </main>`,
    });
    await settle();
    expect(document.querySelectorAll(".own .bar-rect")).toHaveLength(2);
    expect(document.querySelectorAll(".passed .bar")).toHaveLength(2);
    expect(document.querySelectorAll(".passed .bar-rect")).toHaveLength(2);
  });
});

describe("a key on <x-dynamic>", () => {
  const COUNT = {
    "src/components/Count.html": `<span class="count">{pp.props.label}:{n}<button type="button" class="count-inc" onclick="setN(n + 1)">+</button><script>const [n, setN] = pp.state(0);</script></span>`,
  };

  it("keeps each row's state with its key when the rows are <x-dynamic key>, as rows of <x-count key> do", async () => {
    app.mount({
      ...COUNT,
      "src/app/index.html": `<!-- import { Count } from "@/components" -->
      <main>
        <button class="flip" onclick="setRows([...rows].reverse())">flip</button>
        <div class="plain"><template pp-for="row in rows"><x-count key="{row}" label="{row}"></x-count></template></div>
        <div class="chosen"><template pp-for="row in rows"><x-dynamic key="{row}" is="{'Count'}" label="{row}"></x-dynamic></template></div>
        <script>const [rows, setRows] = pp.state(["a", "b"]);</script>
      </main>`,
    });
    await settle();
    await click(".plain .count-inc", 1);
    await click(".chosen .count-inc", 1);
    await click(".flip");
    expect(texts(".plain .count")).toEqual(["b:1+", "a:0+"]);
    expect(texts(".chosen .count")).toEqual(["b:1+", "a:0+"]);
  });

  it("starts the component again when the key of an <x-dynamic> outside a loop changes, as <x-count key> does", async () => {
    app.mount({
      ...COUNT,
      "src/app/index.html": `<!-- import { Count } from "@/components" -->
      <main>
        <button class="reset" onclick="setVersion(version + 1)">reset</button>
        <div class="plain"><x-count key="{version}" label="c"></x-count></div>
        <div class="chosen"><x-dynamic key="{version}" is="{'Count'}" label="c"></x-dynamic></div>
        <script>const [version, setVersion] = pp.state(0);</script>
      </main>`,
    });
    await settle();
    await click(".plain .count-inc");
    await click(".chosen .count-inc");
    await click(".reset");
    expect(text(".plain .count")).toBe("c:0+");
    expect(text(".chosen .count")).toBe("c:0+");
  });
});
