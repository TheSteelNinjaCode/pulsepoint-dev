import { afterEach, describe, expect, it } from "vitest";
import { boundaryIdOf } from "../ComponentBoundary.js";
import { $, click, createAppHarness, settle, texts } from "./fixtures/app-harness.js";
import { TAG_RECORD } from "../constants.js";
import { instanceNamed } from "./fixtures/components.js";

const app = createAppHarness();
afterEach(() => app.teardown());

const files = {
  "public/index.html": "<html><body><slot /></body></html>",
  "src/app/layout.html": "<div><slot /></div>",
  "src/components/native/Counter.html": `<button onclick="setCount(count + 1)">{pp.props.label}: {count}
    <script>const [count, setCount] = pp.state(0);</script></button>`,
  "src/app/index.html": `<!-- import Counter from "@/components/native/Counter.html" -->
    <main>
      <x-counter label="{label}"></x-counter><x-counter label="Plums"></x-counter>
      <button id="rename" onclick="setLabel('Pears')">Rename</button>
      <script>const [label, setLabel] = pp.state('Apples');</script>
    </main>`,
};

it("generates a registered host per instance and keeps state through parent updates", async () => {
  const marked: string[] = [];
  const observer = new MutationObserver(records => {
    for (const { target } of records) {
      if (target instanceof Element) marked.push(target.outerHTML);
    }
  });
  observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: [TAG_RECORD] });
  app.mount(files);
  await settle();
  const host = $("x-counter");
  expect(host).toBeInstanceOf(customElements.get("x-counter")!);
  await click("x-counter button");
  await click("#rename");
  expect($("x-counter")).toBe(host);
  expect(texts("x-counter button")).toEqual(["Pears: 1", "Plums: 0"]);
  observer.disconnect();
  expect(marked).toEqual([]);
  expect(document.querySelectorAll(`[${TAG_RECORD}]`)).toHaveLength(0);
  expect($("pulse-route-0")).toBeInstanceOf(customElements.get("pulse-route-0")!);
  expect($("pulse-route-1")).toBeInstanceOf(customElements.get("pulse-route-1")!);
  // Its props are its own: the element carries none of them.
  expect(host.getAttributeNames()).toEqual([]);
  expect(app.console).toEqual([]);
});

it("mounts browser-created hosts, preserves synchronous moves and releases detached instances", async () => {
  app.mount(files);
  const node = document.createElement("x-counter");
  node.setAttribute("label", "Berries");
  node.id = "extra";
  document.body.append(node);
  await settle();
  await click("#extra button");
  expect(node.getAttributeNames()).toEqual(["label", "id"]);
  const id = boundaryIdOf(node)!;
  document.body.prepend(node);
  await settle();
  expect(texts("#extra button")).toEqual(["Berries: 1"]);
  node.setAttribute("label", "Limes");
  await settle();
  expect(texts("#extra button")).toEqual(["Limes: 1"]);
  expect(instanceNamed(id)).toBeDefined();
  node.remove();
  await settle();
  expect(instanceNamed(id)).toBeUndefined();
  document.body.append(node);
  await settle();
  expect(texts("#extra button")).toEqual(["Limes: 0"]);
  expect(app.console).toEqual([]);
});

it("reads any attribute as a prop, also one first written after it mounted (no observedAttributes list)", async () => {
  app.mount({
    ...files,
    "src/components/native/Badge.html": `<span class="badge">{pp.props.tone ?? "plain"}/{pp.props.dataLevel ?? "-"}</span>`,
    "src/app/index.html": `<!-- import Badge from "@/components/native/Badge.html" -->
      <main><x-badge></x-badge></main>`,
  });
  await settle();

  const node = document.createElement("x-badge");
  document.body.append(node);
  await settle();
  expect(node.textContent).toBe("plain/-");
  // A name no class could have listed: the observer hears it.
  node.setAttribute("tone", "warm");
  node.setAttribute("data-level", "3");
  await settle();
  expect(node.textContent).toBe("warm/3");
  expect((customElements.get("x-badge") as { observedAttributes?: unknown }).observedAttributes).toBeUndefined();
  node.removeAttribute("tone");
  await settle();
  expect(node.textContent).toBe("plain/3");
  node.remove();
});

