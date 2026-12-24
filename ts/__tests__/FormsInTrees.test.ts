import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { $, $$, click, createAppHarness, settle, text, texts, type } from "./fixtures/app-harness.js";

// Forms whose native controls are spread over a tree of components: one
// `<form>` with its controls two to four components down, some passed as
// children and passed on, some in loop rows and render props; radio and
// checkbox groups made of several components; selects controlled through
// several levels while their options change; every kind of native control
// at depth; validation, disabling, labels and the `form` attribute across
// components; a wizard in a modal, a field array and a cart. Each test ends
// with nothing said in the console.

const app = createAppHarness();

// jsdom has no `showModal` or `close`; these do what the page sees of them.
const dialog = HTMLDialogElement.prototype as { showModal?: () => void; close?: () => void };
const had = { showModal: dialog.showModal, close: dialog.close };

beforeEach(() => {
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
    (globalThis as any).Choice = undefined;
  }
});

const values = (selector: string) => $$<HTMLInputElement>(selector).map((el) => el.value);
const checks = (selector: string) => $$<HTMLInputElement>(selector).map((el) => el.checked);
const entries = (selector: string) =>
  [...new FormData($<HTMLFormElement>(selector)).entries()].map(([name, value]) => `${name}=${String(value)}`);

/** The user picks `value` in a `<select>`, a date, or any control that says so with `change`. */
async function choose(selector: string, value: string, index = 0): Promise<void> {
  const el = $$<HTMLSelectElement>(selector)[index];
  if (!el) throw new Error(`${selector}[${index}] not found`);
  el.value = value;
  el.dispatchEvent(new Event("change", { bubbles: true }));
  await settle();
}

/** The user types `inserted` at `at` in a focused text field, the caret left after it. */
async function insert(el: HTMLInputElement, at: number, inserted: string): Promise<void> {
  el.focus();
  el.value = el.value.slice(0, at) + inserted + el.value.slice(at);
  el.setSelectionRange(at + inserted.length, at + inserted.length);
  el.dispatchEvent(new InputEvent("input", { bubbles: true, data: inserted, inputType: "insertText" }));
  await settle();
}

