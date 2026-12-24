import { stateOf } from "../ComponentBoundary.js";
import { describe, expect, it } from "vitest";

import { boundaryRowShell } from "../Component.js";
import { site, stage } from "./fixtures/stage.js";

// The patch pass parses only the opening tag of a changed component row. The
// cut has to land where the HTML tokenizer would end that tag, and has to be
// refused whenever the row is not plainly the component already mounted.

function live(html: string): Element {
  const host = document.createElement("ul");
  stage(host, html);
  return host.firstElementChild!;
}

const mounted = live(`<li ${site("row_1")} key="1"><span>body</span></li>`);

describe("boundaryRowShell", () => {
  it("keeps the opening tag and drops the body", () => {
    expect(
      boundaryRowShell(
        `\n  <li class="row" key="1" label="one" ${site("row_1")}><span>{pp.props.label}</span><script>const a = 1;</script></li>\n`,
        mounted,
      ),
    ).toBe(`<li class="row" key="1" label="one" ${site("row_1")}></li>`);
  });

  it("reads past a > or a quote inside an attribute value", () => {
    const double = `<li title="a > b 'c'" ${site("row_1")} data-x='say "hi" > there'><b>x</b></li>`;
    expect(boundaryRowShell(double, mounted)).toBe(
      `<li title="a > b 'c'" ${site("row_1")} data-x='say "hi" > there'></li>`,
    );
  });

  it("reads bare, unquoted and spaced attributes", () => {
    expect(boundaryRowShell(`<li hidden data-n=5 key = "1" ${site("row_1")}>x</li>`, mounted)).toBe(
      `<li hidden data-n=5 key = "1" ${site("row_1")}></li>`,
    );
  });

  it("is not fooled by a component named inside another value or in the body", () => {
    expect(boundaryRowShell(`<li title='${site("row_1")}'><i ${site("row_1")}></i></li>`, mounted)).toBeNull();
  });

  it("refuses a row that is another component, another tag, or no component", () => {
    expect(boundaryRowShell(`<li ${site("row_2")}>x</li>`, mounted)).toBeNull();
    expect(boundaryRowShell(`<div ${site("row_1")}>x</div>`, mounted)).toBeNull();
    expect(boundaryRowShell(`<li key="1">x</li>`, mounted)).toBeNull();
  });

  it("compares against the id the row was authored with, not its per-instance id", () => {
    const instance = live(`<li ${site("row_1__pp9z")} key="2">x</li>`) ;
    stateOf(instance).baseId = "row_1";
    expect(boundaryRowShell(`<li key="2" ${site("row_1")}>x</li>`, instance)).toBe(`<li key="2" ${site("row_1")}></li>`);
  });

  it("refuses markup it cannot read as one opening tag", () => {
    expect(boundaryRowShell(`text <li ${site("row_1")}>x</li>`, mounted)).toBeNull();
    expect(boundaryRowShell(`<li ${site("row_1")} title="never closed>x</li>`, mounted)).toBeNull();
    expect(boundaryRowShell(`<li ${site("row_1")}`, mounted)).toBeNull();
    expect(boundaryRowShell(`<li ${site("row_1")} />`, mounted)).toBeNull();
    expect(boundaryRowShell(``, mounted)).toBeNull();
  });
});
