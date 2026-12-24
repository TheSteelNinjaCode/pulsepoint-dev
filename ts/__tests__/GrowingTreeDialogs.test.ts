import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { $, $$, click, createAppHarness, settle, text, texts, type } from "./fixtures/app-harness.js";

// Native <dialog>s as a tree grows around them: a modal per row of a list
// that reorders while one is open, a modal inside a modal, a modal whose
// children come through two more components and a provider, a modal chosen
// by a value, and forms inside them. Each test ends with nothing said in the
// console.

const app = createAppHarness();
const log = () => (globalThis as any).edgeLog as string[];

// jsdom has no `showModal` or `close`; these do what the page sees of them.
const dialog = HTMLDialogElement.prototype as { showModal?: () => void; close?: () => void };
const had = { showModal: dialog.showModal, close: dialog.close };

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
    (globalThis as any).ModalDepth = undefined;
  }
});

const MODAL = {
  "src/components/Modal.html": `<dialog class="modal {pp.props.class ?? ''}" pp-ref="box" onclose="pp.props.onClose()">
    <header class="modal-title">{pp.props.title}</header>
    <slot />
    <script>
      const box = pp.ref(null);
      pp.effect(() => {
        if (pp.props.open && !box.current.open) box.current.showModal();
        if (!pp.props.open && box.current.open) box.current.close();
      }, [pp.props.open]);
      pp.effect(() => { edgeLog.push("modal in"); return () => edgeLog.push("modal out"); }, []);
    </script>
  </dialog>`,
  "src/components/NameField.html": `<label class="name-field">{pp.props.label}
    <input class="name-input" value="{pp.props.value}" oninput="pp.props.onChange(event.target.value)">
  </label>`,
};

const isOpen = (selector: string, index = 0) => ($$(selector)[index] as HTMLDialogElement).open;

describe("a modal per row of a list", () => {
  const FILES = {
    ...MODAL,
    "src/app/index.html": `<main>
      <button class="sort" onclick="setPeople([...people].sort((a, b) => a.name.localeCompare(b.name)))">sort</button>
      <ul>
        <template pp-for="person in people">
          <li key="{person.id}" class="person">
            <button class="edit" onclick="setEditing(person.id)">{person.name}</button>
            <button class="drop" onclick="setPeople(people.filter((p) => p.id !== person.id))">x</button>
            <x-modal title="{'Edit ' + person.name}" open="{editing === person.id}" on-close="{() => setEditing(null)}">
              <x-name-field label="Name" value="{person.name}" on-change="{(v) => rename(person.id, v)}"></x-name-field>
              <button class="row-drop" onclick="setPeople(people.filter((p) => p.id !== person.id))">remove</button>
            </x-modal>
          </li>
        </template>
      </ul>
      <script>
        const [people, setPeople] = pp.state([{ id: 1, name: "Cy" }, { id: 2, name: "Ada" }, { id: 3, name: "Bo" }]);
        const [editing, setEditing] = pp.state(null);
        const rename = (id, name) => setPeople(people.map((p) => (p.id === id ? { ...p, name } : p)));
      </script>
    </main>`,
  };

  it("opens only the row's own modal, and edits the row from inside it", async () => {
    app.mount(FILES);
    await settle();
    await click(".edit", 1);
    expect($$(".modal").map((_, i) => isOpen(".modal", i))).toEqual([false, true, false]);
    await type(".name-input", "Adele", 1);
    expect(texts(".edit")).toEqual(["Cy", "Adele", "Bo"]);
    expect(texts(".modal-title")).toEqual(["Edit Cy", "Edit Adele", "Edit Bo"]);
    expect($$<HTMLInputElement>(".name-input")[1].value).toBe("Adele");
  });

  it("keeps the open modal, its field and its focus when the rows reorder under it", async () => {
    app.mount(FILES);
    await settle();
    await click(".edit", 0);
    const field = $$<HTMLInputElement>(".name-input")[0];
    const box = $$(".modal")[0] as HTMLDialogElement;
    field.focus();
    await type(".name-input", "Cyd", 0);
    await click(".sort");
    expect(texts(".edit")).toEqual(["Ada", "Bo", "Cyd"]);
    expect($$(".modal")[2]).toBe(box);
    expect(box.open).toBe(true);
    expect($$<HTMLInputElement>(".name-input")[2]).toBe(field);
    expect(document.activeElement).toBe(field);
    expect(log().filter((line) => line === "modal out")).toEqual([]);
  });

  it("lets a button inside the open modal remove its own row", async () => {
    app.mount(FILES);
    await settle();
    await click(".edit", 1);
    await click(".row-drop", 1);
    expect(texts(".edit")).toEqual(["Cy", "Bo"]);
    expect(log().filter((line) => line === "modal out")).toHaveLength(1);
    await click(".edit", 1);
    expect($$(".modal").map((_, i) => isOpen(".modal", i))).toEqual([false, true]);
  });
});