const PARTS = {
  "src/components/Box.html": `<div class="box"><slot /></div>`,
  "src/components/Group.html": `<section class="group"><x-box><fieldset class="group-set" disabled="{pp.props.locked}"><legend class="group-legend">{pp.props.legend}</legend><slot /></fieldset></x-box></section>`,
  "src/components/TextField.html": `<label class="field">{pp.props.label} <input class="field-input" name="{pp.props.name}" value="{pp.props.value}" oninput="pp.props.onChange(event.target.value)"></label>`,
  "src/components/Each.html": `<div class="each"><template pp-for="item in pp.props.items"><span key="{item}" class="each-row"><slot item="{item}" /></span></template></div>`,
  "src/components/Actions.html": `<div class="actions"><button class="send" name="intent" value="save">Send</button><button type="reset" class="reset">Reset</button><button type="button" class="noop">Noop</button></div>`,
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

describe("one form whose controls are spread over a tree of components", () => {
  const FILES = {
    ...PARTS,
    "src/app/index.html": `<main>
      <p class="sent">{sent}</p>
      <button class="flip" onclick="setTags([...tags].reverse())">flip</button>
      <form id="f" onsubmit="send(event)">
        <x-group legend="Who">
          <x-text-field label="First" name="first" value="{first}" on-change="{(v) => setFirst(v)}"></x-text-field>
          <input class="plain" name="plain" value="p">
        </x-group>
        <template pp-for="(tag, i) in tags">
          <x-text-field key="{tag.id}" label="{'Tag ' + i}" name="{'tag-' + tag.id}" value="{tag.text}" on-change="{(v) => setTags(tags.map((t) => (t.id === tag.id ? { ...t, text: v } : t)))}"></x-text-field>
        </template>
        <x-each items="{extras}"><template let="item"><input class="extra" name="{'extra-' + item}" value="{item.toUpperCase()}"></template></x-each>
        <x-actions></x-actions>
      </form>
      <script>
        const [first, setFirst] = pp.state("Ada");
        const [tags, setTags] = pp.state([{ id: 1, text: "x" }, { id: 2, text: "y" }]);
        const [extras] = pp.state(["a", "b"]);
        const [sent, setSent] = pp.state("");
        function send(event) {
          event.preventDefault();
          setSent([...new FormData(event.target).entries()].map(([k, v]) => k + "=" + v).join("&"));
        }
      </script>
    </main>`,
  };

  it("has every control once, under its name and in document order, however deep it is written", async () => {
    app.mount(FILES);
    await settle();
    expect(entries("#f")).toEqual(["first=Ada", "plain=p", "tag-1=x", "tag-2=y", "extra-a=A", "extra-b=B"]);
    const form = $<HTMLFormElement>("#f");
    expect([...form.elements].map((el) => el.className)).toEqual([
      "group-set", "field-input", "plain", "field-input", "field-input", "extra", "extra", "send", "reset", "noop",
    ]);
    expect($$<HTMLInputElement>(".field-input").every((el) => el.form === form)).toBe(true);
  });

  it("follows what is typed at any depth, and the order of rows that move", async () => {
    app.mount(FILES);
    await settle();
    await type(".field-input", "Grace", 0);
    await type(".field-input", "yy", 2);
    await type(".plain", "typed");
    await click(".flip");
    expect(entries("#f")).toEqual(["first=Grace", "plain=typed", "tag-2=yy", "tag-1=x", "extra-a=A", "extra-b=B"]);
    expect(texts(".field")).toEqual(["First", "Tag 0", "Tag 1"]);
  });

  it("is submitted by a button another component wrote, to the handler of the file the form is written in", async () => {
    app.mount(FILES);
    await settle();
    await click(".noop");
    expect(text(".sent")).toBe("");
    await type(".field-input", "Bo", 1);
    await click(".send");
    expect(text(".sent")).toBe("first=Ada&plain=p&tag-1=Bo&tag-2=y&extra-a=A&extra-b=B");
  });
});

describe("a form that is a component's root, its controls the page's children", () => {
  const FILES = {
    ...PARTS,
    "src/components/FormShell.html": `<form class="shell" novalidate="{pp.props.lenient}" onsubmit="handle(event)" onreset="pp.props.onReset?.()">
      <x-group legend="{pp.props.legend}"><slot /></x-group>
      <x-actions></x-actions>
      <script>
        function handle(event) {
          event.preventDefault();
          pp.props.onSubmit(Object.fromEntries(new FormData(event.target)));
        }
      </script>
    </form>`,
    "src/app/index.html": `<main>
      <p class="sent">{JSON.stringify(sent)}</p>
      <p class="said">{name}/{String(agree)}</p>
      <button class="tick" onclick="setTick(tick + 1)">{tick}</button>
      <x-form-shell legend="Profile" lenient="{lenient}" on-submit="{(data) => setSent(data)}" on-reset="{() => { setName('Ada'); setAgree(false); }}">
        <x-text-field label="Name" name="name" value="{name}" on-change="{(v) => setName(v)}"></x-text-field>
        <input class="plain" name="plain" value="p" required>
        <textarea class="area" name="area">first text</textarea>
        <input type="checkbox" class="plain-box" name="news" checked>
        <select class="plain-select" name="color"><option value="r">R</option><option value="g" selected>G</option></select>
        <input type="checkbox" class="agree" name="agree" checked="{agree}" onchange="setAgree(event.target.checked)">
      </x-form-shell>
      <button class="lenient" onclick="setLenient(true)">lenient</button>
      <script>
        const [name, setName] = pp.state("Ada");
        const [agree, setAgree] = pp.state(false);
        const [sent, setSent] = pp.state(null);
        const [tick, setTick] = pp.state(0);
        const [lenient, setLenient] = pp.state(false);
      </script>
    </main>`,
  };

  it("hands its writer the values of controls the page passed it through two more components", async () => {
    app.mount(FILES);
    await settle();
    await type(".field-input", "Grace");
    await click(".agree");
    await click(".send");
    expect(JSON.parse(text(".sent"))).toEqual({ name: "Grace", plain: "p", area: "first text", news: "on", color: "g", agree: "on" });
  });

  it("returns plain defaults on reset, and controlled fields to what the reset handler makes the state", async () => {
    app.mount(FILES);
    await settle();
    await type(".field-input", "Grace");
    await type(".plain", "typed");
    await type(".area", "typed text");
    await click(".plain-box");
    await choose(".plain-select", "r");
    await click(".agree");
    expect(text(".said")).toBe("Grace/true");
    await click(".reset");
    expect(text(".said")).toBe("Ada/false");
    expect(values(".field-input")).toEqual(["Ada"]);
    expect(checks(".agree")).toEqual([false]);
    expect(values(".plain")).toEqual(["p"]);
    expect($<HTMLTextAreaElement>(".area").value).toBe("first text");
    expect(checks(".plain-box")).toEqual([true]);
    expect($<HTMLSelectElement>(".plain-select").value).toBe("g");
  });

  it("is not submitted while a passed control is invalid, until the page makes it lenient", async () => {
    app.mount(FILES);
    await settle();
    await type(".plain", "");
    await click(".send");
    expect(text(".sent")).toBe("null");
    expect($<HTMLFormElement>(".shell").checkValidity()).toBe(false);
    await click(".lenient");
    expect($<HTMLFormElement>(".shell").noValidate).toBe(true);
    await click(".send");
    expect(JSON.parse(text(".sent")).plain).toBe("");
  });
});

describe("a form reset with no handler", () => {
  const FILES = {
    ...PARTS,
    "src/app/index.html": `<main>
      <p class="said">{name}/{String(agree)}/{color}</p>
      <button class="tick" onclick="setTick(tick + 1)">{tick}</button>
      <form id="f">
        <x-group legend="Profile">
          <x-text-field label="Name" name="name" value="{name}" on-change="{(v) => setName(v)}"></x-text-field>
          <input type="checkbox" class="agree" name="agree" checked="{agree}" onchange="setAgree(event.target.checked)">
          <select class="color" name="color" value="{color}" onchange="setColor(event.target.value)"><option value="r">R</option><option value="g">G</option></select>
        </x-group>
      </form>
      <script>
        const [name, setName] = pp.state("Ada");
        const [agree, setAgree] = pp.state(true);
        const [color, setColor] = pp.state("g");
        const [tick, setTick] = pp.state(0);
      </script>
    </main>`,
  };

  it("shows the state again in controlled fields at the next render of the page at the latest", async () => {
    app.mount(FILES);
    await settle();
    $<HTMLFormElement>("#f").reset();
    await settle();
    await click(".tick");
    expect(values(".field-input")).toEqual(["Ada"]);
    expect(checks(".agree")).toEqual([true]);
    expect($<HTMLSelectElement>(".color").value).toBe("g");
    expect(entries("#f")).toEqual(["name=Ada", "agree=on", "color=g"]);
  });
});

describe("a radio group whose radios are separate components", () => {
  const RADIO = {
    ...PARTS,
    "src/components/Radio.html": `<label class="radio"><input type="radio" class="radio-input" name="{pp.props.name}" value="{pp.props.value}" checked="{pp.props.checked}" onchange="pp.props.onPick(pp.props.value)"> <slot /></label>`,
  };
  const FILES = {
    ...RADIO,
    "src/app/index.html": `<main>
      <p class="said">{size}</p>
      <button class="flip" onclick="setSizes([...sizes].reverse())">flip</button>
      <button class="lock" onclick="setLocked(!locked)">lock</button>
      <button class="large" onclick="setSize('l')">large</button>
      <form id="f">
        <template pp-for="s in sizes">
          <x-radio key="{s}" name="size" value="{s}" checked="{size === s}" on-pick="{(v) => (locked ? null : setSize(v))}">{s.toUpperCase()}</x-radio>
        </template>
      </form>
      <script>
        const [sizes, setSizes] = pp.state(["s", "m", "l"]);
        const [size, setSize] = pp.state("m");
        const [locked, setLocked] = pp.state(false);
      </script>
    </main>`,
  };

  it("checks the one the state names, and submits one value for the group", async () => {
    app.mount(FILES);
    await settle();
    expect(checks(".radio-input")).toEqual([false, true, false]);
    expect(texts(".radio")).toEqual(["S", "M", "L"]);
    await click(".radio-input", 2);
    expect(text(".said")).toBe("l");
    expect(checks(".radio-input")).toEqual([false, false, true]);
    expect(entries("#f")).toEqual(["size=l"]);
    await click(".large");
    await click(".radio", 0);
    expect(text(".said")).toBe("s");
    expect(checks(".radio-input")).toEqual([true, false, false]);
  });

  it("keeps the checked radio through a reorder and a pick from the page", async () => {
    app.mount(FILES);
    await settle();
    const medium = $$<HTMLInputElement>(".radio-input")[1];
    await click(".flip");
    expect(values(".radio-input")).toEqual(["l", "m", "s"]);
    expect($$<HTMLInputElement>(".radio-input")[1]).toBe(medium);
    expect(checks(".radio-input")).toEqual([false, true, false]);
    await click(".large");
    expect(checks(".radio-input")).toEqual([true, false, false]);
    expect(entries("#f")).toEqual(["size=l"]);
  });

  it("is one group to the form, whichever component wrote each radio", async () => {
    app.mount(FILES);
    await settle();
    const group = $<HTMLFormElement>("#f").elements.namedItem("size") as RadioNodeList;
    expect(group).toHaveLength(3);
    expect(group.value).toBe("m");
    await click(".radio-input", 0);
    expect(group.value).toBe("s");
    expect(text(".said")).toBe("s");
  });
});

describe("a radio group as a provider with its items passed through a dialog", () => {
  const FILES = {
    ...PARTS,
    "src/components/RadioGroup.html": `<div class="radio-group" role="radiogroup">
      <globalThis.Choice.Provider value="{choice}"><slot /></globalThis.Choice.Provider>
      <script>
        globalThis.Choice ??= pp.createContext(null);
        const choice = pp.memo(() => ({ name: pp.props.name, value: pp.props.value, pick: (v) => pp.props.onChange(v) }), [pp.props.name, pp.props.value]);
      </script>
    </div>`,
    "src/components/RadioItem.html": `<label class="item"><input type="radio" class="item-input" name="{group.name}" value="{pp.props.value}" checked="{group.value === pp.props.value}" onchange="group.pick(pp.props.value)"> <slot />
      <script>
        globalThis.Choice ??= pp.createContext(null);
        const group = pp.context(globalThis.Choice);
      </script>
    </label>`,
    "src/app/index.html": `<main>
      <button class="open" onclick="setOpen(true)">open</button>
      <button class="more" onclick="setPaid([...paid, 'team'])">more</button>
      <button class="flip" onclick="setPaid([...paid].reverse())">flip</button>
      <p class="said">{plan}</p>
      <x-modal title="{'Plan: ' + plan}" open="{open}" on-close="{() => setOpen(false)}">
        <form method="dialog" id="f">
          <x-group legend="Plans">
            <x-radio-group name="plan" value="{plan}" on-change="{(v) => setPlan(v)}">
              <x-radio-item value="free">Free</x-radio-item>
              <template pp-for="p in paid"><x-radio-item key="{p}" value="{p}">{p} ({plan === p ? 'yours' : 'paid'})</x-radio-item></template>
            </x-radio-group>
          </x-group>
        </form>
      </x-modal>
      <script>
        globalThis.Choice ??= pp.createContext(null);
        const [open, setOpen] = pp.state(false);
        const [plan, setPlan] = pp.state("free");
        const [paid, setPaid] = pp.state(["pro", "max"]);
      </script>
    </main>`,
  };

  it("checks the item the page's state names, from inside the open dialog and after rows come and move", async () => {
    app.mount(FILES);
    await settle();
    await click(".open");
    expect(checks(".item-input")).toEqual([true, false, false]);
    expect(values(".item-input")).toEqual(["free", "pro", "max"]);
    await click(".item-input", 2);
    expect(text(".said")).toBe("max");
    expect(text(".modal-title")).toBe("Plan: max");
    expect(texts(".item")).toEqual(["Free", "pro (paid)", "max (yours)"]);
    expect(checks(".item-input")).toEqual([false, false, true]);
    await click(".more");
    await click(".flip");
    expect(values(".item-input")).toEqual(["free", "team", "max", "pro"]);
    expect(checks(".item-input")).toEqual([false, false, true, false]);
    await click(".item-input", 1);
    expect(checks(".item-input")).toEqual([false, true, false, false]);
    expect(entries("#f")).toEqual(["plan=team"]);
    expect($<HTMLDialogElement>(".modal").open).toBe(true);
  });
});

describe("a checkbox group with a box for all of them", () => {
  const FILES = {
    "src/components/CheckRow.html": `<li class="check-row"><label><input type="checkbox" class="row-box" name="{pp.props.name}" value="{pp.props.value}" checked="{pp.props.checked}" onchange="pp.props.onToggle(event.target.checked)"> <slot /></label></li>`,
    "src/components/CheckList.html": `<fieldset class="check-list">
      <label><input type="checkbox" class="all" pp-ref="all" checked="{allOn}" onchange="pp.props.onChange(event.target.checked ? pp.props.options : [])"> all</label>
      <ul><template pp-for="o in pp.props.options"><x-check-row key="{o}" name="{pp.props.name}" value="{o}" checked="{pp.props.value.includes(o)}" on-toggle="{(on) => toggle(o, on)}">{o}!</x-check-row></template></ul>
      <script>
        const all = pp.ref(null);
        const allOn = pp.props.value.length === pp.props.options.length;
        const some = pp.props.value.length > 0 && !allOn;
        pp.effect(() => { all.current.indeterminate = some; }, [some]);
        function toggle(o, on) {
          pp.props.onChange(on ? [...pp.props.value, o] : pp.props.value.filter((v) => v !== o));
        }
      </script>
    </fieldset>`,
    "src/app/index.html": `<main>
      <p class="said">{chosen.join(",")}</p>
      <button class="flip" onclick="setOptions([...options].reverse())">flip</button>
      <form id="f">
        <x-check-list name="pick" options="{options}" value="{chosen}" on-change="{(next) => setChosen(next)}"></x-check-list>
      </form>
      <script>
        const [options, setOptions] = pp.state(["a", "b", "c", "d"]);
        const [chosen, setChosen] = pp.state(["a"]);
      </script>
    </main>`,
  };

  it("checks the rows the array names, marks the box for all indeterminate, and submits each checked value", async () => {
    app.mount(FILES);
    await settle();
    const all = $<HTMLInputElement>(".all");
    expect(checks(".row-box")).toEqual([true, false, false, false]);
    expect([all.checked, all.indeterminate]).toEqual([false, true]);
    await click(".row-box", 1);
    expect(text(".said")).toBe("a,b");
    expect(new FormData($<HTMLFormElement>("#f")).getAll("pick")).toEqual(["a", "b"]);
    await click(".flip");
    expect(texts(".check-row")).toEqual(["d!", "c!", "b!", "a!"]);
    expect(checks(".row-box")).toEqual([false, false, true, true]);
    expect(new FormData($<HTMLFormElement>("#f")).getAll("pick")).toEqual(["b", "a"]);
  });

  it("follows the box for all both ways, and each row back out of it", async () => {
    app.mount(FILES);
    await settle();
    const all = $<HTMLInputElement>(".all");
    await click(".row-box", 1);
    await click(".row-box", 2);
    expect(text(".said")).toBe("a,b,c");
    expect(checks(".row-box")).toEqual([true, true, true, false]);
    expect([all.checked, all.indeterminate]).toEqual([false, true]);
    await click(".all");
    expect(text(".said")).toBe("a,b,c,d");
    expect(checks(".row-box")).toEqual([true, true, true, true]);
    expect([all.checked, all.indeterminate]).toEqual([true, false]);
    await click(".row-box", 3);
    expect(text(".said")).toBe("a,b,c");
    expect([all.checked, all.indeterminate]).toEqual([false, true]);
    await click(".all");
    await click(".all");
    expect(text(".said")).toBe("");
    expect(checks(".row-box")).toEqual([false, false, false, false]);
    expect([all.checked, all.indeterminate]).toEqual([false, false]);
  });
});

describe("a select controlled through three components", () => {
  const FILES = {
    "src/components/Pick.html": `<select class="pick" name="{pp.props.name}" value="{pp.props.value}" onchange="pp.props.onChange(event.target.value)">
      <option value="">none</option>
      <template pp-for="group in pp.props.groups">
        <optgroup key="{group.label}" label="{group.label}">
          <template pp-for="o in group.options"><option key="{o}" value="{o}">{o}</option></template>
        </optgroup>
      </template>
    </select>`,
    "src/components/Labeled.html": `<label class="labeled"><span class="labeled-text">{pp.props.label}</span> <slot /></label>`,
    "src/components/FilterBar.html": `<div class="bar"><x-labeled label="{'Fruit: ' + pp.props.value}"><x-pick name="fruit" value="{pp.props.value}" groups="{pp.props.groups}" on-change="{pp.props.onChange}"></x-pick></x-labeled></div>`,
    "src/app/index.html": `<main>
      <p class="said">{fruit}</p>
      <button class="flip" onclick="setGroups([...groups].reverse().map((g) => ({ ...g, options: [...g.options].reverse() })))">flip</button>
      <button class="drop" onclick="setGroups(groups.map((g) => ({ ...g, options: g.options.filter((o) => o !== 'pear') })))">drop</button>
      <button class="back" onclick="setGroups(groups.map((g) => (g.label === 'B' ? { ...g, options: [...g.options, 'pear'] } : g)))">back</button>
      <button class="fig" onclick="addFig()">fig</button>
      <form id="f"><x-filter-bar value="{fruit}" groups="{groups}" on-change="{(v) => setFruit(v)}"></x-filter-bar></form>
      <script>
        const [groups, setGroups] = pp.state([{ label: "A", options: ["apple", "kiwi"] }, { label: "B", options: ["pear"] }]);
        const [fruit, setFruit] = pp.state("kiwi");
        function addFig() {
          setGroups([...groups, { label: "C", options: ["fig"] }]);
          setFruit("fig");
        }
      </script>
    </main>`,
  };
  const pick = () => $<HTMLSelectElement>(".pick");
  const options = () => [...pick().options].map((o) => o.value);

  it("shows the page's value among options two loops write, and tells the page what is chosen", async () => {
    app.mount(FILES);
    await settle();
    expect(options()).toEqual(["", "apple", "kiwi", "pear"]);
    expect(pick().value).toBe("kiwi");
    expect($<HTMLLabelElement>(".labeled").control).toBe(pick());
    await choose(".pick", "pear");
    expect(text(".said")).toBe("pear");
    expect(text(".labeled-text")).toBe("Fruit: pear");
    expect(entries("#f")).toEqual(["fruit=pear"]);
  });

  it("keeps the chosen option chosen while groups and options move around it", async () => {
    app.mount(FILES);
    await settle();
    await click(".flip");
    expect(options()).toEqual(["", "pear", "kiwi", "apple"]);
    expect(pick().value).toBe("kiwi");
    expect([...pick().selectedOptions].map((o) => o.value)).toEqual(["kiwi"]);
  });

  it("chooses an option that arrives in the render that names it", async () => {
    app.mount(FILES);
    await settle();
    await click(".fig");
    expect(options()).toEqual(["", "apple", "kiwi", "pear", "fig"]);
    expect(pick().value).toBe("fig");
    expect(text(".labeled-text")).toBe("Fruit: fig");
  });

  it("shows the state's option again once it is back among the options", async () => {
    app.mount(FILES);
    await settle();
    await choose(".pick", "pear");
    await click(".drop");
    expect(text(".said")).toBe("pear");
    expect(options()).toEqual(["", "apple", "kiwi"]);
    await click(".back");
    expect(options()).toEqual(["", "apple", "kiwi", "pear"]);
    expect(pick().value).toBe("pear");
  });
});

describe("a multiple select whose options are passed on to it", () => {
  const FILES = {
    "src/components/MultiPick.html": `<select multiple class="multi" name="{pp.props.name}" value="{pp.props.value}" onchange="pp.props.onChange([...event.target.selectedOptions].map((o) => o.value))"><slot /></select>`,
    "src/components/Titled.html": `<section class="titled"><h4 class="titled-h">{pp.props.title}</h4><x-multi-pick name="{pp.props.name}" value="{pp.props.value}" on-change="{pp.props.onChange}"><slot /></x-multi-pick></section>`,
    "src/app/index.html": `<main>
      <button class="more" onclick="addAndChoose()">more</button>
      <button class="fewer" onclick="setMore(more.filter((o) => o !== 'c'))">fewer</button>
      <button class="flip" onclick="setMore([...more].reverse())">flip</button>
      <form id="f">
        <x-titled title="{chosen.join('+')}" name="tags" value="{chosen}" on-change="{(v) => setChosen(v)}">
          <option value="a">A</option>
          <template pp-for="o in more"><option key="{o}" value="{o}">{o.toUpperCase()}</option></template>
        </x-titled>
      </form>
      <script>
        const [more, setMore] = pp.state(["b", "c"]);
        const [chosen, setChosen] = pp.state(["a", "c"]);
        function addAndChoose() {
          setMore([...more, "d"]);
          setChosen([...chosen, "d"]);
        }
      </script>
    </main>`,
  };
  const selected = () => [...$<HTMLSelectElement>(".multi").selectedOptions].map((o) => o.value);

  it("selects every option the array names, also one that arrives with it, and submits them all", async () => {
    app.mount(FILES);
    await settle();
    expect([...$<HTMLSelectElement>(".multi").options].map((o) => o.text)).toEqual(["A", "B", "C"]);
    expect(selected()).toEqual(["a", "c"]);
    $<HTMLSelectElement>(".multi").options[1].selected = true;
    $(".multi").dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    expect(text(".titled-h")).toBe("a+b+c");
    await click(".more");
    expect(selected()).toEqual(["a", "b", "c", "d"]);
    expect(new FormData($<HTMLFormElement>("#f")).getAll("tags")).toEqual(["a", "b", "c", "d"]);
    await click(".flip");
    expect([...$<HTMLSelectElement>(".multi").options].map((o) => o.value)).toEqual(["a", "d", "c", "b"]);
    expect(selected()).toEqual(["a", "d", "c", "b"]);
    await click(".fewer");
    expect(selected()).toEqual(["a", "d", "b"]);
  });
});

describe("selects that depend on each other in rows of components", () => {
  it("replaces the second select's options and its value in one render", async () => {
    app.mount({
      "src/components/Choice.html": `<select class="choice {pp.props.class ?? ''}" value="{pp.props.value}" onchange="pp.props.onChange(event.target.value)">
        <template pp-for="o in pp.props.options"><option key="{o}" value="{o}">{o}</option></template>
      </select>`,
      "src/components/Trip.html": `<li class="trip">
        <x-choice class="country" value="{pp.props.trip.country}" options="{Object.keys(pp.props.cities)}" on-change="{(c) => pp.props.onChange({ country: c, city: pp.props.cities[c][0] })}"></x-choice>
        <x-choice class="city" value="{pp.props.trip.city}" options="{pp.props.cities[pp.props.trip.country]}" on-change="{(city) => pp.props.onChange({ ...pp.props.trip, city })}"></x-choice>
      </li>`,
      "src/app/index.html": `<main>
        <p class="said">{trips.map((t) => t.country + ":" + t.city).join(" ")}</p>
        <ul><template pp-for="(trip, i) in trips"><x-trip key="{i}" trip="{trip}" cities="{cities}" on-change="{(next) => setTrips(trips.map((t, at) => (at === i ? next : t)))}"></x-trip></template></ul>
        <script>
          const cities = { fr: ["paris", "lyon"], jp: ["tokyo", "osaka", "kyoto"] };
          const [trips, setTrips] = pp.state([{ country: "fr", city: "lyon" }, { country: "jp", city: "kyoto" }]);
        </script>
      </main>`,
    });
    await settle();
    expect(values(".city")).toEqual(["lyon", "kyoto"]);
    await choose(".country", "jp", 0);
    expect(text(".said")).toBe("jp:tokyo jp:kyoto");
    expect([...$$<HTMLSelectElement>(".city")[0].options].map((o) => o.value)).toEqual(["tokyo", "osaka", "kyoto"]);
    expect(values(".city")).toEqual(["tokyo", "kyoto"]);
    await choose(".city", "osaka", 0);
    await choose(".country", "fr", 1);
    expect(text(".said")).toBe("jp:osaka fr:paris");
    expect(values(".country")).toEqual(["jp", "fr"]);
    expect(values(".city")).toEqual(["osaka", "paris"]);
  });
});

describe("every kind of native control, two components down", () => {
  const FILES = {
    ...PARTS,
    "src/components/Kitchen.html": `<div class="kitchen">
      <textarea class="k-area" name="area" value="{m.area}" oninput="set('area', event.target.value)"></textarea>
      <input type="number" class="k-num" name="num" value="{m.num}" oninput="set('num', event.target.value)">
      <input type="date" class="k-date" name="date" value="{m.date}" onchange="set('date', event.target.value)">
      <input type="time" class="k-time" name="time" value="{m.time}" onchange="set('time', event.target.value)">
      <input type="range" class="k-range" name="range" value="{m.range}" min="{m.lo}" max="{m.hi}" oninput="set('range', Number(event.target.value))">
      <input type="color" class="k-color" name="color" value="{m.color}" oninput="set('color', event.target.value)">
      <input type="file" class="k-file" value="{m.file}" disabled="{m.locked}" onchange="set('files', event.target.files.length)">
      <input type="hidden" class="k-hidden" name="token" value="{m.token}">
      <output class="k-out" name="out">{m.num}/{m.range}</output>
      <progress class="k-progress" value="{m.done}" max="{m.hi}"></progress>
      <meter class="k-meter" value="{m.range}" min="{m.lo}" max="{m.hi}" low="{m.lo + 10}"></meter>
      <script>
        const m = pp.props.model;
        const set = pp.props.onSet;
      </script>
    </div>`,
    "src/app/index.html": `<main>
      <p class="said">{JSON.stringify(model)}</p>
      <button class="wider" onclick="setModel({ ...model, hi: 2000, range: 1500 })">wider</button>
      <button class="done" onclick="setModel({ ...model, done: 250 })">done</button>
      <button class="lock" onclick="setModel({ ...model, locked: true, token: 't2' })">lock</button>
      <form id="f"><x-group legend="All"><x-kitchen model="{model}" on-set="{(key, value) => setModel({ ...model, [key]: value })}"></x-kitchen></x-group></form>
      <script>
        const [model, setModel] = pp.state({ area: "two\\nlines", done: 0, num: 5, date: "2026-12-21", time: "09:30", range: 500, lo: 0, hi: 1000, color: "#ff0000", token: "t1" });
      </script>
    </main>`,
  };
  const model = () => JSON.parse(text(".said"));

  it("shows each control's value from one object the page holds", async () => {
    app.mount(FILES);
    await settle();
    expect($<HTMLTextAreaElement>(".k-area").value).toBe("two\nlines");
    expect(values(".k-num, .k-date, .k-time, .k-color, .k-hidden")).toEqual(["5", "2026-12-21", "09:30", "#ff0000", "t1"]);
    expect(text(".k-out")).toBe("5/500");
    expect($<HTMLOutputElement>(".k-out").value).toBe("5/500");
    expect(entries("#f").slice(1)).toEqual(["num=5", "date=2026-12-21", "time=09:30", "range=500", "color=#ff0000", "token=t1"]);
  });

  it("writes a range's value inside the bounds written after it, at mount and when both change", async () => {
    app.mount(FILES);
    await settle();
    expect($<HTMLInputElement>(".k-range").value).toBe("500");
    expect($<HTMLMeterElement>(".k-meter").value).toBe(500);
    expect($<HTMLMeterElement>(".k-meter").low).toBe(10);
    await click(".wider");
    expect($<HTMLInputElement>(".k-range").max).toBe("2000");
    expect($<HTMLInputElement>(".k-range").value).toBe("1500");
    expect($<HTMLMeterElement>(".k-meter").value).toBe(1500);
    await type(".k-range", "40");
    expect(model().range).toBe(40);
    expect(text(".k-out")).toBe("5/40");
  });

  it("moves a progress bar by a value of the bounds the same object gives", async () => {
    app.mount(FILES);
    await settle();
    const progress = $<HTMLProgressElement>(".k-progress");
    expect([progress.value, progress.max, progress.position]).toEqual([0, 1000, 0]);
    await click(".done");
    expect([progress.value, progress.max, progress.position]).toEqual([250, 1000, 0.25]);
    await click(".wider");
    expect([progress.value, progress.max, progress.position]).toEqual([250, 2000, 0.125]);
  });

  it("takes what the user sets in each, and leaves a file field alone", async () => {
    app.mount(FILES);
    await settle();
    await type(".k-area", "more\ntext");
    await type(".k-num", "12");
    await choose(".k-date", "2027-01-02");
    await choose(".k-time", "23:59");
    await type(".k-color", "#00ff00");
    expect(model()).toMatchObject({ area: "more\ntext", num: "12", date: "2027-01-02", time: "23:59", color: "#00ff00" });
    expect(values(".k-num, .k-date, .k-time, .k-color")).toEqual(["12", "2027-01-02", "23:59", "#00ff00"]);
    const file = $<HTMLInputElement>(".k-file");
    expect([file.value, file.disabled]).toEqual(["", false]);
    await click(".lock");
    expect([file.value, file.disabled]).toEqual(["", true]);
    expect(values(".k-hidden")).toEqual(["t2"]);
  });
});

describe("a details element and an editable region inside components", () => {
  it("opens with the page's state and tells the page when the user toggles it", async () => {
    app.mount({
      ...PARTS,
      "src/components/Disclosure.html": `<details class="disc" open="{pp.props.open}" ontoggle="pp.props.onToggle(event.target.open)"><summary class="disc-sum">{pp.props.summary}</summary><slot /></details>`,
      "src/app/index.html": `<main>
        <button class="show" onclick="setOpen(true)">show</button>
        <x-box><x-disclosure summary="{open ? 'Less' : 'More'}" open="{open}" on-toggle="{(next) => setOpen(next)}"><input class="inside" value="{note}" oninput="setNote(event.target.value)"></x-disclosure></x-box>
        <script>
          const [open, setOpen] = pp.state(false);
          const [note, setNote] = pp.state("n");
        </script>
      </main>`,
    });
    await settle();
    const details = $<HTMLDetailsElement>(".disc");
    expect(details.open).toBe(false);
    await click(".show");
    expect(details.open).toBe(true);
    expect(text(".disc-sum")).toBe("Less");
    await type(".inside", "typed");
    details.open = false;
    details.dispatchEvent(new Event("toggle"));
    await settle();
    expect(text(".disc-sum")).toBe("More");
    expect(details.hasAttribute("open")).toBe(false);
    expect(values(".inside")).toEqual(["typed"]);
  });

  it("keeps what was typed into an editable region while the page renders what it heard", async () => {
    app.mount({
      ...PARTS,
      "src/components/Editable.html": `<div class="editable" contenteditable="true" oninput="pp.props.onChange(event.target.textContent)"><slot /></div>`,
      "src/app/index.html": `<main>
        <p class="said">{length}</p>
        <x-box><x-editable on-change="{(t) => setLength(t.length)}"><b class="start">hello</b></x-editable></x-box>
        <script>const [length, setLength] = pp.state(0);</script>
      </main>`,
    });
    await settle();
    const editable = $(".editable");
    editable.append(" world");
    editable.dispatchEvent(new InputEvent("input", { bubbles: true }));
    await settle();
    expect(text(".said")).toBe("11");
    expect(editable.textContent).toBe("hello world");
  });
});

describe("a controlled field that changes or refuses what is typed, three components down", () => {
  const FILES = {
    ...PARTS,
    "src/components/Labeled.html": `<label class="labeled"><span class="labeled-text">{pp.props.label}</span> <slot /></label>`,
    "src/components/Code.html": `<div class="code"><x-labeled label="{pp.props.label + ' (' + pp.props.value.length + ')'}"><input class="code-input" value="{pp.props.value}" maxlength="{pp.props.max}" oninput="pp.props.onChange(event.target.value)"></x-labeled></div>`,
    "src/app/index.html": `<main>
      <p class="said">{code}/{pin}</p>
      <x-group legend="Codes">
        <x-code label="Code" max="{40}" value="{code}" on-change="{(v) => setCode(v.toUpperCase())}"></x-code>
        <x-code label="Pin" max="{4}" value="{pin}" on-change="{(v) => (/^[0-9]*$/.test(v) ? setPin(v) : null)}"></x-code>
        <x-code label="Word" max="{40}" value="{word}" on-change="{(v) => setWord(v)}"></x-code>
      </x-group>
      <script>
        const [code, setCode] = pp.state("ABCD");
        const [pin, setPin] = pp.state("12");
        const [word, setWord] = pp.state("");
      </script>
    </main>`,
  };

  it("shows the changed text with the caret where the user left it", async () => {
    app.mount(FILES);
    await settle();
    const field = $$<HTMLInputElement>(".code-input")[0];
    await insert(field, 2, "x");
    expect(text(".said")).toBe("ABXCD/12");
    expect(field.value).toBe("ABXCD");
    expect([field.selectionStart, field.selectionEnd]).toEqual([3, 3]);
    expect(texts(".labeled-text")).toEqual(["Code (5)", "Pin (2)", "Word (0)"]);
    expect(document.activeElement).toBe(field);
  });

  it("shows the state again, the caret kept, when the page refuses a character", async () => {
    app.mount(FILES);
    await settle();
    const field = $$<HTMLInputElement>(".code-input")[1];
    expect(field.maxLength).toBe(4);
    await insert(field, 1, "a");
    expect(text(".said")).toBe("ABCD/12");
    expect(field.value).toBe("12");
    await insert(field, 1, "9");
    expect(text(".said")).toBe("ABCD/192");
    expect(field.value).toBe("192");
    expect(field.selectionStart).toBe(2);
  });

  it("keeps a composition going while each step renders three components", async () => {
    app.mount(FILES);
    await settle();
    const field = $$<HTMLInputElement>(".code-input")[2];
    field.focus();
    field.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true, data: "" }));
    for (const step of ["n", "ni", "nih"]) {
      field.value = step;
      field.setSelectionRange(step.length, step.length);
      field.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true, data: step }));
      await settle();
      expect(field.value).toBe(step);
      expect(field.selectionStart).toBe(step.length);
      expect(texts(".labeled-text")[2]).toBe("Word (" + step.length + ")");
    }
    field.value = "你";
    field.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "你" }));
    field.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: false, data: "你" }));
    await settle();
    expect(field.value).toBe("你");
    expect(texts(".labeled-text")[2]).toBe("Word (1)");
    expect(document.activeElement).toBe(field);
  });
});

