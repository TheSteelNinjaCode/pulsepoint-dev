import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppRouter, componentTable, componentTagName, stripAuthoredComments, writtenTags, type AppDescription } from "../app-router";

const SHELL = `<!DOCTYPE html><html><head><title>t</title></head><body>
<slot />
</body></html>`;

let root: string;

function write(rel: string, content: string): void {
  const file = path.join(root, rel);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
}

/** The document for `pathname`, and the app description it carries. */
function render(pathname: string, options: { compiled?: boolean } = {}) {
  const router = new AppRouter({ root });
  const result = router.render(pathname, options);
  const json = /<script type="application\/json" pp-app>([\s\S]*?)<\/script>/.exec(result.html)?.[1];
  const app = json ? (JSON.parse(json) as AppDescription) : null;
  /** The template of the page the route ends at. */
  const page = app ? app.components[app.route[app.route.length - 1].component].template : "";
  return { ...result, app, page, router };
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "pp-router-"));
  write("public/index.html", SHELL);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("routing", () => {
  beforeEach(() => {
    write("src/app/index.html", `<main id="home"></main>`);
    write("src/app/about/index.html", `<main id="about"></main>`);
    write("src/app/users/[id]/index.html", `<main id="user">{{ params.id }}</main>`);
    write("src/app/users/new/index.html", `<main id="new-user"></main>`);
    write("src/app/(marketing)/pricing/index.html", `<main id="pricing"></main>`);
    write("src/app/docs/[...slug]/index.html", `<main id="docs">{{ params.slug }}</main>`);
    write("src/app/shop/[[...rest]]/index.html", `<main id="shop">{{ params.rest | json }}</main>`);
    write("src/app/_private/index.html", `<main id="private"></main>`);
  });

  it.each([
    ["/", 'id="home"'],
    ["/about", 'id="about"'],
    ["/about/", 'id="about"'],
    ["/users/7", ">7</main>"],
    ["/users/new", 'id="new-user"'],
    ["/pricing", 'id="pricing"'],
    ["/docs/a/b", ">a/b</main>"],
    ["/shop", ">null</main>"],
    ["/shop/x/y", '>["x","y"]</main>'],
  ])("%s", (url, expected) => {
    const { status, page } = render(url);
    expect(status).toBe(200);
    expect(page).toContain(expected);
  });

  it("static segments beat dynamic ones", () => {
    expect(render("/users/new").page).not.toContain('id="user"');
  });

  it("private folders and group names are not routes", () => {
    expect(render("/_private").status).toBe(404);
    expect(render("/(marketing)/pricing").status).toBe(404);
  });

  it("unknown routes describe not-found.html with status 404", () => {
    write("src/app/not-found.html", `<section id="nf"></section>`);
    const { status, page } = render("/nope");
    expect(status).toBe(404);
    expect(page).toContain('id="nf"');
  });

  it("answers 404 with a plain page when there is no not-found.html", () => {
    const { status, html, app } = render("/nope");
    expect(status).toBe(404);
    expect(app).toBeNull();
    expect(html).toContain("No route for /nope");
  });

  it("escapes params, including braces, so the runtime reads them as text", () => {
    const { page } = render("/users/%3Cb%3E%7Bx%7D");
    expect(page).toContain("&lt;b&gt;&#123;x&#125;");
  });

  it("refuses a param the route does not have", () => {
    write("src/app/about/index.html", `<main>{{ params.id }}</main>`);
    const { status, html } = render("/about");
    expect(status).toBe(500);
    expect(html).toContain("is not a param of this route");
  });
});