it("keeps keyed reactive hosts attached to their rows and cleans effects once", async () => {
  const state = window as Window & { nativeLog?: string[] };
  state.nativeLog = [];
  try {
    app.mount({
      "src/components/native/Row.html": `<button onclick="setCount(count+1)">{pp.props.label}:{count}
        <script>
          const [count,setCount] = pp.state(0);
          pp.effect(() => {
            const name = pp.props.label;
            window.nativeLog.push('mount '+name);
            return () => window.nativeLog.push('remove '+name);
          }, []);
        </script></button>`,
      "src/app/index.html": `<!-- import Row from "@/components/native/Row.html" -->
        <main>
          <template pp-for="name in names"><x-row key="{name}" label="{name}"></x-row></template>
          <button id="reverse" onclick="setNames(['B','A'])">Reverse</button>
          <button id="remove" onclick="setNames(['B'])">Remove A</button>
          <script>const [names,setNames]=pp.state(['A','B']);</script>
        </main>`,
    });
    await settle();
    const first = $("x-row");
    await click("x-row button");
    await click("#reverse");
    expect(texts("x-row button")).toEqual(["B:0", "A:1"]);
    expect(document.querySelectorAll("x-row")[1]).toBe(first);
    await click("#remove");
    expect(state.nativeLog).toEqual(["mount A", "mount B", "remove A"]);
    expect(app.console).toEqual([]);
  } finally {
    app.teardown();
    delete state.nativeLog;
  }
});

it("is one component per tag: a file's own tag needs no import, in any file", async () => {
  app.mount({
    "src/components/ui/Badge.html": '<b class="badge">{pp.props.label}</b>',
    "src/components/Left.html": `<section><x-badge label="{pp.props.name}"></x-badge><slot /></section>`,
    "src/components/Right.html": `<aside><x-badge label="{pp.props.name}"></x-badge></aside>`,
    "src/app/index.html": `<main><x-left name="{name}"><x-right name="{name}"></x-right></x-left>
      <button onclick="setName('changed')">Update</button>
      <script>const [name, setName] = pp.state('initial');</script></main>`,
  });
  expect(texts(".badge")).toEqual(["initial", "initial"]);
  await click("button");
  expect(texts(".badge")).toEqual(["changed", "changed"]);
  for (const tag of ["x-left", "x-right", "x-badge"]) {
    expect($(tag)).toBeInstanceOf(customElements.get(tag)!);
  }
  // A script makes one too: the tag says which component it is.
  const made = document.createElement("x-badge");
  (made as HTMLElement & { props: Record<string, unknown> }).props = { label: "made" };
  document.body.append(made);
  await settle();
  expect(made.textContent).toBe("made");
  made.remove();
  expect(app.console).toEqual([]);
});

it("refuses one tag renamed to two components in one route, naming both files", () => {
  expect(() =>
    app.mount({
      "src/components/First.html": '<strong class="first">A</strong>',
      "src/components/Second.html": '<strong class="second">B</strong>',
      "src/components/Left.html": `<!-- import Item from "@/components/First.html" --><section><x-item></x-item></section>`,
      "src/components/Right.html": `<!-- import Item from "@/components/Second.html" --><aside><x-item></x-item></aside>`,
      "src/app/index.html": `<main><x-left></x-left><x-right></x-right></main>`,
    }),
  ).toThrow(/x-item(>|&gt;) names two components in this route: src\/components\/First\.html and src\/components\/Second\.html/);
});

it("refuses a rename to a tag another file is", () => {
  expect(() =>
    app.mount({
      "src/components/Counter.html": "<b>counter</b>",
      "src/components/native/Counter.html": "<i>native</i>",
      "src/app/index.html": `<!-- import Counter from "@/components/native/Counter.html" --><main><x-counter></x-counter></main>`,
    }),
  ).toThrow(/src\/app\/index\.html: .* makes (<|&lt;)x-counter(>|&gt;) Counter\.html, but (<|&lt;)x-counter(>|&gt;) is components\/Counter\.html\. One tag is one component: write (<|&lt;)x-native-counter(>|&gt;)/);
});

it("mounts nothing from a mark written in the page: a component is an element the route defines", async () => {
  const { ComponentInit } = await import("../pp-utilities.js");
  document.body.innerHTML = `<main ${TAG_RECORD}="old "><span>{1 + 1}</span></main>`;
  ComponentInit.bootstrap();
  expect($("span").textContent).toBe("{1 + 1}");
  expect(instanceNamed("old")).toBeUndefined();
});