describe("uncontrolled fields in rows that are components, passed on into a list", () => {
  const FILES = {
    ...PARTS,
    "src/components/Row.html": `<li class="row"><span class="row-name">{pp.props.name}</span><input class="row-note" name="{'note-' + pp.props.name}"><input class="row-default" name="d" value="dflt"><input type="checkbox" class="row-check"><slot /></li>`,
    "src/components/Sheet.html": `<div class="sheet"><x-box><ul class="sheet-list"><slot /></ul></x-box></div>`,
    "src/app/index.html": `<main>
      <button class="flip" onclick="setRows([...rows].reverse())">flip</button>
      <button class="drop" onclick="setRows(rows.filter((r) => r.id !== 2))">drop</button>
      <button class="add" onclick="setRows([{ id: 9, name: 'new' }, ...rows])">add</button>
      <button class="rename" onclick="setRows(rows.map((r) => ({ ...r, name: r.name + '2' })))">rename</button>
      <form id="f">
        <x-sheet>
          <template pp-for="r in rows"><x-row key="{r.id}" name="{r.name}"><input class="row-kid" placeholder="{r.name}"></x-row></template>
        </x-sheet>
      </form>
      <script>const [rows, setRows] = pp.state([{ id: 1, name: "a" }, { id: 2, name: "b" }, { id: 3, name: "c" }]);</script>
    </main>`,
  };
  const fill = async () => {
    for (const [i, name] of ["a", "b", "c"].entries()) {
      await type(".row-note", `note ${name}`, i);
      await type(".row-default", `default ${name}`, i);
      await type(".row-kid", `kid ${name}`, i);
    }
    await click(".row-check", 1);
  };

  it("moves what was typed with its row, and keeps it when rows come, go and are renamed", async () => {
    app.mount(FILES);
    await settle();
    await fill();
    const kid = $$(".row-kid")[2];
    await click(".flip");
    expect(texts(".row-name")).toEqual(["c", "b", "a"]);
    expect(values(".row-note")).toEqual(["note c", "note b", "note a"]);
    expect(values(".row-default")).toEqual(["default c", "default b", "default a"]);
    expect(values(".row-kid")).toEqual(["kid c", "kid b", "kid a"]);
    expect($$(".row-kid")[0]).toBe(kid);
    expect(checks(".row-check")).toEqual([false, true, false]);
    await click(".add");
    await click(".drop");
    await click(".rename");
    expect(texts(".row-name")).toEqual(["new2", "c2", "a2"]);
    expect(values(".row-note")).toEqual(["", "note c", "note a"]);
    expect(values(".row-default")).toEqual(["dflt", "default c", "default a"]);
    expect(values(".row-kid")).toEqual(["", "kid c", "kid a"]);
    expect($$<HTMLInputElement>(".row-kid").map((el) => el.placeholder)).toEqual(["new2", "c2", "a2"]);
    expect(entries("#f")).toEqual(["note-new2=", "d=dflt", "note-c2=note c", "d=default c", "note-a2=note a", "d=default a"]);
  });

  it("returns every row to HTML's defaults when the form around the tree is reset", async () => {
    app.mount(FILES);
    await settle();
    await fill();
    await click(".flip");
    $<HTMLFormElement>("#f").reset();
    await settle();
    expect(values(".row-note")).toEqual(["", "", ""]);
    expect(values(".row-default")).toEqual(["dflt", "dflt", "dflt"]);
    expect(values(".row-kid")).toEqual(["", "", ""]);
    expect(checks(".row-check")).toEqual([false, false, false]);
    expect(texts(".row-name")).toEqual(["c", "b", "a"]);
  });
});