describe("a modal inside a modal", () => {
  it("opens and closes each by its own state, and writes the page from the inner one", async () => {
    app.mount({
      ...MODAL,
      "src/app/index.html": `<main>
        <button class="open-outer" onclick="setOuter(true)">open</button>
        <p class="said">{name}</p>
        <x-modal class="outer" title="Outer" open="{outer}" on-close="{() => setOuter(false)}">
          <button class="open-inner" onclick="setInner(true)">more</button>
          <x-modal class="inner" title="{'Inner for ' + name}" open="{inner}" on-close="{() => setInner(false)}">
            <x-name-field label="Name" value="{name}" on-change="{(v) => setName(v)}"></x-name-field>
            <button class="close-inner" onclick="setInner(false)">done</button>
          </x-modal>
        </x-modal>
        <script>
          const [outer, setOuter] = pp.state(false);
          const [inner, setInner] = pp.state(false);
          const [name, setName] = pp.state("Ada");
        </script>
      </main>`,
    });
    await settle();
    await click(".open-outer");
    expect([isOpen(".outer"), isOpen(".inner")]).toEqual([true, false]);
    await click(".open-inner");
    expect([isOpen(".outer"), isOpen(".inner")]).toEqual([true, true]);
    await type(".name-input", "Bo");
    expect(text(".said")).toBe("Bo");
    expect(text(".inner .modal-title")).toBe("Inner for Bo");
    await click(".close-inner");
    expect([isOpen(".outer"), isOpen(".inner")]).toEqual([true, false]);
    ($(".outer") as HTMLDialogElement).close();
    await settle();
    expect([isOpen(".outer"), isOpen(".inner")]).toEqual([false, false]);
    await click(".open-outer");
    expect($<HTMLInputElement>(".name-input").value).toBe("Bo");
  });
});

describe("a modal whose children come through two more components", () => {
  it("reads a provider between them from a consumer the page wrote inside the dialog", async () => {
    app.mount({
      ...MODAL,
      "src/components/Depth.html": `<span class="depth">{depth}<script>const depth = pp.context(globalThis.ModalDepth);</script></span>`,
      "src/components/Sheet.html": `<div class="sheet">
        <button class="sheet-deeper" onclick="setDepth(depth + 1)">deeper</button>
        <globalThis.ModalDepth.Provider value="{depth}">
          <x-modal title="{pp.props.title}" open="{pp.props.open}" on-close="{pp.props.onClose}"><form method="dialog" class="sheet-form"><slot /></form></x-modal>
        </globalThis.ModalDepth.Provider>
        <script>
          globalThis.ModalDepth ??= pp.createContext(0);
          const [depth, setDepth] = pp.state(1);
        </script>
      </div>`,
      "src/components/Wizard.html": `<section class="wizard">
        <x-sheet title="{'Step ' + step}" open="{pp.props.open}" on-close="{pp.props.onClose}">
          <p class="step">step {step}</p><slot /><button type="button" class="next" onclick="setStep(step + 1)">next</button>
        </x-sheet>
        <script>const [step, setStep] = pp.state(1);</script>
      </section>`,
      "src/app/index.html": `<main>
        <button class="open" onclick="setOpen(true)">open</button>
        <p class="said">{name}</p>
        <x-wizard open="{open}" on-close="{() => setOpen(false)}">
          <x-name-field label="Name" value="{name}" on-change="{(v) => setName(v)}"></x-name-field>
          <x-depth></x-depth>
        </x-wizard>
        <script>
          globalThis.ModalDepth ??= pp.createContext(0);
          const [open, setOpen] = pp.state(false);
          const [name, setName] = pp.state("");
        </script>
      </main>`,
    });
    await settle();
    await click(".open");
    expect(isOpen(".modal")).toBe(true);
    expect(text(".sheet-form .step")).toBe("step 1");
    expect(text(".sheet-form .depth")).toBe("1");
    await type(".name-input", "Ada");
    expect(text(".said")).toBe("Ada");
    await click(".next");
    expect(text(".modal-title")).toBe("Step 2");
    expect(text(".sheet-form .step")).toBe("step 2");
    expect($<HTMLInputElement>(".name-input").value).toBe("Ada");
    await click(".sheet-deeper");
    expect(text(".sheet-form .depth")).toBe("2");
    expect(isOpen(".modal")).toBe(true);
    expect(log()).toEqual(["modal in"]);
  });
});