it("preserves page state through nested layout updates", async () => {
  app.mount({
    "src/app/layout.html": `<div><button id="layout" onclick="setN(n+1)">{n}</button>
      <slot /><script>const [n,setN] = pp.state(0);</script></div>`,
    "src/app/inbox/layout.html": "<article><slot /></article>",
    "src/app/inbox/index.html": `<main><button id="page" onclick="setN(n+1)">{n}</button>
      <script>const [n,setN] = pp.state(0);</script></main>`,
  }, "/inbox");
  const page = $("pulse-route-0 pulse-route-1 pulse-route-2");
  expect(page).toBeInstanceOf(customElements.get("pulse-route-2")!);
  await click("#page");
  await click("#layout");
  expect($("pulse-route-2")).toBe(page);
  expect(texts("button")).toEqual(["1", "1"]);
  expect(app.console).toEqual([]);
});

describe("props as a property of the component's element", () => {
  const picker = {
    ...files,
    "src/components/native/Picker.html": `<ul>
        <template pp-for="item in pp.props.items ?? []">
          <li key="{item}"><button onclick="pp.props.onPick?.(item)">{pp.props.label}: {item}</button></li>
        </template>
      </ul>`,
    "src/app/index.html": `<!-- import Counter from "@/components/native/Counter.html" -->
      <!-- import Picker from "@/components/native/Picker.html" -->
      <main>
        <x-counter label="{label}"></x-counter>
        <x-picker label="{label}"></x-picker>
        <button id="rename" onclick="setLabel('Pears')">Rename</button>
        <script>const [label, setLabel] = pp.state('Apples');</script>
      </main>`,
  };
  type WithProps = HTMLElement & { props: Record<string, unknown> | null };

  it("hands a browser-created element objects and functions, and renders it again", async () => {
    app.mount(picker);
    const node = document.createElement("x-picker") as WithProps;
    node.id = "extra";
    node.setAttribute("label", "Fruit");
    const picked: string[] = [];
    node.props = { items: ["a", "b"], onPick: (item: string) => picked.push(item) };
    document.body.append(node);
    await settle();
    expect(texts("#extra button")).toEqual(["Fruit: a", "Fruit: b"]);
    await click("#extra li:nth-child(2) button");
    expect(picked).toEqual(["b"]);

    node.props = { items: ["c"], label: "Veg" };
    await settle();
    // A value handed as a property wins over the attribute of its name.
    expect(texts("#extra button")).toEqual(["Veg: c"]);
    // Every attribute of a browser-created element is a prop of it.
    expect(node.props).toEqual({ id: "extra", items: ["c"], label: "Veg" });

    node.props = null;
    await settle();
    expect(node.querySelectorAll("button")).toHaveLength(0);
    expect(node.props).toEqual({ id: "extra", label: "Fruit" });
    expect(node.getAttributeNames()).toEqual(["id", "label"]);
    expect(app.console).toEqual([]);
  });

  it("takes props set before the element was a component", async () => {
    const node = document.createElement("x-early") as WithProps;
    node.props = { items: ["z"], label: "Early" };
    app.mount({
      ...picker,
      "src/app/index.html": `<!-- import Early from "@/components/native/Picker.html" -->
        <main><x-early label="Page"></x-early></main>`,
    });
    node.id = "extra";
    document.body.append(node);
    await settle();
    expect(texts("#extra button")).toEqual(["Early: z"]);
    expect(Object.prototype.hasOwnProperty.call(node, "props")).toBe(false);
    expect(app.console).toEqual([]);
  });

  it("shows a script the props a tag wrote, and lets it add to them, never replace them", async () => {
    app.mount(picker);
    await settle();
    const node = $("x-picker") as WithProps;
    expect(node.props).toEqual({ label: "Apples" });
    node.props = { items: ["a"], label: "Mine" };
    await settle();
    expect(texts("x-picker button")).toEqual(["Apples: a"]);
    await click("#rename");
    expect(texts("x-picker button")).toEqual(["Pears: a"]);
    expect(node.props).toEqual({ items: ["a"], label: "Pears" });
    expect(app.console).toEqual([]);
  });
});