describe("validation attributes that come from props", () => {
  const FILES = {
    ...PARTS,
    "src/components/Checked.html": `<label class="checked">{pp.props.label}
      <input class="checked-input" pp-ref="input" type="{pp.props.type ?? 'text'}" name="{pp.props.name}" required="{pp.props.required}" pattern="{pp.props.pattern}" minlength="{pp.props.minLength}" min="{pp.props.min}" max="{pp.props.max}" readonly="{pp.props.readOnly}" disabled="{pp.props.disabled}">
      <script>
        const input = pp.ref(null);
        pp.effect(() => { input.current.setCustomValidity(pp.props.error ?? ""); }, [pp.props.error]);
      </script>
    </label>`,
    "src/app/index.html": `<main>
      <p class="sent">{sent}</p>
      <button class="relax" onclick="setRules({ required: false, pattern: '[A-Z]+', minLength: 1, min: 0, max: 200 })">relax</button>
      <button class="taken" onclick="setError('That name is taken')">taken</button>
      <button class="free" onclick="setError(null)">free</button>
      <button class="freeze" onclick="setFrozen(true)">freeze</button>
      <form id="f" onsubmit="send(event)">
        <x-group legend="Rules">
          <x-checked label="Name" name="name" required="{rules.required}" pattern="{rules.pattern}" min-length="{rules.minLength}" error="{error}" read-only="{frozen}"></x-checked>
          <x-checked label="Age" name="age" type="number" min="{rules.min}" max="{rules.max}" disabled="{frozen}"></x-checked>
        </x-group>
        <x-actions></x-actions>
      </form>
      <script>
        const [rules, setRules] = pp.state({ required: true, pattern: "[a-z]+", minLength: 2, min: 18, max: 99 });
        const [error, setError] = pp.state(null);
        const [frozen, setFrozen] = pp.state(false);
        const [sent, setSent] = pp.state(0);
        function send(event) {
          event.preventDefault();
          setSent(sent + 1);
        }
      </script>
    </main>`,
  };
  const field = (index: number) => $$<HTMLInputElement>(".checked-input")[index];

  it("makes the control invalid by the rule the page hands down, and valid when the rule changes", async () => {
    app.mount(FILES);
    await settle();
    expect(field(0).validity.valueMissing).toBe(true);
    expect(field(0).matches(":invalid")).toBe(true);
    await type(".checked-input", "ADA", 0);
    expect(field(0).validity.patternMismatch).toBe(true);
    await type(".checked-input", "7", 1);
    expect(field(1).validity.rangeUnderflow).toBe(true);
    expect($<HTMLFormElement>("#f").checkValidity()).toBe(false);
    await click(".send");
    expect(text(".sent")).toBe("0");
    await click(".relax");
    expect([field(0).required, field(0).pattern, field(0).minLength, field(1).min, field(1).max]).toEqual([false, "[A-Z]+", 1, "0", "200"]);
    expect($<HTMLFormElement>("#f").checkValidity()).toBe(true);
    expect($$(":invalid")).toHaveLength(0);
    await click(".send");
    expect(text(".sent")).toBe("1");
  });

  it("sets a custom message from an effect, and clears it", async () => {
    app.mount(FILES);
    await settle();
    await type(".checked-input", "ada", 0);
    expect(field(0).validity.valid).toBe(true);
    await click(".taken");
    expect(field(0).validity.customError).toBe(true);
    expect(field(0).validationMessage).toBe("That name is taken");
    expect($<HTMLFormElement>("#f").checkValidity()).toBe(false);
    await click(".free");
    expect(field(0).validity.valid).toBe(true);
  });

  it("makes a control read-only or disabled from a prop, and a disabled one leaves the form's data", async () => {
    app.mount(FILES);
    await settle();
    await type(".checked-input", "ada", 0);
    await type(".checked-input", "30", 1);
    expect(entries("#f")).toEqual(["name=ada", "age=30"]);
    await click(".freeze");
    expect([field(0).readOnly, field(1).disabled]).toEqual([true, true]);
    expect(field(0).willValidate).toBe(false);
    expect(entries("#f")).toEqual(["name=ada"]);
  });
});

describe("a fieldset the page disables around components", () => {
  it("disables every control under it, however deep, and takes them out of the form's data", async () => {
    app.mount({
      ...PARTS,
      "src/app/index.html": `<main>
        <button class="lock" onclick="setLocked(!locked)">lock</button>
        <form id="f">
          <fieldset class="outer" disabled="{locked}">
            <x-group legend="Inner"><x-text-field label="A" name="a" value="{a}" on-change="{(v) => setA(v)}"></x-text-field></x-group>
            <x-each items="{['x']}"><template let="item"><input class="extra" name="{item}" value="v"></template></x-each>
          </fieldset>
          <x-group legend="Own" locked="{!locked}"><input class="own" name="own" value="o"></x-group>
        </form>
        <script>
          const [locked, setLocked] = pp.state(false);
          const [a, setA] = pp.state("1");
        </script>
      </main>`,
    });
    await settle();
    expect(entries("#f")).toEqual(["a=1", "x=v"]);
    expect($(".own").matches(":disabled")).toBe(true);
    await click(".lock");
    expect($$(".outer :disabled").map((el) => el.className)).toEqual(["group-set", "field-input", "extra"]);
    expect(entries("#f")).toEqual(["own=o"]);
    await click(".lock");
    expect($$(".outer :disabled")).toHaveLength(0);
    expect(entries("#f")).toEqual(["a=1", "x=v"]);
  });
});

describe("ids that tie elements of different components together", () => {
  const FILES = {
    ...PARTS,
    "src/components/Caption.html": `<label class="caption" for="{pp.props.for}"><slot /></label>`,
    "src/components/Linked.html": `<span class="linked"><input class="linked-input" id="{pp.props.id}" list="{pp.props.list}" name="{pp.props.name}" value="{pp.props.value ?? ''}"></span>`,
    "src/components/Hints.html": `<datalist class="hints" id="{pp.props.id}"><template pp-for="hint in pp.props.hints"><option key="{hint}" value="{hint}"></option></template></datalist>`,
    "src/components/Pair.html": `<div class="pair"><x-caption for="{id}">{pp.props.label}</x-caption><x-box><x-linked id="{id}" name="{pp.props.name}" value="{pp.props.label}"></x-linked></x-box><script>const id = pp.id();</script></div>`,
    "src/components/Remote.html": `<div class="remote"><x-box><input class="far" name="far" form="{pp.props.form}" value="away"></x-box><button class="remote-send" form="{pp.props.form}">Send from afar</button></div>`,
    "src/app/index.html": `<main>
      <p class="sent">{sent}</p>
      <x-caption for="{emailId}">Email</x-caption>
      <form id="{formId}" class="the-form" onsubmit="send(event)">
        <x-group legend="Linked"><x-linked id="{emailId}" list="{hintsId}" name="email"></x-linked></x-group>
        <template pp-for="label in pairs"><x-pair key="{label}" label="{label}" name="{label}"></x-pair></template>
      </form>
      <x-hints id="{hintsId}" hints="{['a@b.c', 'd@e.f']}"></x-hints>
      <x-remote form="{formId}"></x-remote>
      <script>
        const formId = pp.id();
        const emailId = pp.id();
        const hintsId = pp.id();
        const [pairs] = pp.state(["one", "two"]);
        const [sent, setSent] = pp.state("");
        function send(event) {
          event.preventDefault();
          setSent([...new FormData(event.target).entries()].map(([k, v]) => k + "=" + v).join("&"));
        }
      </script>
    </main>`,
  };

  it("gives a label in one component the control of another, each instance its own pair", async () => {
    app.mount(FILES);
    await settle();
    const captions = $$<HTMLLabelElement>(".caption");
    const inputs = $$<HTMLInputElement>(".linked-input");
    expect(captions.map((caption) => caption.control)).toEqual([inputs[0], inputs[1], inputs[2]]);
    expect(new Set(inputs.slice(0, 3).map((el) => el.id)).size).toBe(3);
    expect(inputs[0].list).toBe($(".hints"));
    expect([...$<HTMLDataListElement>(".hints").options].map((o) => o.value)).toEqual(["a@b.c", "d@e.f"]);
  });

  it("makes a control and a button outside the form its own by the form attribute", async () => {
    app.mount(FILES);
    await settle();
    const form = $<HTMLFormElement>(".the-form");
    expect($<HTMLInputElement>(".far").form).toBe(form);
    expect($<HTMLButtonElement>(".remote-send").form).toBe(form);
    expect([...form.elements].map((el) => el.className)).toContain("far");
    await type(".linked-input", "a@b.c", 0);
    await click(".remote-send");
    expect(text(".sent")).toBe("email=a@b.c&one=one&two=two&far=away");
  });
});

describe("a label around a component's tag, and buttons whose type is a prop", () => {
  it("toggles the component's checkbox from a click on the label, and submits only from a submit button", async () => {
    app.mount({
      ...PARTS,
      "src/components/Toggle.html": `<span class="toggle"><input type="checkbox" class="toggle-box" checked="{pp.props.checked}" onchange="pp.props.onChange(event.target.checked)"><i class="toggle-state">{pp.props.checked ? 'on' : 'off'}</i></span>`,
      "src/components/Press.html": `<button class="press" type="{pp.props.type ?? 'button'}" name="{pp.props.name}" value="{pp.props.value}" formnovalidate="{pp.props.skip}"><slot /></button>`,
      "src/app/index.html": `<main>
        <p class="said">{String(on)}/{sent}</p>
        <button class="arm" onclick="setKind('submit')">arm</button>
        <form id="f" onsubmit="send(event)">
          <label class="wrap">Agree <x-box><x-toggle checked="{on}" on-change="{(next) => setOn(next)}"></x-toggle></x-box></label>
          <x-press type="{kind}" name="intent" value="{'save-' + sent}" skip="{true}">Go</x-press>
        </form>
        <script>
          const [on, setOn] = pp.state(false);
          const [kind, setKind] = pp.state(undefined);
          const [sent, setSent] = pp.state(0);
          function send(event) {
            event.preventDefault();
            setSent(sent + 1);
          }
        </script>
      </main>`,
    });
    await settle();
    expect($<HTMLLabelElement>(".wrap").control).toBe($(".toggle-box"));
    $(".wrap").click();
    await settle();
    expect(text(".said")).toBe("true/0");
    expect(text(".toggle-state")).toBe("on");
    expect(checks(".toggle-box")).toEqual([true]);
    const press = $<HTMLButtonElement>(".press");
    expect([press.type, press.value, press.formNoValidate]).toEqual(["button", "save-0", true]);
    await click(".press");
    expect(text(".said")).toBe("true/0");
    await click(".arm");
    expect(press.type).toBe("submit");
    await click(".press");
    expect(text(".said")).toBe("true/1");
    expect(press.value).toBe("save-1");
  });
});

describe("a wizard in a modal whose steps come and go", () => {
  const FILES = {
    ...PARTS,
    "src/components/Plan.html": `<label class="plan"><input type="radio" class="plan-input" name="plan" value="{pp.props.value}" checked="{pp.props.chosen === pp.props.value}" onchange="pp.props.onPick(pp.props.value)"> {pp.props.value}</label>`,
    "src/components/Wizard.html": `<section class="wizard">
      <x-modal title="{'Step ' + step + ' of 3'}" open="{pp.props.open}" on-close="{pp.props.onClose}">
        <form class="wizard-form" onsubmit="finish(event)">
          <template pp-for="x in step === 1 ? [1] : []">
            <x-group key="one" legend="Account">
              <x-text-field label="Name" name="name" value="{data.name}" on-change="{(v) => put('name', v)}"></x-text-field>
              <input class="scratch" name="scratch">
            </x-group>
          </template>
          <template pp-for="x in step === 2 ? [1] : []">
            <x-group key="two" legend="Plan">
              <template pp-for="p in ['free', 'pro']"><x-plan key="{p}" value="{p}" chosen="{data.plan}" on-pick="{(v) => put('plan', v)}"></x-plan></template>
              <select class="seats" name="seats" value="{data.seats}" onchange="put('seats', event.target.value)"><option value="1">1</option><option value="5">5</option></select>
              <slot />
            </x-group>
          </template>
          <template pp-for="x in step === 3 ? [1] : []">
            <div key="three" class="review">{data.name} / {data.plan} / {data.seats}
              <input type="hidden" name="name" value="{data.name}"><input type="hidden" name="plan" value="{data.plan}"><input type="hidden" name="seats" value="{data.seats}">
            </div>
          </template>
          <button type="button" class="back" disabled="{step === 1}" onclick="setStep(step - 1)">back</button>
          <button type="button" class="next" hidden="{step === 3}" onclick="setStep(step + 1)">next</button>
          <button class="finish" hidden="{step !== 3}">finish</button>
        </form>
      </x-modal>
      <script>
        const [step, setStep] = pp.state(1);
        const [data, setData] = pp.state({ name: "", plan: "free", seats: "1" });
        const put = (key, value) => setData({ ...data, [key]: value });
        function finish(event) {
          event.preventDefault();
          pp.props.onDone(Object.fromEntries(new FormData(event.target)));
        }
      </script>
    </section>`,
    "src/app/index.html": `<main>
      <button class="open" onclick="setOpen(true)">open</button>
      <p class="sent">{JSON.stringify(sent)}</p>
      <x-wizard open="{open}" on-close="{() => setOpen(false)}" on-done="{(data) => { setSent(data); setOpen(false); }}">
        <x-text-field label="Coupon" name="coupon" value="{coupon}" on-change="{(v) => setCoupon(v)}"></x-text-field>
      </x-wizard>
      <script>
        const [open, setOpen] = pp.state(false);
        const [sent, setSent] = pp.state(null);
        const [coupon, setCoupon] = pp.state("");
      </script>
    </main>`,
  };

  it("keeps what the wizard's state holds through steps forth and back, and drops what only a field held", async () => {
    app.mount(FILES);
    await settle();
    await click(".open");
    expect($<HTMLDialogElement>(".modal").open).toBe(true);
    await type(".field-input", "Ada");
    await type(".scratch", "gone");
    await click(".next");
    expect(text(".modal-title")).toBe("Step 2 of 3");
    expect($$(".scratch")).toHaveLength(0);
    expect(checks(".plan-input")).toEqual([true, false]);
    await click(".plan-input", 1);
    await choose(".seats", "5");
    await type(".field-input", "HALF");
    await click(".back");
    expect(values(".field-input")).toEqual(["Ada"]);
    expect(values(".scratch")).toEqual([""]);
    expect($<HTMLButtonElement>(".back").disabled).toBe(true);
    await click(".next");
    expect(checks(".plan-input")).toEqual([false, true]);
    expect($<HTMLSelectElement>(".seats").value).toBe("5");
    expect(values(".field-input")).toEqual(["HALF"]);
    expect($<HTMLDialogElement>(".modal").open).toBe(true);
  });

  it("submits what the last step shows, and closes", async () => {
    app.mount(FILES);
    await settle();
    await click(".open");
    await type(".field-input", "Ada");
    await click(".next");
    await click(".plan-input", 1);
    await click(".next");
    expect(text(".review")).toBe("Ada / pro / 1");
    expect($<HTMLButtonElement>(".finish").hidden).toBe(false);
    await click(".finish");
    expect(JSON.parse(text(".sent"))).toEqual({ name: "Ada", plan: "pro", seats: "1" });
    expect($<HTMLDialogElement>(".modal").open).toBe(false);
  });
});