describe("a modal chosen by a value", () => {
  it("places the page's children in whichever component the value names", async () => {
    app.mount({
      ...MODAL,
      "src/components/Drawer.html": `<aside class="drawer" data-open="{pp.props.open ? 'yes' : 'no'}"><h2 class="drawer-title">{pp.props.title}</h2><slot /></aside>`,
      "src/app/index.html": `<!-- import { Modal, Drawer } from "@/components" -->
      <main>
        <button class="open" onclick="setOpen(!open)">open</button>
        <button class="swap" onclick="setKind(kind === 'Modal' ? 'Drawer' : 'Modal')">swap</button>
        <p class="said">{name}</p>
        <x-dynamic is="{kind}" title="{kind + ' ' + name}" open="{open}" on-close="{() => setOpen(false)}">
          <x-name-field label="Name" value="{name}" on-change="{(v) => setName(v)}"></x-name-field>
        </x-dynamic>
        <script>
          const [kind, setKind] = pp.state("Modal");
          const [open, setOpen] = pp.state(false);
          const [name, setName] = pp.state("Ada");
        </script>
      </main>`,
    });
    await settle();
    await click(".open");
    expect(isOpen(".modal")).toBe(true);
    await type(".modal .name-input", "Bo");
    expect(text(".modal-title")).toBe("Modal Bo");
    await click(".swap");
    expect($$(".modal")).toHaveLength(0);
    expect($(".drawer").dataset.open).toBe("yes");
    expect($<HTMLInputElement>(".drawer .name-input").value).toBe("Bo");
    await type(".drawer .name-input", "Cy");
    expect(text(".drawer-title")).toBe("Drawer Cy");
    await click(".swap");
    await settle();
    expect(isOpen(".modal")).toBe(true);
    expect($<HTMLInputElement>(".modal .name-input").value).toBe("Cy");
  });
});

