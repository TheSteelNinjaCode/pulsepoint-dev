import { afterEach, describe, expect, it, vi } from "vitest";

import { installSourceCompiler, resetClientCode } from "../ClientCode.js";
import { boundaryIdOf } from "../ComponentBoundary.js";
import { evalSourceCompiler } from "../dev/eval-source-compiler.js";

import { $, $$, createAppHarness, settle, text, type AppHarness } from "./fixtures/app-harness.js";

/**
 * The production contract: a page whose code was compiled ahead of time runs
 * with no source compiler at all, and markup the registry does not know stays
 * text.
 */

// Served as a production server serves it: the files' code in the registry,
// and no compiler in the page.
const compiled = createAppHarness({ compiled: true });
// Served as written, for a page whose code nobody compiled. Never compiled,
// `npm run test:compiled` included: that is what these cases are about.
const asWritten = createAppHarness({ compiled: false });

describe("registered client code", () => {
  let mounted: AppHarness | null = null;

  /** The page as written, on a runtime with an empty registry and no compiler. */
  const mountUnregistered = (files: Record<string, string>) => {
    resetClientCode();
    installSourceCompiler(null);
    mounted = asWritten;
    asWritten.mount(files);
  };

  afterEach(() => {
    vi.unstubAllGlobals();
    delete (window as any).__ppRan;
    try {
      mounted?.teardown();
    } finally {
      mounted = null;
      resetClientCode();
      installSourceCompiler(evalSourceCompiler);
    }
  });

  it("mounts a component, its bindings, its loop and its handlers from the registry alone", async () => {
    const alert = vi.fn();
    vi.stubGlobal("alert", alert);

    // The route's params are the values the server hands the script
    // (`__pp_server[i]`, carried beside it), not code.
    mounted = compiled;
    compiled.mount(
      {
        "src/app/[picked]/[...items]/index.html": `<div>
          <script>
            const [picked, setPicked] = pp.state({{ params.picked | json }});
            const items = {{ params.items | json }};
            const pick = (item) => setPicked(item);
          </script>
          <output id="picked">{picked.toUpperCase()}</output>
          <template pp-for="item in items">
            <button key="{item}" class="pick" data-item="{item}" onclick="pick(item)">{item}</button>
          </template>
        </div>`,
      },
      "/none/a/b",
    );
    await settle();

    expect(text("#picked")).toBe("NONE");
    expect($$(".pick")).toHaveLength(2);

    $<HTMLButtonElement>(".pick[data-item='b']").click();
    await settle();

    expect(text("#picked")).toBe("B");
    expect(alert).not.toHaveBeenCalled();
    expect(compiled.console).toEqual([]);
  });

  it("hands a script its server values as written, a brace reference's text included", async () => {
    // `pp-data` is JSON the script reads, never markup compiled for
    // bindings, so the text `&lbrace;` in a value arrives as that text.
    mounted = compiled;
    compiled.mount(
      {
        "src/app/[word]/index.html": `<div>
          <script>const word = {{ params.word | json }};</script>
          <output id="word">{word}</output>
        </div>`,
      },
      "/a&lbrace;b&amp;#125;c{d}",
    );
    await settle();

    expect(text("#word")).toBe("a&lbrace;b&amp;#125;c{d}");
    expect(compiled.console).toEqual([]);
  });

  it("leaves a binding the registry does not know as text", async () => {
    const alert = vi.fn();
    vi.stubGlobal("alert", alert);

    mountUnregistered({
      "src/app/index.html": `<div>
        <p id="injected">{alert(1)}</p>
        <button id="go" onclick="alert(2)">go</button>
      </div>`,
    });
    await settle();
    $<HTMLButtonElement>("#go").click();
    await settle();

    expect(text("#injected")).toBe("{alert(1)}");
    expect(alert).not.toHaveBeenCalled();
  });

  it("leaves an unregistered component script inert", async () => {
    const error = vi.spyOn(console, "error");
    mountUnregistered({
      "src/app/index.html": `<div class="unregistered">
        <script>window.__ppRan = true;</script>
        <span>static</span>
      </div>`,
    });
    await settle();

    expect((window as any).__ppRan).toBeUndefined();
    expect(text(".unregistered span")).toBe("static");
    expect(error).toHaveBeenCalledWith(
      "[PP-ERROR] The script of <pulse-route-0> (src/app/index.html) is not in the client registry, so it renders with no state: load the registry the server compiled before pp.mount().",
      expect.any(String),
      expect.any(Error),
      { component: boundaryIdOf($(".unregistered").parentElement!) },
    );
  });
});