describe("a field array of components", () => {
  const FILES = {
    ...PARTS,
    "src/components/Person.html": `<fieldset class="person">
      <input class="p-name" name="{'people[' + pp.props.index + '][name]'}" value="{pp.props.person.name}" oninput="pp.props.onChange({ ...pp.props.person, name: event.target.value })">
      <input class="p-email" type="email" required name="{'people[' + pp.props.index + '][email]'}" value="{pp.props.person.email}" oninput="pp.props.onChange({ ...pp.props.person, email: event.target.value })">
      <input class="p-memo" name="memo">
      <button type="button" class="p-up" disabled="{pp.props.index === 0}" onclick="pp.props.onMove()">up</button>
      <button type="button" class="p-drop" onclick="pp.props.onDrop()">x</button>
    </fieldset>`,
    "src/components/People.html": `<div class="people">
      <template pp-for="(person, i) in pp.props.value">
        <x-person key="{person.id}" index="{i}" person="{person}" on-change="{(next) => pp.props.onChange(pp.props.value.map((p) => (p.id === next.id ? next : p)))}" on-move="{() => move(i)}" on-drop="{() => pp.props.onChange(pp.props.value.filter((p) => p.id !== person.id))}"></x-person>
      </template>
      <button type="button" class="add" onclick="add()">add</button>
      <script>
        const next = pp.ref(100);
        function add() {
          pp.props.onChange([...pp.props.value, { id: next.current++, name: "", email: "" }]);
        }
        function move(i) {
          const list = [...pp.props.value];
          [list[i - 1], list[i]] = [list[i], list[i - 1]];
          pp.props.onChange(list);
        }
      </script>
    </div>`,
    "src/app/index.html": `<main>
      <p class="said">{people.map((p) => p.name).join(",")}</p>
      <form id="f"><x-group legend="People"><x-people value="{people}" on-change="{(next) => setPeople(next)}"></x-people></x-group></form>
      <script>const [people, setPeople] = pp.state([{ id: 1, name: "Ada", email: "a@x.io" }, { id: 2, name: "Bo", email: "b@x.io" }]);</script>
    </main>`,
  };

  it("names each row by where it stands now, and moves what was typed with the row", async () => {
    app.mount(FILES);
    await settle();
    await type(".p-memo", "first memo", 0);
    await type(".p-memo", "second memo", 1);
    const second = $$(".p-name")[1];
    second.focus();
    await click(".p-up", 1);
    expect($$(".p-name")[0]).toBe(second);
    expect(document.activeElement).toBe(second);
    expect(entries("#f")).toEqual([
      "people[0][name]=Bo", "people[0][email]=b@x.io", "memo=second memo",
      "people[1][name]=Ada", "people[1][email]=a@x.io", "memo=first memo",
    ]);
    expect($$<HTMLButtonElement>(".p-up").map((button) => button.disabled)).toEqual([true, false]);
  });

  it("adds an empty row the form finds invalid, takes what is typed in it, and drops a row from the middle", async () => {
    app.mount(FILES);
    await settle();
    await click(".add");
    expect($<HTMLFormElement>("#f").checkValidity()).toBe(false);
    await type(".p-name", "Cy", 2);
    await type(".p-email", "c@x.io", 2);
    expect(text(".said")).toBe("Ada,Bo,Cy");
    expect($<HTMLFormElement>("#f").checkValidity()).toBe(true);
    await type(".p-memo", "third memo", 2);
    await click(".p-drop", 1);
    expect(entries("#f")).toEqual([
      "people[0][name]=Ada", "people[0][email]=a@x.io", "memo=",
      "people[1][name]=Cy", "people[1][email]=c@x.io", "memo=third memo",
    ]);
    await click(".add");
    expect(values(".p-name")).toEqual(["Ada", "Cy", ""]);
    expect(values(".p-memo")).toEqual(["", "third memo", ""]);
  });
});

describe("a quantity field inside a line inside a cart", () => {
  const FILES = {
    "src/components/Quantity.html": `<span class="qty"><button type="button" class="q-dec" disabled="{pp.props.value <= 0}" onclick="pp.props.onChange(pp.props.value - 1)">-</button><input type="number" class="q-input" min="0" name="{pp.props.name}" value="{pp.props.value}" oninput="pp.props.onChange(event.target.value === '' ? 0 : Number(event.target.value))"><button type="button" class="q-inc" onclick="pp.props.onChange(pp.props.value + 1)">+</button></span>`,
    "src/components/LineItem.html": `<tr class="line"><td class="l-name">{pp.props.item.name}</td><td><x-quantity name="{'qty-' + pp.props.item.id}" value="{pp.props.item.qty}" on-change="{(qty) => pp.props.onChange({ ...pp.props.item, qty })}"></x-quantity></td><td class="l-sum">{pp.props.item.qty * pp.props.item.price}</td></tr>`,
    "src/components/Cart.html": `<table class="cart">
      <tbody><template pp-for="item in pp.props.items"><x-line-item key="{item.id}" item="{item}" on-change="{(next) => pp.props.onChange(pp.props.items.map((i) => (i.id === next.id ? next : i)).filter((i) => i.qty >= 0))}"></x-line-item></template></tbody>
      <tfoot><tr><td colspan="3" class="total">{count} items, {total}</td></tr></tfoot>
      <script>
        const total = pp.memo(() => pp.props.items.reduce((sum, i) => sum + i.qty * i.price, 0), [pp.props.items]);
        const count = pp.memo(() => pp.props.items.reduce((sum, i) => sum + i.qty, 0), [pp.props.items]);
      </script>
    </table>`,
    "src/app/index.html": `<main>
      <p class="said">{items.map((i) => i.id + "x" + i.qty).join(" ")}</p>
      <button class="sort" onclick="setItems([...items].sort((a, b) => b.qty - a.qty))">sort</button>
      <form id="f"><x-cart items="{items}" on-change="{(next) => setItems(next)}"></x-cart></form>
      <script>const [items, setItems] = pp.state([{ id: "tea", name: "Tea", qty: 1, price: 3 }, { id: "pot", name: "Pot", qty: 2, price: 20 }]);</script>
    </main>`,
  };

  it("carries a step and a typed number up three components and the totals back down", async () => {
    app.mount(FILES);
    await settle();
    expect(text(".total")).toBe("3 items, 43");
    await click(".q-inc", 0);
    await click(".q-inc", 0);
    expect(texts(".l-sum")).toEqual(["9", "40"]);
    expect(text(".total")).toBe("5 items, 49");
    await type(".q-input", "12", 1);
    expect(text(".said")).toBe("teax3 potx12");
    expect(text(".total")).toBe("15 items, 249");
    expect(entries("#f")).toEqual(["qty-tea=3", "qty-pot=12"]);
    const pot = $$(".q-input")[1];
    await click(".sort");
    expect(texts(".l-name")).toEqual(["Pot", "Tea"]);
    expect($$(".q-input")[0]).toBe(pot);
    expect(values(".q-input")).toEqual(["12", "3"]);
  });

  it("disables the step down at nothing, and drops the line that goes below it", async () => {
    app.mount(FILES);
    await settle();
    await click(".q-dec", 0);
    expect($$<HTMLButtonElement>(".q-dec").map((button) => button.disabled)).toEqual([true, false]);
    expect(text(".total")).toBe("2 items, 40");
    await type(".q-input", "-1", 0);
    expect(texts(".l-name")).toEqual(["Pot"]);
    expect(text(".total")).toBe("2 items, 40");
    expect(values(".q-input")).toEqual(["2"]);
  });
});

describe("a row that turns into a field to be edited", () => {
  it("focuses the field it shows, saves on Enter, forgets on Escape, each row for itself", async () => {
    app.mount({
      "src/components/Inline.html": `<li class="inline">
        <template pp-for="x in editing ? [] : [1]"><button key="view" type="button" class="inline-view" onclick="start()">{pp.props.value}</button></template>
        <template pp-for="x in editing ? [1] : []"><input key="edit" class="inline-edit" pp-ref="field" value="{draft}" oninput="setDraft(event.target.value)" onkeydown="key(event)" onblur="setEditing(false)"></template>
        <script>
          const field = pp.ref(null);
          const [editing, setEditing] = pp.state(false);
          const [draft, setDraft] = pp.state("");
          pp.effect(() => { if (editing) { field.current.focus(); field.current.select(); } }, [editing]);
          function start() { setDraft(pp.props.value); setEditing(true); }
          function key(event) {
            if (event.key === "Enter") { pp.props.onSave(draft); setEditing(false); }
            if (event.key === "Escape") setEditing(false);
          }
        </script>
      </li>`,
      "src/app/index.html": `<main>
        <p class="said">{names.join(",")}</p>
        <ul><template pp-for="(name, i) in names"><x-inline key="{i}" value="{name}" on-save="{(next) => setNames(names.map((n, at) => (at === i ? next : n)))}"></x-inline></template></ul>
        <script>const [names, setNames] = pp.state(["Ada", "Bo"]);</script>
      </main>`,
    });
    await settle();
    await click(".inline-view", 1);
    const field = $<HTMLInputElement>(".inline-edit");
    expect(texts(".inline-view")).toEqual(["Ada"]);
    expect(document.activeElement).toBe(field);
    expect([field.value, field.selectionStart, field.selectionEnd]).toEqual(["Bo", 0, 2]);
    await type(".inline-edit", "Bob");
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await settle();
    expect(text(".said")).toBe("Ada,Bob");
    expect(texts(".inline-view")).toEqual(["Ada", "Bob"]);
    await click(".inline-view", 0);
    await type(".inline-edit", "Zed");
    $(".inline-edit").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await settle();
    expect(text(".said")).toBe("Ada,Bob");
    expect(texts(".inline-view")).toEqual(["Ada", "Bob"]);
    expect($$(".inline-edit")).toHaveLength(0);
  });
});

describe("a field whose type the component changes", () => {
  it("keeps its value and its place when a password is shown and hidden", async () => {
    app.mount({
      ...PARTS,
      "src/components/Secret.html": `<span class="secret"><input class="secret-input" type="{shown ? 'text' : 'password'}" name="{pp.props.name}" value="{pp.props.value}" autocomplete="{pp.props.autocomplete}" oninput="pp.props.onChange(event.target.value)"><button type="button" class="eye" aria-pressed="{shown ? 'true' : 'false'}" onclick="setShown(!shown)">eye</button><script>const [shown, setShown] = pp.state(false);</script></span>`,
      "src/app/index.html": `<main>
        <form id="f"><x-group legend="Secret"><x-secret name="pw" value="{pw}" autocomplete="new-password" on-change="{(v) => setPw(v)}"></x-secret></x-group></form>
        <script>const [pw, setPw] = pp.state("");</script>
      </main>`,
    });
    await settle();
    const field = $<HTMLInputElement>(".secret-input");
    await type(".secret-input", "hunter2");
    expect([field.type, field.autocomplete]).toEqual(["password", "new-password"]);
    await click(".eye");
    expect($(".secret-input")).toBe(field);
    expect([field.type, field.value]).toEqual(["text", "hunter2"]);
    expect($(".eye").getAttribute("aria-pressed")).toBe("true");
    await click(".eye");
    expect([field.type, field.value]).toEqual(["password", "hunter2"]);
    expect(entries("#f")).toEqual(["pw=hunter2"]);
  });
});

describe("one handler on the form for every field under it", () => {
  const FILES = {
    ...PARTS,
    "src/components/Bound.html": `<label class="bound">{pp.props.name} <input class="bound-input" name="{pp.props.name}" value="{pp.props.value}"></label>`,
    "src/components/Sizes.html": `<fieldset class="sizes"><template pp-for="s in pp.props.sizes"><label key="{s}"><input type="radio" class="size" name="size" value="{s}" checked="{pp.props.value === s}"> {s}</label></template></fieldset>`,
    "src/app/index.html": `<main>
      <p class="said">{JSON.stringify(data)}</p>
      <form id="f" oninput="take(event)">
        <x-group legend="Fields">
          <x-bound name="first" value="{data.first}"></x-bound>
          <x-box><x-bound name="last" value="{data.last}"></x-bound></x-box>
          <textarea class="about" name="about" value="{data.about}"></textarea>
        </x-group>
        <x-sizes sizes="{['s', 'm']}" value="{data.size}"></x-sizes>
      </form>
      <script>
        const [data, setData] = pp.state({ first: "Ada", last: "L", about: "", size: "s" });
        function take(event) {
          setData({ ...data, [event.target.name]: event.target.value });
        }
      </script>
    </main>`,
  };

  it("hears a field typed in any component below, and writes each field from the one object", async () => {
    app.mount(FILES);
    await settle();
    await type(".bound-input", "Grace", 0);
    await type(".bound-input", "Hopper", 1);
    await type(".about", "admiral");
    await click(".size", 1);
    expect(JSON.parse(text(".said"))).toEqual({ first: "Grace", last: "Hopper", about: "admiral", size: "m" });
    expect(values(".bound-input")).toEqual(["Grace", "Hopper"]);
    expect(checks(".size")).toEqual([false, true]);
    expect(entries("#f")).toEqual(["first=Grace", "last=Hopper", "about=admiral", "size=m"]);
  });

  it("keeps the caret of the field being typed in, which another component wrote", async () => {
    app.mount(FILES);
    await settle();
    const last = $$<HTMLInputElement>(".bound-input")[1];
    await type(".bound-input", "Hopper", 1);
    await insert(last, 3, "x");
    expect(JSON.parse(text(".said")).last).toBe("Hopxper");
    expect([last.value, last.selectionStart]).toEqual(["Hopxper", 4]);
    expect(document.activeElement).toBe(last);
  });
});

describe("a list sorted by what is typed in its rows", () => {
  it("keeps the field, its focus and its caret in the row that moves under the typing", async () => {
    app.mount({
      ...PARTS,
      "src/components/NameRow.html": `<li class="name-row"><x-text-field label="{pp.props.rank}" name="{'n' + pp.props.person.id}" value="{pp.props.person.name}" on-change="{(v) => pp.props.onChange({ ...pp.props.person, name: v })}"></x-text-field><input class="memo"></li>`,
      "src/app/index.html": `<main>
        <ol class="names">
          <template pp-for="(person, i) in sorted"><x-name-row key="{person.id}" rank="{'#' + (i + 1)}" person="{person}" on-change="{(next) => setPeople(people.map((p) => (p.id === next.id ? next : p)))}"></x-name-row></template>
        </ol>
        <script>
          const [people, setPeople] = pp.state([{ id: 1, name: "bo" }, { id: 2, name: "cy" }, { id: 3, name: "di" }]);
          const sorted = pp.memo(() => [...people].sort((a, b) => a.name.localeCompare(b.name)), [people]);
        </script>
      </main>`,
    });
    await settle();
    const field = $$<HTMLInputElement>(".field-input")[2];
    await type(".memo", "memo of di", 2);
    await insert(field, 0, "a");
    expect(values(".field-input")).toEqual(["adi", "bo", "cy"]);
    expect($$(".field-input")[0]).toBe(field);
    expect(document.activeElement).toBe(field);
    expect(field.selectionStart).toBe(1);
    expect(texts(".field")).toEqual(["#1", "#2", "#3"]);
    expect(values(".memo")).toEqual(["memo of di", "", ""]);
    await insert(field, 0, "z");
    expect(values(".field-input")).toEqual(["bo", "cy", "zadi"]);
    expect(document.activeElement).toBe(field);
    expect(field.selectionStart).toBe(1);
    expect(values(".memo")).toEqual(["", "", "memo of di"]);
  });
});