describe("describing a route", () => {
  it("lists the layouts outside-in, then the page, each with a stable id", () => {
    write("src/app/layout.html", `<div id="root-layout"><slot /></div>`);
    write("src/app/admin/layout.html", `<section id="admin-layout"><slot /></section>`);
    write("src/app/admin/index.html", `<main id="admin">x</main>`);
    const { app } = render("/admin");
    expect(app!.route.map((entry) => entry.component)).toEqual([
      "src/app/layout.html",
      "src/app/admin/layout.html",
      "src/app/admin/index.html",
    ]);
    // The route names files and nothing else: ids are the runtime's to mint.
    expect(app!.route.map((entry) => Object.keys(entry))).toEqual([["component"], ["component"], ["component"]]);
    expect(render("/admin").app!.route).toEqual(app!.route);
  });

  it("sends every file as written: no instance id, owner or fragment marker", () => {
    write("src/components/Card.html", `<article onclick="pick()"><slot /></article>`);
    write("src/components/Pair.html", `<dt>{pp.props.term}</dt><dd>x</dd>`);
    write(
      "src/app/index.html",
      `<!-- import { Card, Pair } from "@/components" --><main><x-card tone="{tone}"><p>{msg}</p></x-card><dl><x-pair term="a"></x-pair></dl></main>`,
    );
    const { app, html } = render("/");
    expect(app!.components["src/components/Card.html"].template).toBe(`<article onclick="pick()"><slot /></article>`);
    expect(app!.components["src/components/Pair.html"].template).toBe(`<dt>{pp.props.term}</dt><dd>x</dd>`);
    expect(app!.components["src/app/index.html"].template).toBe(
      `<main><x-card tone="{tone}"><p>{msg}</p></x-card><dl><x-pair term="a"></x-pair></dl></main>`,
    );
    for (const stamped of ["pp-props", "<!--pp:"]) {
      expect(html).not.toContain(stamped);
    }
  });

  it("sends a component once, however often the route uses it", () => {
    write("src/components/Badge.html", `<span class="badge"></span>`);
    write("src/components/Card.html", `<!-- import Badge from "./Badge" --><article><x-badge></x-badge></article>`);
    write("src/app/index.html", `<!-- import { Card, Badge } from "@/components" --><main><x-card></x-card><x-card></x-card><x-badge></x-badge></main>`);
    expect(Object.keys(render("/").app!.components).sort()).toEqual([
      "src/app/index.html",
      "src/components/Badge.html",
      "src/components/Card.html",
    ]);
  });

  it("resolves named directory imports, aliases and relative imports per file", () => {
    write("src/components/ui/Badge.html", `<span class="badge"></span>`);
    write("src/components/ui/Card.html", `<!-- import Badge from "./Badge" --><article><x-badge></x-badge></article>`);
    write("src/app/index.html", `<!-- import { Card as Panel, Badge } from "@/components/ui" --><main><x-panel></x-panel><x-badge></x-badge></main>`);
    const { status, app } = render("/");
    expect(status).toBe(200);
    expect(app!.components["src/app/index.html"].imports).toEqual({
      "x-panel": "src/components/ui/Card.html",
      "x-badge": "src/components/ui/Badge.html",
    });
    expect(app!.components["src/components/ui/Card.html"].imports).toEqual({ "x-badge": "src/components/ui/Badge.html" });
  });

  it("lets a component import itself", () => {
    write("src/components/Tree.html", `<!-- import Tree from "./Tree" --><ul><x-tree></x-tree></ul>`);
    write("src/app/index.html", `<!-- import Tree from "@/components/Tree" --><main><x-tree></x-tree></main>`);
    const { status, app } = render("/");
    expect(status).toBe(200);
    expect(app!.components["src/components/Tree.html"].imports).toEqual({ "x-tree": "src/components/Tree.html" });
  });

  it("keeps a `<` in a template from closing the script that carries it", () => {
    write("src/app/index.html", `<main><script>const html = "</script" + ">";</script></main>`);
    const { html, app } = render("/");
    expect(html.match(/<\/script>/g)).toHaveLength(1);
    expect(app!.components["src/app/index.html"].template).toContain(`"</script"`);
  });

  it("derives tag names from the binding name", () => {
    expect(componentTagName("Counter")).toBe("x-counter");
    expect(componentTagName("CommandDialog")).toBe("x-command-dialog");
    expect(componentTagName("HTMLPreview")).toBe("x-html-preview");
  });

  it("strips authored comments but keeps script bodies", () => {
    expect(stripAuthoredComments(`<a><!-- x --></a><b></b><script>"<!-- keep -->"</script>`)).toBe(
      `<a></a><b></b><script>"<!-- keep -->"</script>`,
    );
  });

  it("reports a bad import specifier and a missing file", () => {
    write("src/app/index.html", `<!-- import A from "components/A" --><main></main>`);
    expect(render("/").status).toBe(500);
    expect(render("/").html).toContain("must start with");

    write("src/app/index.html", `<!-- import A from "@/components/A" --><main></main>`);
    expect(render("/").status).toBe(500);
  });
});

describe("loading files", () => {
  it("sends every loading.html with the path of its folder, groups adding nothing", () => {
    write("src/app/layout.html", `<div><slot /></div>`);
    write("src/app/index.html", `<main></main>`);
    write("src/app/loading.html", `<!-- shown while a page loads -->\n<p class="loading">Loading…</p>\n`);
    write("src/app/users/[id]/loading.html", `<p>Loading the user</p>`);
    write("src/app/(shop)/cart/loading.html", `<style>p { color: gray }</style><p>Loading the cart</p>`);
    write("src/app/_parts/loading.html", `<p>never a route</p>`);

    const { app } = render("/");

    expect(app!.loading).toEqual([
      { path: "/", markup: `<p class="loading">Loading…</p>` },
      { path: "/cart", markup: `<style>p { color: gray }</style><p>Loading the cart</p>` },
      { path: "/users/[id]", markup: `<p>Loading the user</p>` },
    ]);
  });

  it("sends no loading list for an app with none", () => {
    write("src/app/index.html", `<main></main>`);
    expect(render("/").app!.loading).toBeUndefined();
  });

  it.each([
    [`<p>{label}</p>`, "has a binding"],
    [`<p>Loading</p><script>start()</script>`, "has a <script>"],
    [`<x-spinner></x-spinner>`, "has a component"],
  ])("refuses a loading file with something to run: %s", (markup, problem) => {
    write("src/app/index.html", `<main></main>`);
    write("src/app/loading.html", markup);
    const result = render("/");
    expect(result.status).toBe(500);
    expect(result.html).toContain(`src/app/loading.html ${problem.replace("<", "&lt;").replace(">", "&gt;")}: a loading file is shown as written`);
  });
});