describe("a form inside a modal inside a component", () => {
  const FILES = {
    ...MODAL,
    "src/components/TagList.html": `<ul class="tags">
      <template pp-for="(tag, i) in pp.props.tags">
        <li key="{tag}" class="tag">{tag}<button type="button" class="tag-drop" onclick="pp.props.onDrop(i)">x</button></li>
      </template>
    </ul>`,
    "src/components/Editor.html": `<section class="editor">
      <x-modal title="Tags" open="{pp.props.open}" on-close="{pp.props.onClose}">
        <form class="editor-form" onsubmit="add(event)">
          <input class="draft" name="draft" value="{draft}" oninput="setDraft(event.target.value)">
          <label><input type="checkbox" class="shout" checked="{shout}" onchange="setShout(event.target.checked)"> shout</label>
          <button class="add">add</button>
          <x-tag-list tags="{pp.props.tags}" on-drop="{(i) => pp.props.onChange(pp.props.tags.filter((_, at) => at !== i))}"></x-tag-list>
        </form>
      </x-modal>
      <script>
        const [draft, setDraft] = pp.state("");
        const [shout, setShout] = pp.state(false);
        function add(event) {
          event.preventDefault();
          if (!draft) return;
          pp.props.onChange([...pp.props.tags, shout ? draft.toUpperCase() : draft]);
          setDraft("");
        }
      </script>
    </section>`,
    "src/app/index.html": `<main>
      <button class="open" onclick="setOpen(true)">open</button>
      <p class="said">{tags.join(",")}</p>
      <x-editor open="{open}" tags="{tags}" on-change="{(next) => setTags(next)}" on-close="{() => setOpen(false)}"></x-editor>
      <script>
        const [open, setOpen] = pp.state(false);
        const [tags, setTags] = pp.state(["a"]);
      </script>
    </main>`,
  };

  const submit = async () => {
    $(".editor-form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await settle();
  };

  it("submits into the page's list, clears the draft, and keeps the checkbox", async () => {
    app.mount(FILES);
    await settle();
    await click(".open");
    await type(".draft", "b");
    await submit();
    expect(text(".said")).toBe("a,b");
    expect($<HTMLInputElement>(".draft").value).toBe("");
    const box = $<HTMLInputElement>(".shout");
    box.checked = true;
    box.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    await type(".draft", "c");
    await submit();
    expect(text(".said")).toBe("a,b,C");
    expect(box.checked).toBe(true);
    expect(texts(".tag")).toEqual(["ax", "bx", "Cx"]);
    expect(isOpen(".modal")).toBe(true);
  });

  it("drops a tag from a list inside the form, each row with the index it has now", async () => {
    app.mount({ ...FILES, "src/app/index.html": FILES["src/app/index.html"].replace(`["a"]`, `["a", "b", "c"]`) });
    await settle();
    await click(".open");
    await click(".tag-drop", 0);
    expect(text(".said")).toBe("b,c");
    await click(".tag-drop", 1);
    expect(text(".said")).toBe("b");
    await click(".tag-drop", 0);
    expect(text(".said")).toBe("");
    expect($$(".tag")).toHaveLength(0);
  });
});

describe("a modal that comes and goes with its opener", () => {
  it("mounts open, closes with its state, and leaves nothing behind when its row goes", async () => {
    app.mount({
      ...MODAL,
      "src/app/index.html": `<main>
        <button class="toggle" onclick="setShown(!shown)">toggle</button>
        <template pp-for="x in shown ? [1] : []">
          <x-modal key="m" title="{'Hello ' + n}" open="{true}" on-close="{() => setShown(false)}">
            <button class="inc" onclick="setN(n + 1)">{n}</button>
          </x-modal>
        </template>
        <script>
          const [shown, setShown] = pp.state(false);
          const [n, setN] = pp.state(0);
        </script>
      </main>`,
    });
    await settle();
    expect($$(".modal")).toHaveLength(0);
    await click(".toggle");
    expect(isOpen(".modal")).toBe(true);
    await click(".inc");
    expect(text(".modal-title")).toBe("Hello 1");
    ($(".modal") as HTMLDialogElement).close();
    await settle();
    expect($$(".modal")).toHaveLength(0);
    expect(log()).toEqual(["modal in", "modal out"]);
    await click(".toggle");
    expect(isOpen(".modal")).toBe(true);
    expect(text(".inc")).toBe("1");
  });
});

describe("a popover menu per row", () => {
  it("gives every row's menu its own id and runs the row's handler from inside it", async () => {
    app.mount({
      "src/components/Menu.html": `<div class="menu">
        <button class="menu-open" popovertarget="{id}">{pp.props.label}</button>
        <ul id="{id}" popover class="menu-list"><slot /></ul>
        <script>const id = pp.id();</script>
      </div>`,
      "src/app/index.html": `<main>
        <p class="said">{picked}</p>
        <button class="flip" onclick="setRows([...rows].reverse())">flip</button>
        <template pp-for="row in rows">
          <x-menu key="{row}" label="{'menu ' + row}">
            <li><button class="pick" onclick="setPicked(row + '!')">{row}</button></li>
          </x-menu>
        </template>
        <script>
          const [rows, setRows] = pp.state(["a", "b"]);
          const [picked, setPicked] = pp.state("");
        </script>
      </main>`,
    });
    await settle();
    const ids = $$(".menu-list").map((list) => list.id);
    expect(new Set(ids).size).toBe(2);
    expect($$(".menu-open").map((button) => button.getAttribute("popovertarget"))).toEqual(ids);
    await click(".pick", 1);
    expect(text(".said")).toBe("b!");
    await click(".flip");
    expect($$(".menu-list").map((list) => list.id)).toEqual([...ids].reverse());
    await click(".pick", 1);
    expect(text(".said")).toBe("a!");
  });
});
