import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { buildTree, MarkupError } from "../../ts/MarkupTree";
import { checkApp } from "../check-app";

let root: string;

function write(rel: string, content: string): void {
  const file = path.join(root, rel);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
}

const builder = (markup: string): string | null => {
  try {
    buildTree(markup);
    return null;
  } catch (error) {
    if (error instanceof MarkupError) return error.message;
    throw error;
  }
};

/** Each finding as `file:line message`, as the command prints it. */
const check = () => checkApp(root, builder).map(({ file, line, message }) => `${file}:${line} ${message}`);

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "pp-check-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("npm run check:app", () => {
  it("finds nothing in this repository's app", () => {
    expect(checkApp(path.resolve(__dirname, "../.."), builder)).toEqual([]);
  });

  it("reports a tag no file is", () => {
    write("src/components/ui/Card.html", "<b>card</b>");
    write("src/app/index.html", "<main>\n  <x-card></x-card>\n  <x-cart></x-cart>\n</main>");
    expect(check()).toEqual([
      "src/app/index.html:3 <x-cart> names no component: no file under src/components/ is <x-cart>, and this file imports none under that name.",
    ]);
  });

  it("reports a tag two files share, and a rename to another file's tag", () => {
    write("src/components/ui/Card.html", "<b>card</b>");
    write("src/components/Card.html", "<b>card</b>");
    write("src/components/UiCard.html", "<b>ui card</b>");
    write("src/components/Tile.html", "<b>tile</b>");
    write("src/app/index.html", `<main></main>\n<!-- import { Card as Tile } from "@/components/ui" -->`);
    expect(check()).toEqual([
      'src/app/index.html:2 <!-- import … from "@/components/ui" --> makes <x-tile> Card.html, but <x-tile> is components/Tile.html. One tag is one component: import it under a name no other file has (it has no tag of its own: another file shares its name and folders).',
      "src/components/ui/Card.html:1 <x-ui-card> is the tag of this file and of src/components/UiCard.html, so it names neither: rename one of the files.",
      "src/components/UiCard.html:1 <x-ui-card> is the tag of this file and of src/components/ui/Card.html, so it names neither: rename one of the files.",
    ]);
  });

  it("reports one tag renamed to two components across the app", () => {
    write("src/components/First.html", "<b>a</b>");
    write("src/components/Second.html", "<b>b</b>");
    write("src/app/index.html", `<!-- import Item from "@/components/First.html" --><main><x-item></x-item></main>`);
    write("src/app/other/index.html", `<!-- import { Second as Item } from "@/components" --><main><x-item></x-item></main>`);
    expect(check()).toEqual([
      "src/app/index.html:1 <x-item> is renamed to 2 components in this app (src/components/First.html, src/components/Second.html); this file makes it src/components/First.html. One tag is one component: import them under different names.",
      "src/app/other/index.html:1 <x-item> is renamed to 2 components in this app (src/components/First.html, src/components/Second.html); this file makes it src/components/Second.html. One tag is one component: import them under different names.",
    ]);
  });

  it("reports a <script> among a tag's children and in a loop row, not the file's own", () => {
    write("src/components/Card.html", "<section><slot /></section>");
    write(
      "src/app/index.html",
      [
        "<x-card>",
        "  <x-card><script>bad()</script></x-card>",
        '  <ul><template pp-for="i in items"><li>{i}<script>row()</script></li></template></ul>',
        "  <script>const items = [1];</script>",
        "</x-card>",
      ].join("\n"),
    );
    expect(check()).toEqual([
      "src/app/index.html:2 A <script> stands among a tag's children: children read the script of the file they are written in, so put it in the file's root.",
      "src/app/index.html:3 A <script> stands in a loop row: put it in the file's root, outside the <template pp-for>.",
    ]);
  });

  it("reports handler text on a component's tag: the one way up is a callback prop", () => {
    write("src/components/Menu.html", "<button onclick=\"pp.props.onPick('a')\">a</button>");
    write(
      "src/app/index.html",
      '<main>\n  <x-menu on-pick="{(item) => setPicked(item)}"></x-menu>\n  <x-menu onpick="setPicked(event)"></x-menu>\n</main>',
    );
    expect(check()).toEqual([
      'src/app/index.html:3 onpick="…" on <x-menu> is handler text, which the component reads as pp.props.onpick: tell a parent through a callback prop, on-pick="{(value) => …}", which the component calls as pp.props.onPick(value).',
    ]);
  });

  it("reports a bound selected on an <option>: the <select>'s value controls it", () => {
    write(
      "src/app/index.html",
      [
        "<main>",
        '  <select value="{size}"><option value="s" selected>S</option></select>',
        '  <select multiple>',
        '    <option value="a" selected="{picked.includes(\'a\')}">A</option>',
        "  </select>",
        "  <script>const size = 's'; const picked = [];</script>",
        "</main>",
      ].join("\n"),
    );
    expect(check()).toEqual([
      'src/app/index.html:4 selected="{…}" on an <option> is HTML\'s default selection, which stops following state once the user picks: control the <select> with value="{x}" (an array of values for <select multiple>).',
    ]);
  });

  it("reports a layout with no <slot />", () => {
    write("src/app/layout.html", "<div><header>site</header></div>");
    write("src/app/index.html", "<main>page</main>");
    expect(check()).toEqual([
      "src/app/layout.html:1 A layout places its page at <slot />, and this one has none: write <slot /> where the page goes.",
    ]);
  });

  it("reports a loading file with something to run", () => {
    write("src/app/index.html", "<main>page</main>");
    write("src/app/loading.html", "<p>Loading {what}</p>");
    expect(check()).toContain(
      "src/app/loading.html:1 This loading file has a binding: a loading file is shown as written while the page loads, so write HTML and nothing to run.",
    );
  });

  it("answers a React hook name and a React form default with what to write", () => {
    write(
      "src/app/index.html",
      [
        "<main>",
        '  <input defaultvalue="{x}">',
        '  <a href="/files" rel="external">Files</a>',
        "  <script>",
        "    const [x] = pp.state(1);",
        "    pp.props.onPick(x);",
        "    pp.id();",
        "    const r = pp.reducer((s) => s, 0);",
        "  </script>",
        "</main>",
      ].join("\n"),
    );
    expect(check()).toEqual([
      "src/app/index.html:2 defaultvalue: write value=\"…\" (HTML's own default) or value=\"{x}\".",
      "src/app/index.html:8 pp.reducer: use pp.state with a function.",
    ]);
  });

  it("reports markup the tree builder refuses", () => {
    write("src/app/index.html", "<main>\n  <div><b>x</div>y\n</main>");
    const found = check();
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(/^src\/app\/index\.html:2 The tree builder refuses this markup: .+\. Write it as the HTML parser reads it\.$/);
  });
});