describe("a value the page takes later", () => {
  it("shows what the handler sets after an await, and what a mirror of the same state shows", async () => {
    app.mount({
      ...PARTS,
      "src/app/index.html": `<main>
        <p class="said">{name}</p>
        <x-group legend="Late"><x-text-field label="Slow" name="slow" value="{name}" on-change="{(v) => later(v)}"></x-text-field></x-group>
        <x-box><x-text-field label="Mirror" name="mirror" value="{name}" on-change="{(v) => setName(v)}"></x-text-field></x-box>
        <script>
          const [name, setName] = pp.state("Ada");
          async function later(v) {
            await new Promise((resolve) => setTimeout(resolve, 0));
            setName(v.trim());
          }
        </script>
      </main>`,
    });
    await settle();
    await type(".field-input", " Grace ", 0);
    await settle();
    expect(text(".said")).toBe("Grace");
    expect(values(".field-input")).toEqual(["Grace", "Grace"]);
    await type(".field-input", "Bo", 1);
    expect(values(".field-input")).toEqual(["Bo", "Bo"]);
  });
});

describe("a required select with a placeholder, its options from a prop", () => {
  it("is invalid on the placeholder, valid once chosen, and back on the placeholder when the page clears it", async () => {
    app.mount({
      ...PARTS,
      "src/components/Chooser.html": `<label class="chooser">{pp.props.label}
        <select class="chooser-select" name="{pp.props.name}" required="{pp.props.required}" value="{pp.props.value}" onchange="pp.props.onChange(event.target.value)">
          <option value="" disabled>{pp.props.placeholder}</option>
          <template pp-for="o in pp.props.options"><option key="{o.id}" value="{o.id}" disabled="{o.off}">{o.name}</option></template>
        </select>
      </label>`,
      "src/app/index.html": `<main>
        <p class="said">{String(team)}</p>
        <button class="clear" onclick="setTeam('')">clear</button>
        <form id="f"><x-group legend="Team"><x-chooser label="Team" name="team" required placeholder="Choose a team" options="{teams}" value="{team}" on-change="{(id) => setTeam(Number(id))}"></x-chooser></x-group></form>
        <script>
          const [teams] = pp.state([{ id: 1, name: "Red" }, { id: 2, name: "Blue", off: true }, { id: 3, name: "Green" }]);
          const [team, setTeam] = pp.state("");
        </script>
      </main>`,
    });
    await settle();
    const select = $<HTMLSelectElement>(".chooser-select");
    expect([select.value, select.selectedIndex, select.validity.valueMissing]).toEqual(["", 0, true]);
    expect([...select.options].map((o) => o.disabled)).toEqual([true, false, true, false]);
    expect($<HTMLFormElement>("#f").checkValidity()).toBe(false);
    await choose(".chooser-select", "3");
    expect(text(".said")).toBe("3");
    expect([select.value, select.validity.valid]).toEqual(["3", true]);
    expect(entries("#f")).toEqual(["team=3"]);
    await click(".clear");
    expect([select.value, select.selectedIndex, select.validity.valueMissing]).toEqual(["", 0, true]);
  });
});

describe("a form in each row of a list", () => {
  it("adds to its own row from fields the form resets, a draft in another row kept through a reorder", async () => {
    app.mount({
      ...PARTS,
      "src/components/Reply.html": `<form class="reply" pp-ref="form" onsubmit="send(event)">
        <input class="reply-text" name="text" pp-ref="field" required>
        <select class="reply-tone" name="tone"><option value="plain">plain</option><option value="loud" selected>loud</option></select>
        <button class="reply-send" disabled="{busy}">reply</button>
        <script>
          const form = pp.ref(null);
          const field = pp.ref(null);
          const [busy, setBusy] = pp.state(false);
          async function send(event) {
            event.preventDefault();
            const data = Object.fromEntries(new FormData(event.target));
            setBusy(true);
            await Promise.resolve();
            pp.props.onReply(data.tone === "loud" ? data.text.toUpperCase() : data.text);
            form.current.reset();
            field.current.focus();
            setBusy(false);
          }
        </script>
      </form>`,
      "src/components/Post.html": `<article class="post"><h4 class="post-title">{pp.props.post.title}</h4>
        <ul><template pp-for="(reply, i) in pp.props.post.replies"><li key="{i}" class="said-reply">{reply}</li></template></ul>
        <x-box><x-reply on-reply="{(text) => pp.props.onReply(pp.props.post.id, text)}"></x-reply></x-box>
      </article>`,
      "src/app/index.html": `<main>
        <button class="flip" onclick="setPosts([...posts].reverse())">flip</button>
        <template pp-for="post in posts"><x-post key="{post.id}" post="{post}" on-reply="{(id, text) => setPosts(posts.map((p) => (p.id === id ? { ...p, replies: [...p.replies, text] } : p)))}"></x-post></template>
        <script>const [posts, setPosts] = pp.state([{ id: 1, title: "One", replies: [] }, { id: 2, title: "Two", replies: ["first"] }]);</script>
      </main>`,
    });
    await settle();
    await type(".reply-text", "a draft", 0);
    await click(".flip");
    expect(texts(".post-title")).toEqual(["Two", "One"]);
    expect(values(".reply-text")).toEqual(["", "a draft"]);
    await click(".reply-send", 0);
    expect(texts(".said-reply")).toEqual(["first"]);
    await type(".reply-text", "second", 0);
    await choose(".reply-tone", "plain", 0);
    await click(".reply-send", 0);
    await settle();
    expect(texts(".said-reply")).toEqual(["first", "second"]);
    expect(values(".reply-text")).toEqual(["", "a draft"]);
    expect(values(".reply-tone")).toEqual(["loud", "loud"]);
    expect(document.activeElement).toBe($$(".reply-text")[0]);
    expect($$<HTMLButtonElement>(".reply-send").map((button) => button.disabled)).toEqual([false, false]);
    await click(".reply-send", 1);
    await settle();
    expect(texts(".said-reply")).toEqual(["first", "second", "A DRAFT"]);
  });
});

describe("a radio group in every row, named by the row's own id", () => {
  it("keeps each row's choice its own, through a reorder", async () => {
    app.mount({
      "src/components/Rating.html": `<fieldset class="rating"><legend class="rating-of">{pp.props.label}: {pp.props.value}</legend>
        <template pp-for="n in [1, 2, 3]"><label key="{n}"><input type="radio" class="star" name="{name}" value="{n}" checked="{pp.props.value === n}" onchange="pp.props.onChange(n)"> {n}</label></template>
        <script>const name = pp.id();</script>
      </fieldset>`,
      "src/app/index.html": `<main>
        <button class="flip" onclick="setRows([...rows].reverse())">flip</button>
        <form id="f"><template pp-for="row in rows"><x-rating key="{row.id}" label="{row.id}" value="{row.stars}" on-change="{(n) => setRows(rows.map((r) => (r.id === row.id ? { ...r, stars: n } : r)))}"></x-rating></template></form>
        <script>const [rows, setRows] = pp.state([{ id: "a", stars: 1 }, { id: "b", stars: 3 }]);</script>
      </main>`,
    });
    await settle();
    const names = $$<HTMLInputElement>(".star").map((el) => el.name);
    expect(new Set(names).size).toBe(2);
    expect(checks(".star")).toEqual([true, false, false, false, false, true]);
    await click(".star", 1);
    expect(texts(".rating-of")).toEqual(["a: 2", "b: 3"]);
    expect(checks(".star")).toEqual([false, true, false, false, false, true]);
    await click(".flip");
    expect(texts(".rating-of")).toEqual(["b: 3", "a: 2"]);
    expect(checks(".star")).toEqual([false, false, true, false, true, false]);
    expect($$<HTMLInputElement>(".star").map((el) => el.name)).toEqual([...names.slice(3), ...names.slice(0, 3)]);
    expect([...new FormData($<HTMLFormElement>("#f")).values()]).toEqual(["3", "2"]);
  });
});

describe("text a user types that looks like markup or a binding", () => {
  it("is shown as typed wherever it goes: a prop, a child, an attribute, an option, a field", async () => {
    app.mount({
      ...PARTS,
      "src/components/Echo.html": `<div class="echo" title="{pp.props.text}"><span class="echo-text">{pp.props.text}</span><span class="echo-kids"><slot /></span>
        <select class="echo-select" value="{pp.props.text}"><option value="{pp.props.text}">{pp.props.text}</option></select>
        <input class="echo-input" value="{pp.props.text}" placeholder="say {pp.props.text}">
        <textarea class="echo-area" value="{pp.props.text}"></textarea>
      </div>`,
      "src/app/index.html": `<main>
        <x-text-field label="Say" name="say" value="{said}" on-change="{(v) => setSaid(v)}"></x-text-field>
        <x-box><x-echo text="{said}"><b class="kid">{said}</b></x-echo></x-box>
        <script>const [said, setSaid] = pp.state("plain");</script>
      </main>`,
    });
    await settle();
    for (const typed of ["{1 + 1}", "{pp.props.text}{said}", "<b>bold</b> &amp; &#123;x&#125;", "</textarea><script>edgeLog</script>", "${said} {{said}} \\{"]) {
      await type(".field-input", typed);
      expect(text(".echo-text")).toBe(typed);
      expect(text(".kid")).toBe(typed);
      expect($(".echo").title).toBe(typed);
      expect($<HTMLSelectElement>(".echo-select").value).toBe(typed);
      expect($<HTMLSelectElement>(".echo-select").options[0].text).toBe(typed.replace(/\s+/g, " "));
      expect($<HTMLInputElement>(".echo-input").value).toBe(typed);
      expect($<HTMLInputElement>(".echo-input").placeholder).toBe("say " + typed);
      expect($<HTMLTextAreaElement>(".echo-area").value).toBe(typed);
      expect($<HTMLInputElement>(".field-input").value).toBe(typed);
      expect($$(".echo b")).toHaveLength(1);
    }
  });
});

describe("rows of a render prop that hold fields", () => {
  it("edits the page's list from a field in each row, the field kept and focused", async () => {
    app.mount({
      ...PARTS,
      "src/components/Rows.html": `<x-box><ol class="rows"><template pp-for="(item, i) in pp.props.items"><li key="{item.id}" class="rows-row"><slot item="{item}" index="{i}" /></li></template></ol></x-box>`,
      "src/app/index.html": `<main>
        <p class="said">{items.map((i) => i.text).join(",")}</p>
        <button class="flip" onclick="setItems([...items].reverse())">flip</button>
        <form id="f">
          <x-modal title="Items" open="{true}" on-close="{() => null}">
            <x-rows items="{items}">
              <template let="item, index">
                <x-text-field label="{index + 1}" name="{'item-' + item.id}" value="{item.text}" on-change="{(v) => setItems(items.map((it) => (it.id === item.id ? { ...it, text: v } : it)))}"></x-text-field>
                <input type="checkbox" class="done" name="done" value="{item.id}" checked="{item.done}" onchange="setItems(items.map((it) => (it.id === item.id ? { ...it, done: event.target.checked } : it)))">
              </template>
            </x-rows>
          </x-modal>
        </form>
        <script>const [items, setItems] = pp.state([{ id: 1, text: "a", done: false }, { id: 2, text: "b", done: true }]);</script>
      </main>`,
    });
    await settle();
    const field = $$<HTMLInputElement>(".field-input")[1];
    await insert(field, 0, "x");
    expect(text(".said")).toBe("a,xb");
    expect([field.value, field.selectionStart]).toEqual(["xb", 1]);
    expect(document.activeElement).toBe(field);
    await click(".done", 0);
    await click(".flip");
    expect($$(".field-input")[0]).toBe(field);
    expect(texts(".field")).toEqual(["1", "2"]);
    expect(values(".field-input")).toEqual(["xb", "a"]);
    expect(checks(".done")).toEqual([true, true]);
    expect(entries("#f")).toEqual(["item-2=xb", "done=2", "item-1=a", "done=1"]);
    await click(".done", 1);
    expect(entries("#f")).toEqual(["item-2=xb", "done=2", "item-1=a"]);
  });
});

describe("a component that is only a field", () => {
  const FILES = {
    ...PARTS,
    "src/components/Bare.html": `<input class="bare {pp.props.class ?? ''}" name="{pp.props.name}" value="{pp.props.value}" oninput="pp.props.onChange(event.target.value)">`,
    "src/components/BareArea.html": `<textarea class="bare-area" name="{pp.props.name}" value="{pp.props.value}" oninput="pp.props.onChange(event.target.value)"></textarea>`,
    "src/app/index.html": `<main>
      <p class="said">{a}/{b}</p>
      <button class="focus" onclick="field.current.focus(); field.current.select()">focus</button>
      <button class="check" onclick="setValid(String(area.current.form === form.current) + ':' + area.current.value.length)">check</button>
      <p class="valid">{valid}</p>
      <form id="f" pp-ref="form">
        <label class="wrap">A <x-bare pp-ref="field" class="first" name="a" value="{a}" on-change="{(v) => setA(v)}"></x-bare></label>
        <x-group legend="B"><x-bare-area pp-ref="area" name="b" value="{b}" on-change="{(v) => setB(v)}"></x-bare-area></x-group>
      </form>
      <script>
        const form = pp.ref(null);
        const field = pp.ref(null);
        const area = pp.ref(null);
        const [a, setA] = pp.state("one");
        const [b, setB] = pp.state("two");
        const [valid, setValid] = pp.state("");
      </script>
    </main>`,
  };

  it("is its form's control and its label's, and takes what is typed", async () => {
    app.mount(FILES);
    await settle();
    expect($<HTMLLabelElement>(".wrap").control).toBe($(".bare"));
    expect($(".bare").className.trim()).toBe("bare first");
    await type(".bare", "uno");
    await type(".bare-area", "dos");
    expect(text(".said")).toBe("uno/dos");
    expect(entries("#f")).toEqual(["a=uno", "b=dos"]);
  });

  it("is what a ref on its tag reaches, to focus, select and read", async () => {
    app.mount(FILES);
    await settle();
    await click(".focus");
    const field = $<HTMLInputElement>(".bare");
    expect(document.activeElement).toBe(field);
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, 3]);
    await click(".check");
    expect(text(".valid")).toBe("true:3");
  });
});

describe("two submit buttons in two components", () => {
  it("tells the form's handler which one submitted, and with what", async () => {
    app.mount({
      ...PARTS,
      "src/components/Intent.html": `<button class="intent" name="intent" value="{pp.props.value}" disabled="{pp.props.disabled}"><slot /></button>`,
      "src/app/index.html": `<main>
        <p class="said">{log.join(" ")}</p>
        <form id="f" onsubmit="send(event)">
          <input class="title" name="title" value="{title}" oninput="setTitle(event.target.value)">
          <x-box><x-intent value="save" disabled="{title === ''}">Save</x-intent></x-box>
          <x-group legend="Danger"><x-intent value="{'delete:' + title}">Delete</x-intent></x-group>
        </form>
        <script>
          const [title, setTitle] = pp.state("");
          const [log, setLog] = pp.state([]);
          function send(event) {
            event.preventDefault();
            setLog([...log, event.submitter.value]);
          }
        </script>
      </main>`,
    });
    await settle();
    await click(".intent", 0);
    expect(text(".said")).toBe("");
    await type(".title", "draft");
    await click(".intent", 0);
    await click(".intent", 1);
    expect(text(".said")).toBe("save delete:draft");
  });
});

