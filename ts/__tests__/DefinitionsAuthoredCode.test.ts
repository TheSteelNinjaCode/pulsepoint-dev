import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { installSourceCompiler } from "../ClientCode.js";
import { evalSourceCompiler } from "../dev/eval-source-compiler.js";
import { $, click, createAppHarness, settle, text, texts } from "./fixtures/app-harness.js";

// A page served as component definitions must run without `'unsafe-eval'`:
// the runtime turns tags into markup, and whatever that markup asks the
// registry for has to be text an author wrote, which a server compiles ahead
// of time. Here every source that reaches the compiler is recorded and held
// against the authored files.

const app = createAppHarness();

const compiled: string[] = [];

beforeEach(() => {
  compiled.length = 0;
  installSourceCompiler({
    ...evalSourceCompiler,
    expression(source) {
      compiled.push(source);
      return evalSourceCompiler.expression(source);
    },
    handler(source) {
      compiled.push(source);
      return evalSourceCompiler.handler(source);
    },
  });
});

afterEach(() => app.teardown());

const squeeze = (value: string) => value.replace(/\s+/g, " ").trim();

/** Mounts `files` and returns the compiled sources no author wrote. */
async function generatedCode(files: Record<string, string>, act: () => Promise<void>) {
  app.mount(files);
  await settle();
  await act();
  expect(app.console).toEqual([]);

  // The recording is live: the page's own bindings did reach the compiler.
  expect(compiled.length).toBeGreaterThan(0);
  const authored = squeeze(Object.values(files).join("\n"));
  return [...new Set(compiled)].filter((source) => !authored.includes(squeeze(source)));
}

describe("a page served as definitions compiles only what its author wrote", () => {
  it("for a handler written on a tag, in and out of a loop", async () => {
    const generated = await generatedCode(
      {
        "src/components/Button.html": `<button class="b" onclick="pp.props.onclick?.(event)"><slot /></button>`,
        "src/app/index.html": `<!-- import Button from "@/components/Button.html" -->
<main><x-button onclick="setN(n + 1); setNote('it\\'s \\\\ ' + n)">{n}</x-button><i id="note">{note}</i>
<template pp-for="tab in tabs"><x-button key="{tab}" onclick="setNote(tab)">{tab}</x-button></template>
<script>const [n, setN] = pp.state(0); const [note, setNote] = pp.state(""); const tabs = ["a", "b"];</script></main>`,
      },
      async () => {
        await click(".b", 0);
        expect(text("#note")).toBe("it's \\ 0");
        await click(".b", 2);
        expect(text("#note")).toBe("b");
      },
    );
    expect(generated).toEqual([]);
  });

  it("for a component chosen by a value", async () => {
    const generated = await generatedCode(
      {
        "src/components/Note.html": `<p class="note">{pp.props.text}</p>`,
        "src/components/Alert.html": `<strong class="alert">{pp.props.text}</strong>`,
        "src/app/index.html": `<!-- import Note from "@/components/Note.html" -->
<!-- import Alert from "@/components/Alert.html" -->
<main><x-dynamic is="{kind}" text="{kind + '!'}"></x-dynamic><button id="k" onclick="setKind('Alert')">k</button>
<script>const [kind, setKind] = pp.state("Note");</script></main>`,
      },
      async () => {
        expect(text(".note")).toBe("Note!");
        await click("#k");
        expect($(".note")).toBeNull();
        expect(text(".alert")).toBe("Alert!");
      },
    );
    expect(generated).toEqual([]);
  });

  it("for a render prop and a component that renders itself", async () => {
    const generated = await generatedCode(
      {
        "src/components/Tree.html": `<!-- import Tree from "@/components/Tree.html" -->
<ul><template pp-for="node in pp.props.nodes"><li key="{node.id}"><span class="n"><slot node="{node}" /></span><x-tree nodes="{node.kids ?? []}"><template let="node">{node.id}</template></x-tree></li></template></ul>`,
        "src/app/index.html": `<!-- import Tree from "@/components/Tree.html" -->
<main><x-tree nodes="{nodes}"><template let="node"><b onclick="setPicked(node.id)">{node.id}{mark}</b></template></x-tree><i id="picked">{picked}</i>
<script>const nodes = [{ id: "a", kids: [{ id: "a1" }] }, { id: "b" }]; const mark = "!"; const [picked, setPicked] = pp.state("");</script></main>`,
      },
      async () => {
        expect(texts(".n")).toEqual(["a!", "a1", "b!"]);
        await click(".n b", 1);
        expect(text("#picked")).toBe("b");
      },
    );
    expect(generated).toEqual([]);
  });
});