describe("a tag is its file", () => {
  const tags = () => {
    const table = componentTable(path.join(root, "src"));
    const rel = (file: string) => path.relative(path.join(root, "src/components"), file).split(path.sep).join("/");
    return {
      tags: Object.fromEntries([...table.tags].map(([tag, file]) => [tag, rel(file)])),
      clashes: table.clashes.map(({ tag, files }) => [tag, files.map(rel)]),
    };
  };

  it("names each file by its name, and by its folders, nearest first, where two share one", () => {
    write("src/components/Counter.html", "<b></b>");
    write("src/components/native/Counter.html", "<b></b>");
    write("src/components/ui/Card.html", "<b></b>");
    write("src/components/a/ui/Card.html", "<b></b>");
    write("src/components/examples/TodoItem.html", "<b></b>");
    write("src/components/my-test/Button.html", "<b></b>");
    expect(tags()).toEqual({
      tags: {
        "x-counter": "Counter.html",
        "x-native-counter": "native/Counter.html",
        "x-ui-card": "ui/Card.html",
        "x-a-ui-card": "a/ui/Card.html",
        "x-todo-item": "examples/TodoItem.html",
        "x-button": "my-test/Button.html",
      },
      clashes: [],
    });
  });

  it("names neither of two files that still share a tag, and says so", () => {
    write("src/components/ui/Card.html", "<b></b>");
    write("src/components/Card.html", "<b></b>");
    write("src/components/UiCard.html", "<b></b>");
    expect(tags()).toEqual({ tags: { "x-card": "Card.html" }, clashes: [["x-ui-card", ["ui/Card.html", "UiCard.html"]]] });
  });

  it("finds the tags markup writes, not those in comments, scripts or text", () => {
    expect(
      writtenTags(`<x-card><x-badge></x-badge></x-card><x-dynamic is="{a}"></x-dynamic>
        <script>const s = "<x-script>";</script><p>&lt;x-text&gt;</p><x-card></x-card>`),
    ).toEqual(["x-card", "x-badge"]);
  });

  it("sends the components a file's tags name, with no import", () => {
    write("src/components/ui/Card.html", `<section><x-badge></x-badge><slot /></section>`);
    write("src/components/ui/Badge.html", "<b>badge</b>");
    write("src/app/index.html", "<main><x-card><p>child</p></x-card><x-unknown></x-unknown></main>");
    const { status, app } = render("/");
    expect(status).toBe(200);
    expect(app!.components["src/app/index.html"].imports).toEqual({ "x-card": "src/components/ui/Card.html" });
    expect(app!.components["src/components/ui/Card.html"].imports).toEqual({ "x-badge": "src/components/ui/Badge.html" });
  });

  it("renames with an import comment, and refuses a rename to another file's tag", () => {
    write("src/components/ui/Card.html", "<b>card</b>");
    write("src/components/Tile.html", "<b>tile</b>");
    write("src/app/index.html", `<!-- import { Card as InfoCard } from "@/components/ui" --><main><x-info-card></x-info-card></main>`);
    expect(render("/").app!.components["src/app/index.html"].imports).toEqual({ "x-info-card": "src/components/ui/Card.html" });

    write("src/app/index.html", `<!-- import { Card as Tile } from "@/components/ui" --><main><x-tile></x-tile></main>`);
    const refused = render("/");
    expect(refused.status).toBe(500);
    expect(refused.html).toContain("makes &lt;x-tile&gt; Card.html, but &lt;x-tile&gt; is components/Tile.html. One tag is one component: write &lt;x-card&gt;");
  });
});

describe("served compiled", () => {
  beforeEach(() => {
    write("src/components/Counter.html", `<button onclick="setCount(count + 1)">{count}<script>const [count, setCount] = pp.state(0);</script></button>`);
    write("src/app/items/[id]/index.html", `<!-- import Counter from "@/components/Counter" --><main><x-counter></x-counter><script>const id = {{ params.id | json }};</script></main>`);
  });

  it("names each script's registry entry and each handler's inert name", () => {
    const { app } = render("/items/7", { compiled: true });
    const counter = app!.components["src/components/Counter.html"].template;
    expect(counter).toMatch(/^<button pp-onclick="setCount\(count \+ 1\)">\{count\}<script pp-script="s_[0-9a-f]{12}"[^>]*><\/script><\/button>$/);
  });

  it("hands a route file's params to its script as data, not as code", () => {
    const { page } = render("/items/7", { compiled: true });
    expect(page).toMatch(/<script pp-script="s_[0-9a-f]{12}" pp-data="\[&quot;7&quot;\]"><\/script>/);
    expect(page).not.toContain("const id");
  });

  it("serves the registry the page's code is looked up in", () => {
    const { router } = render("/items/7", { compiled: true });
    const script = router.clientScript();
    expect(script).toContain("__pp_client");
    expect(script).toContain("setCount(count + 1)");
    expect(script).toContain("__pp_server[0]");
  });
});