describe("a field that reports its own validity", () => {
  const FILES = {
    ...PARTS,
    "src/components/Checked.html": `<div class="checked {touched && error ? 'bad' : ''}">
      <label class="checked-label">{pp.props.label} <input class="checked-input" name="{pp.props.name}" type="{pp.props.type ?? 'text'}" required="{pp.props.required}" value="{pp.props.value}" aria-invalid="{touched && error ? 'true' : 'false'}" aria-describedby="{id}" oninput="pp.props.onChange(event.target.value)" onblur="setTouched(true)" oninvalid="invalid(event)"></label>
      <template pp-for="x in touched && error ? [1] : []"><p key="error" class="checked-error" id="{id}">{error}</p></template>
      <script>
        const id = pp.id();
        const [touched, setTouched] = pp.state(false);
        const error = pp.props.required && !pp.props.value ? pp.props.label + " is required" : pp.props.error;
        function invalid(event) {
          event.preventDefault();
          setTouched(true);
        }
      </script>
    </div>`,
    "src/app/index.html": `<main>
      <p class="sent">{sent}</p>
      <form id="f" onsubmit="send(event)">
        <x-group legend="Sign up">
          <x-checked label="Name" name="name" required value="{name}" on-change="{(v) => setName(v)}"></x-checked>
          <x-checked label="Email" name="email" required value="{email}" error="{email.endsWith('.test') ? 'No test addresses' : null}" on-change="{(v) => setEmail(v)}"></x-checked>
        </x-group>
        <x-actions></x-actions>
      </form>
      <script>
        const [name, setName] = pp.state("");
        const [email, setEmail] = pp.state("");
        const [sent, setSent] = pp.state(0);
        function send(event) {
          event.preventDefault();
          setSent(sent + 1);
        }
      </script>
    </main>`,
  };

  it("shows its error once it was left, and keeps the focus and caret while the error comes and goes", async () => {
    app.mount(FILES);
    await settle();
    const field = $$<HTMLInputElement>(".checked-input")[1];
    expect($$(".checked-error")).toHaveLength(0);
    field.focus();
    field.blur();
    await settle();
    expect(texts(".checked-error")).toEqual(["Email is required"]);
    expect(field.getAttribute("aria-describedby")).toBe($(".checked-error").id);
    field.focus();
    await insert(field, 0, "a@b.test");
    expect(texts(".checked-error")).toEqual(["No test addresses"]);
    expect(document.activeElement).toBe(field);
    field.setSelectionRange(3, 8);
    field.value = "a@b";
    field.setSelectionRange(3, 3);
    field.dispatchEvent(new InputEvent("input", { bubbles: true }));
    await settle();
    await insert(field, 3, ".io");
    expect($$(".checked-error")).toHaveLength(0);
    expect([field.value, field.selectionStart]).toEqual(["a@b.io", 6]);
    expect(document.activeElement).toBe(field);
    expect(field.getAttribute("aria-invalid")).toBe("false");
    expect($$(".checked")[1].className.trim()).toBe("checked");
  });

  it("shows every error when a submit is tried, from each control's own invalid event, and submits once they are gone", async () => {
    app.mount(FILES);
    await settle();
    await click(".send");
    expect(text(".sent")).toBe("0");
    expect(texts(".checked-error")).toEqual(["Name is required", "Email is required"]);
    await type(".checked-input", "Ada", 0);
    await type(".checked-input", "a@b.io", 1);
    expect($$(".checked-error")).toHaveLength(0);
    await click(".send");
    expect(text(".sent")).toBe("1");
  });
});

describe("a form written from a schema, each field a component chosen by a value", () => {
  const FILES = {
    ...PARTS,
    "src/components/TextInput.html": `<label class="f f-text">{pp.props.label} <input class="f-control" name="{pp.props.name}" value="{pp.props.value ?? ''}" oninput="pp.props.onChange(event.target.value)"></label>`,
    "src/components/Choice.html": `<label class="f f-choice">{pp.props.label} <select class="f-control" name="{pp.props.name}" value="{pp.props.value ?? ''}" onchange="pp.props.onChange(event.target.value)"><option value="">-</option><template pp-for="o in pp.props.options"><option key="{o}" value="{o}">{o}</option></template></select></label>`,
    "src/components/Flag.html": `<label class="f f-flag"><input type="checkbox" class="f-control" name="{pp.props.name}" checked="{pp.props.value === true}" onchange="pp.props.onChange(event.target.checked)"> {pp.props.label}</label>`,
    "src/components/SchemaForm.html": `<!-- import { TextInput, Choice, Flag } from "@/components" -->
    <form class="schema" onsubmit="send(event)">
      <template pp-for="field in pp.props.schema">
        <div key="{field.name}" class="schema-row"><x-dynamic is="{field.kind}" name="{field.name}" label="{field.label ?? field.name}" options="{field.options}" value="{pp.props.value[field.name]}" on-change="{(v) => pp.props.onChange({ ...pp.props.value, [field.name]: v })}"></x-dynamic></div>
      </template>
      <slot />
      <script>
        function send(event) {
          event.preventDefault();
          pp.props.onSubmit([...new FormData(event.target).entries()].map(([k, v]) => k + "=" + v).join("&"));
        }
      </script>
    </form>`,
    "src/app/index.html": `<main>
      <p class="said">{JSON.stringify(value)}</p>
      <p class="sent">{sent}</p>
      <button class="flip" onclick="setSchema([...schema].reverse())">flip</button>
      <button class="grow" onclick="setSchema([...schema, { name: 'note', kind: 'TextInput' }])">grow</button>
      <button class="turn" onclick="setSchema(schema.map((f) => (f.name === 'color' ? { ...f, kind: f.kind === 'Choice' ? 'TextInput' : 'Choice' } : f)))">turn</button>
      <x-schema-form schema="{schema}" value="{value}" on-change="{(next) => setValue(next)}" on-submit="{(data) => setSent(data)}"><x-actions></x-actions></x-schema-form>
      <script>
        const [schema, setSchema] = pp.state([
          { name: "name", kind: "TextInput", label: "Name" },
          { name: "color", kind: "Choice", options: ["red", "blue"] },
          { name: "news", kind: "Flag" },
        ]);
        const [value, setValue] = pp.state({ name: "Ada", color: "blue", news: true });
        const [sent, setSent] = pp.state("");
      </script>
    </main>`,
  };
  const controls = () => $$<HTMLInputElement>(".f-control").map((el) => (el.type === "checkbox" ? String(el.checked) : el.value));

  it("shows each field's value from one object and takes each field's change into it", async () => {
    app.mount(FILES);
    await settle();
    expect(texts(".f")).toEqual(["Name", "color -redblue", "news"]);
    expect(controls()).toEqual(["Ada", "blue", "true"]);
    await type(".f-text .f-control", "Grace");
    await choose(".f-choice .f-control", "red");
    await click(".f-flag .f-control");
    expect(JSON.parse(text(".said"))).toEqual({ name: "Grace", color: "red", news: false });
    expect(controls()).toEqual(["Grace", "red", "false"]);
    await click(".send");
    expect(text(".sent")).toBe("name=Grace&color=red");
  });

  it("keeps each field and its value as the schema is reordered, grows, and a field changes kind", async () => {
    app.mount(FILES);
    await settle();
    const name = $(".f-text .f-control");
    await click(".flip");
    expect(controls()).toEqual(["true", "blue", "Ada"]);
    expect($(".f-text .f-control")).toBe(name);
    await click(".grow");
    await type(".f-text .f-control", "a note", 1);
    expect(JSON.parse(text(".said"))).toEqual({ name: "Ada", color: "blue", news: true, note: "a note" });
    await click(".turn");
    expect(texts(".f")).toEqual(["news", "color", "Name", "note"]);
    expect(controls()).toEqual(["true", "blue", "Ada", "a note"]);
    await type(".f-text .f-control", "teal", 0);
    await click(".turn");
    expect(controls()).toEqual(["true", "", "Ada", "a note"]);
    expect(JSON.parse(text(".said")).color).toBe("teal");
    await click(".send");
    // No option is "teal", so none is chosen, as a select set to a value it lacks.
    expect($<HTMLSelectElement>(".f-choice .f-control").selectedIndex).toBe(-1);
    expect(text(".sent")).toBe("news=on&name=Ada&note=a note");
  });
});

describe("fields that read their form from a provider", () => {
  it("writes every field from the provider's values, the typing field's caret kept, inside a dialog", async () => {
    app.mount({
      ...PARTS,
      "src/components/FormState.html": `<form class="form-state" onsubmit="send(event)">
        <globalThis.Choice.Provider value="{api}"><slot /></globalThis.Choice.Provider>
        <p class="form-count">{Object.keys(errors).length} errors</p>
        <script>
          globalThis.Choice ??= pp.createContext(null);
          const [values, setValues] = pp.state(pp.props.initial);
          const errors = pp.memo(() => pp.props.validate(values), [values]);
          const api = pp.memo(() => ({ values, errors, set: (name, value) => setValues((old) => ({ ...old, [name]: value })) }), [values, errors]);
          function send(event) {
            event.preventDefault();
            if (Object.keys(errors).length === 0) pp.props.onSubmit(values);
          }
        </script>
      </form>`,
      "src/components/FormField.html": `<label class="form-field">{pp.props.name} <input class="form-input" name="{pp.props.name}" value="{form.values[pp.props.name]}" oninput="form.set(pp.props.name, event.target.value)"><em class="form-error">{form.errors[pp.props.name] ?? ''}</em>
        <script>
          globalThis.Choice ??= pp.createContext(null);
          const form = pp.context(globalThis.Choice);
        </script>
      </label>`,
      "src/app/index.html": `<main>
        <p class="sent">{JSON.stringify(sent)}</p>
        <x-modal title="Sign in" open="{true}" on-close="{() => null}">
          <x-form-state initial="{start}" validate="{check}" on-submit="{(values) => setSent(values)}">
            <x-group legend="You"><x-form-field name="user"></x-form-field><x-box><x-form-field name="pass"></x-form-field></x-box></x-group>
            <x-actions></x-actions>
          </x-form-state>
        </x-modal>
        <script>
          globalThis.Choice ??= pp.createContext(null);
          const start = { user: "ada", pass: "" };
          const check = (values) => (values.pass.length < 4 ? { pass: "too short" } : {});
          const [sent, setSent] = pp.state(null);
        </script>
      </main>`,
    });
    await settle();
    expect(values(".form-input")).toEqual(["ada", ""]);
    expect(texts(".form-error")).toEqual(["", "too short"]);
    await click(".send");
    expect(text(".sent")).toBe("null");
    const pass = $$<HTMLInputElement>(".form-input")[1];
    for (const char of "1234") await insert(pass, pass.value.length, char);
    await insert(pass, 2, "x");
    expect([pass.value, pass.selectionStart]).toEqual(["12x34", 3]);
    expect(document.activeElement).toBe(pass);
    expect(text(".form-count")).toBe("0 errors");
    expect(texts(".form-error")).toEqual(["", ""]);
    await click(".send");
    expect(JSON.parse(text(".sent"))).toEqual({ user: "ada", pass: "12x34" });
    expect($<HTMLDialogElement>(".modal").open).toBe(true);
  });
});

describe("a select that turns from one choice to several", () => {
  it("takes a string, then an array in the render that makes it multiple, then a string again", async () => {
    app.mount({
      ...PARTS,
      "src/components/Flexible.html": `<select class="flexible" name="{pp.props.name}" multiple="{pp.props.many}" value="{pp.props.value}" onchange="pp.props.onChange(pp.props.many ? [...event.target.selectedOptions].map((o) => o.value) : event.target.value)">
        <template pp-for="o in pp.props.options"><option key="{o}" value="{o}">{o}</option></template>
      </select>`,
      "src/app/index.html": `<main>
        <p class="said">{JSON.stringify(value)}</p>
        <button class="many" onclick="setMany(true); setValue(['b', 'c'])">many</button>
        <button class="one" onclick="setMany(false); setValue('c')">one</button>
        <form id="f"><x-group legend="Pick"><x-flexible name="pick" many="{many}" options="{['a', 'b', 'c']}" value="{value}" on-change="{(next) => setValue(next)}"></x-flexible></x-group></form>
        <script>
          const [many, setMany] = pp.state(false);
          const [value, setValue] = pp.state("b");
        </script>
      </main>`,
    });
    await settle();
    const select = $<HTMLSelectElement>(".flexible");
    const selected = () => [...select.selectedOptions].map((o) => o.value);
    expect([select.multiple, selected()]).toEqual([false, ["b"]]);
    await click(".many");
    expect([select.multiple, selected()]).toEqual([true, ["b", "c"]]);
    select.options[0].selected = true;
    select.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    expect(text(".said")).toBe(`["a","b","c"]`);
    expect(new FormData($<HTMLFormElement>("#f")).getAll("pick")).toEqual(["a", "b", "c"]);
    await click(".one");
    expect([select.multiple, selected()]).toEqual([false, ["c"]]);
    expect(entries("#f")).toEqual(["pick=c"]);
  });
});

describe("a field whose file's root is another component's tag", () => {
  it("runs its script, keeps its state and its field, in rows that move inside a form", async () => {
    app.mount({
      ...PARTS,
      "src/components/Labeled.html": `<label class="labeled"><span class="labeled-text">{pp.props.label}</span> <slot /></label>`,
      "src/components/Counted.html": `<x-labeled label="{pp.props.label + ' ' + count + '/' + pp.props.max}">
        <input class="counted" name="{pp.props.name}" maxlength="{pp.props.max}" oninput="setCount(event.target.value.length)">
        <script>const [count, setCount] = pp.state(0);</script>
      </x-labeled>`,
      "src/app/index.html": `<main>
        <button class="flip" onclick="setRows([...rows].reverse())">flip</button>
        <form id="f"><template pp-for="row in rows"><x-counted key="{row}" name="{row}" label="{row.toUpperCase()}" max="{8}"></x-counted></template></form>
        <script>const [rows, setRows] = pp.state(["bio", "motto"]);</script>
      </main>`,
    });
    await settle();
    expect(texts(".labeled-text")).toEqual(["BIO 0/8", "MOTTO 0/8"]);
    expect($$<HTMLLabelElement>(".labeled").map((label) => label.control)).toEqual($$(".counted"));
    await type(".counted", "hello", 0);
    expect(texts(".labeled-text")).toEqual(["BIO 5/8", "MOTTO 0/8"]);
    await click(".flip");
    expect(texts(".labeled-text")).toEqual(["MOTTO 0/8", "BIO 5/8"]);
    expect(entries("#f")).toEqual(["motto=", "bio=hello"]);
  });
});

describe("a form that starts over when its key changes", () => {
  it("mounts afresh for another record: its state from the new props, its untouched fields empty", async () => {
    app.mount({
      ...PARTS,
      "src/components/Profile.html": `<form class="profile">
        <x-group legend="{'Editing ' + pp.props.user.name}">
          <x-text-field label="Name" name="name" value="{draft}" on-change="{(v) => setDraft(v)}"></x-text-field>
          <input class="scratch" name="scratch">
          <input type="checkbox" class="keep" name="keep">
        </x-group>
        <button type="button" class="save" disabled="{draft === pp.props.user.name}" onclick="pp.props.onSave({ ...pp.props.user, name: draft })">save</button>
        <script>const [draft, setDraft] = pp.state(pp.props.user.name);</script>
      </form>`,
      "src/app/index.html": `<main>
        <p class="said">{users.map((u) => u.name).join(",")}</p>
        <template pp-for="u in users"><button key="{u.id}" class="pick" onclick="setCurrent(u.id)">{u.name}</button></template>
        <template pp-for="u in users.filter((u) => u.id === current)"><x-profile key="{u.id}" user="{u}" on-save="{(next) => setUsers(users.map((u) => (u.id === next.id ? next : u)))}"></x-profile></template>
        <script>
          const [users, setUsers] = pp.state([{ id: 1, name: "Ada" }, { id: 2, name: "Bo" }]);
          const [current, setCurrent] = pp.state(1);
        </script>
      </main>`,
    });
    await settle();
    const form = $(".profile");
    await type(".field-input", "Adele");
    await type(".scratch", "note to self");
    await click(".keep");
    await click(".save");
    expect(text(".said")).toBe("Adele,Bo");
    expect($(".profile")).toBe(form);
    expect([values(".field-input"), values(".scratch"), checks(".keep")]).toEqual([["Adele"], ["note to self"], [true]]);
    expect($<HTMLButtonElement>(".save").disabled).toBe(true);
    await click(".pick", 1);
    expect($(".profile")).not.toBe(form);
    expect(text(".group-legend")).toBe("Editing Bo");
    expect([values(".field-input"), values(".scratch"), checks(".keep")]).toEqual([["Bo"], [""], [false]]);
    await type(".field-input", "Bob");
    await click(".pick", 0);
    expect([values(".field-input"), values(".scratch")]).toEqual([["Adele"], [""]]);
    expect(text(".said")).toBe("Adele,Bo");
  });
});

describe("a field component that spreads the rest of its props on its control", () => {
  const FILES = {
    ...PARTS,
    "src/components/Input.html": `<span class="ui"><input class="ui-input {pp.props.class ?? ''}" {...rest} value="{value}" oninput="onChange?.(event.target.value)">
      <script>const { class: ignored, value, onChange, ...rest } = pp.props;</script>
    </span>`,
    "src/components/Check.html": `<label class="ui-check"><input type="checkbox" class="ui-box" {...rest} checked="{checked}" onchange="onChange?.(event.target.checked)"> <slot />
      <script>const { checked, onChange, ...rest } = pp.props;</script>
    </label>`,
    "src/app/index.html": `<main>
      <p class="said">{age}/{String(ok)}</p>
      <button class="strict" onclick="setStrict(!strict)">strict</button>
      <form id="f">
        <x-group legend="Spread">
          <x-input class="wide" name="age" type="number" min="{strict ? 18 : null}" max="{120}" required="{strict}" placeholder="Age" title="Your age" inputmode="numeric" value="{age}" on-change="{(v) => setAge(v)}"></x-input>
          <x-check name="ok" value="yes" disabled="{strict && age === ''}" checked="{ok}" on-change="{(next) => setOk(next)}">Fine</x-check>
        </x-group>
      </form>
      <script>
        const [age, setAge] = pp.state("7");
        const [ok, setOk] = pp.state(true);
        const [strict, setStrict] = pp.state(false);
      </script>
    </main>`,
  };

  it("writes the attributes it was not told about, and controls the value it wrote by name", async () => {
    app.mount(FILES);
    await settle();
    const field = $<HTMLInputElement>(".ui-input");
    expect(Object.fromEntries(field.getAttributeNames().sort().map((name) => [name, field.getAttribute(name)]))).toEqual({
      class: "ui-input wide", inputmode: "numeric", max: "120", name: "age", placeholder: "Age", title: "Your age", type: "number",
    });
    expect(field.value).toBe("7");
    expect(entries("#f")).toEqual(["age=7", "ok=yes"]);
    await type(".ui-input", "30");
    await click(".ui-box");
    expect(text(".said")).toBe("30/false");
    expect(entries("#f")).toEqual(["age=30"]);
  });

  it("follows rules and a disabling that come and go in the spread", async () => {
    app.mount(FILES);
    await settle();
    const field = $<HTMLInputElement>(".ui-input");
    expect([field.required, field.min, field.validity.valid]).toEqual([false, "", true]);
    await click(".strict");
    expect([field.required, field.min, field.validity.rangeUnderflow]).toEqual([true, "18", true]);
    await type(".ui-input", "");
    expect(field.validity.valueMissing).toBe(true);
    expect($<HTMLInputElement>(".ui-box").disabled).toBe(true);
    expect(entries("#f")).toEqual(["age="]);
    await click(".strict");
    expect([field.required, field.hasAttribute("min"), field.validity.valid]).toEqual([false, false, true]);
    expect($<HTMLInputElement>(".ui-box").disabled).toBe(false);
    expect(entries("#f")).toEqual(["age=", "ok=yes"]);
  });
});

describe("fields a page places in a form component's named slots", () => {
  it("submits them where the slots stand, not where they are written, and keeps them through the component's renders", async () => {
    app.mount({
      ...PARTS,
      "src/components/Panel.html": `<form class="panel" onsubmit="send(event)">
        <header class="panel-head"><slot name="head" /></header>
        <x-group legend="{'Body ' + n}"><slot /></x-group>
        <footer class="panel-foot"><slot name="foot"><input class="fallback" name="fallback" value="none"></slot><button type="button" class="panel-inc" onclick="setN(n + 1)">+</button><button class="panel-send">send</button></footer>
        <script>
          const [n, setN] = pp.state(0);
          function send(event) {
            event.preventDefault();
            pp.props.onSubmit([...new FormData(event.target).entries()].map(([k, v]) => k + "=" + v).join("&"));
          }
        </script>
      </form>`,
      "src/app/index.html": `<main>
        <p class="sent">{sent}</p>
        <x-panel on-submit="{(data) => setSent(data)}">
          <input slot="foot" class="foot" name="foot" value="{foot}" oninput="setFoot(event.target.value)">
          <x-text-field label="Body" name="body" value="{body}" on-change="{(v) => setBody(v)}"></x-text-field>
          <input class="loose" name="loose">
          <x-text-field slot="head" label="Head" name="head" value="{head}" on-change="{(v) => setHead(v)}"></x-text-field>
        </x-panel>
        <x-panel on-submit="{(data) => setSent(data)}"><input class="only" name="only" value="1"></x-panel>
        <script>
          const [head, setHead] = pp.state("h");
          const [body, setBody] = pp.state("b");
          const [foot, setFoot] = pp.state("f");
          const [sent, setSent] = pp.state("");
        </script>
      </main>`,
    });
    await settle();
    await type(".loose", "typed");
    await type(".panel-head .field-input", "H");
    await type(".foot", "F");
    await click(".panel-inc", 0);
    expect(text(".group-legend")).toBe("Body 1");
    await click(".panel-send", 0);
    expect(text(".sent")).toBe("head=H&body=b&loose=typed&foot=F");
    await click(".panel-send", 1);
    expect(text(".sent")).toBe("only=1&fallback=none");
  });
});

// What these forms found: each is the smallest page that shows it.

describe("a change the handler refuses, in a checkbox, a radio group, a select and a range", () => {
  it("shows the state again in a checkbox, a radio group and a select whose handler took nothing", async () => {
    app.mount({
      "src/app/index.html": `<main>
        <input type="checkbox" class="box" checked="{on}" onchange="refuse()">
        <input type="radio" class="radio" name="r" checked="{pick === 'a'}" onchange="refuse()">
        <input type="radio" class="radio" name="r" checked="{pick === 'b'}" onchange="refuse()">
        <select class="select" value="{pick}" onchange="refuse()"><option value="a">a</option><option value="b">b</option></select>
        <script>
          const [on] = pp.state(false);
          const [pick] = pp.state("a");
          function refuse() {}
        </script>
      </main>`,
    });
    await settle();
    await click(".box");
    await click(".radio", 1);
    await choose(".select", "b");
    expect(checks(".box")).toEqual([false]);
    expect(checks(".radio")).toEqual([true, false]);
    expect(values(".select")).toEqual(["a"]);
  });

  it("shows the state again in a range, a date and a color field whose handler took nothing", async () => {
    app.mount({
      "src/app/index.html": `<main>
        <input type="range" class="range" value="{n}" oninput="refuse()">
        <input type="date" class="date" value="{day}" onchange="refuse()">
        <input type="color" class="color" value="{color}" oninput="refuse()">
        <script>
          const [n] = pp.state(5);
          const [day] = pp.state("2026-01-01");
          const [color] = pp.state("#000000");
          function refuse() {}
        </script>
      </main>`,
    });
    await settle();
    await type(".range", "50");
    await choose(".date", "2027-02-02");
    await type(".color", "#ffffff");
    expect(values(".range, .date, .color")).toEqual(["5", "2026-01-01", "#000000"]);
  });

  it("shows the state again in a text field when the handler that took nothing is the form's", async () => {
    app.mount({
      "src/app/index.html": `<main>
        <form id="f" oninput="take(event)"><input class="pin" name="pin" value="{pin}"></form>
        <script>
          const [pin, setPin] = pp.state("12");
          function take(event) {
            if (/^[0-9]*$/.test(event.target.value)) setPin(event.target.value);
          }
        </script>
      </main>`,
    });
    await settle();
    await type(".pin", "123");
    expect(values(".pin")).toEqual(["123"]);
    await type(".pin", "123a");
    expect(values(".pin")).toEqual(["123"]);
  });

  it("shows the state again in every radio of a group made of several components", async () => {
    app.mount({
      "src/components/Radio.html": `<label class="radio"><input type="radio" class="radio-input" name="{pp.props.name}" value="{pp.props.value}" checked="{pp.props.checked}" onchange="pp.props.onPick(pp.props.value)"> <slot /></label>`,
      "src/app/index.html": `<main>
        <p class="said">{size}</p>
        <form id="f">
          <template pp-for="s in ['s', 'm', 'l']"><x-radio key="{s}" name="size" value="{s}" checked="{size === s}" on-pick="{(v) => (v === 'l' ? setSize(v) : null)}">{s}</x-radio></template>
        </form>
        <script>const [size, setSize] = pp.state("m");</script>
      </main>`,
    });
    await settle();
    await click(".radio-input", 0);
    expect(text(".said")).toBe("m");
    expect(checks(".radio-input")).toEqual([false, true, false]);
    expect(entries("#f")).toEqual(["size=m"]);
  });
});

describe("a form reset with controlled fields in it", () => {
  it("shows the state in every controlled field once the form has been reset", async () => {
    app.mount({
      "src/app/index.html": `<main>
        <p class="said">{name}/{pick}</p>
        <form id="f">
          <input class="name" name="name" value="{name}" oninput="setName(event.target.value)">
          <textarea class="about" name="about" value="{name}" oninput="setName(event.target.value)"></textarea>
          <input type="radio" class="radio" name="pick" value="a" checked="{pick === 'a'}" onchange="setPick('a')">
          <input type="radio" class="radio" name="pick" value="b" checked="{pick === 'b'}" onchange="setPick('b')">
          <select class="select" name="chosen" value="{pick}" onchange="setPick(event.target.value)"><option value="a">a</option><option value="b">b</option></select>
        </form>
        <script>
          const [name, setName] = pp.state("Ada");
          const [pick, setPick] = pp.state("b");
        </script>
      </main>`,
    });
    await settle();
    $<HTMLFormElement>("#f").reset();
    await settle();
    expect(text(".said")).toBe("Ada/b");
    expect(entries("#f")).toEqual(["name=Ada", "about=Ada", "pick=b", "chosen=b"]);
  });
});

describe("an attribute whose binding has no value", () => {
  const FILES = {
    "src/components/Kid.html": `<label class="kid" for="{pp.props.for}">{pp.props.label}
      <input class="kid-input" name="kid" form="{pp.props.form}" pattern="{pp.props.pattern}">
      <progress class="kid-progress" value="{pp.props.done}"></progress>
    </label>`,
    "src/app/index.html": `<main><form id="f"><x-kid label="Kid"></x-kid></form></main>`,
  };

  it("keeps a field in the form around it, and under the label around it, when no form or for is passed", async () => {
    app.mount(FILES);
    await settle();
    const field = $<HTMLInputElement>(".kid-input");
    expect(field.form).toBe($("#f"));
    expect($<HTMLLabelElement>(".kid").control).toBe(field);
    expect(entries("#f")).toEqual(["kid="]);
  });

  it("holds a field to no pattern, and a progress bar to no value, when none is passed", async () => {
    app.mount(FILES);
    await settle();
    await type(".kid-input", "anything");
    expect($<HTMLInputElement>(".kid-input").validity.patternMismatch).toBe(false);
    expect($<HTMLProgressElement>(".kid-progress").position).toBe(-1);
  });
});

describe("aria- and data- attributes of a tag, spread on the component's control", () => {
  // function Input(props) { return <label><input {...props} /></label> }; <Input aria-label="Your age" data-kind="age" />
  it("writes aria-label and data-kind on the control as the tag wrote them", async () => {
    app.mount({
      "src/components/Input.html": `<label class="ui"><input class="ui-input" {...rest}><script>const { ...rest } = pp.props;</script></label>`,
      "src/app/index.html": `<main><x-input name="age" aria-label="Your age" data-kind="age"></x-input></main>`,
    });
    await settle();
    const field = $<HTMLInputElement>(".ui-input");
    expect(field.getAttributeNames().sort()).toEqual(["aria-label", "class", "data-kind", "name"]);
    expect([field.getAttribute("aria-label"), field.dataset.kind]).toEqual(["Your age", "age"]);
  });
});
