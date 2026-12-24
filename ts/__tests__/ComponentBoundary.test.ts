import { describe, expect, it, vi } from "vitest";
import { markOf } from "../TagMarks.js";

import {
  ElementBoundary,
  closestBoundary,
  isBoundaryElement,
  markHost,
  settleHosts,
} from "../ComponentBoundary.js";
import { componentIdOf, topLevelBoundaries } from "./fixtures/mount-renderer.js";
import { markupOf, site, stage } from "./fixtures/stage.js";
/** The tag these tests write. */
const TAG = "x-cells";
const build = (html: string): HTMLElement => {
  const host = document.createElement("div");
  stage(host, html);
  return host;
};

describe("boundary recognition", () => {
  it("recognizes an element carrying the boundary attribute", () => {
    const host = build(`<section ${site("page_1")}><p>x</p></section>`);
    const section = host.firstElementChild!;
    expect(isBoundaryElement(section)).toBe(true);
    expect(isBoundaryElement(section.firstElementChild!)).toBe(false);
  });

  it("resolves the closest boundary of a leaf and of a boundary root", () => {
    const host = build(
      `<div ${site("outer")}><div ${site("inner")}><b>x</b></div></div>`,
    );
    const outer = host.firstElementChild as HTMLElement;
    const inner = outer.firstElementChild as HTMLElement;
    const leaf = inner.firstElementChild as HTMLElement;

    expect(closestBoundary(leaf)).toBe(inner);
    expect(closestBoundary(inner)).toBe(inner);
  });

  it("finds only top-level boundaries at mount", () => {
    const host = build(
      `<div ${site("a")}><div ${site("nested")}></div></div>` +
        `<div><div ${site("b")}></div></div>`,
    );
    const ids = topLevelBoundaries(host).map((el) =>
      componentIdOf(el),
    );
    expect(ids).toEqual(["a", "b"]);
  });

  it("reads and writes identity through ElementBoundary", () => {
    const host = build(`<section ${site("page_1")}>hi</section>`);
    const boundary = new ElementBoundary(
      host.firstElementChild as HTMLElement,
    );
    expect(boundary.getId()).toBe("page_1");
    boundary.setId("renamed");
    expect(boundary.getId()).toBe("renamed");
    expect(componentIdOf(boundary.host)).toBe("renamed");
  });
});

describe("host tags", () => {
  /** Markup built as the runtime builds it, with `sites` marked as hosts. */
  const hosts = (html: string, ...sites: string[]): HTMLTemplateElement => {
    for (const id of sites) markHost(id);
    const template = document.createElement("template");
    stage(template.content, html);
    settleHosts(template.content);
    return template;
  };

  it("lays a host out as its children, by a rule: the element carries no style", () => {
    const template = hosts(`<p>before</p><${TAG} ${site("tally_1")}></${TAG}><p>after</p>`, "tally_1");
    const holder = document.createElement("div");
    holder.append(template.content);
    const wrapper = holder.children[1];
    expect(wrapper.localName).toBe(TAG);
    expect(wrapper.hasAttribute("style")).toBe(false);
    document.body.append(holder);
    expect(getComputedStyle(wrapper).display).toBe("contents");
    holder.remove();
  });

  it("leaves a tag that is no host as it is, where HTML stands", () => {
    const template = hosts(`<div><${TAG} ${site("plain_1")}></${TAG}></div>`);
    expect(template.content.querySelector("div")!.firstElementChild!.localName).toBe(TAG);
  });

  it("settles every tag among an <svg>'s shapes as <g>: a tag's own element is none of SVG's", () => {
    const template = hosts(`<svg><${TAG} ${site("plain_2")}></${TAG}></svg>`);
    expect(template.content.querySelector("svg")!.firstElementChild!.localName).toBe("g");
  });

  it("stands under a table-model parent, where it is written", () => {
    const template = hosts(`<table><tbody><${TAG} ${site("rows_1")}></${TAG}></tbody></table>`, "rows_1");
    const wrapper = template.content.querySelector("tbody")!.firstElementChild!;
    expect(wrapper.localName).toBe(TAG);
  });

  it("becomes a <g> inside <svg>, which SVG renders through, keeping what it carries", () => {
    const template = hosts(
      `<svg><${TAG} ${site("shapes_1", "{x}")} key="{p.id}"><circle r="1"></circle></${TAG}></svg>` +
        `<svg><foreignObject><${TAG} ${site("html_1")}></${TAG}></foreignObject></svg>`,
      "shapes_1",
      "html_1",
    );
    const group = template.content.querySelector("svg")!.firstElementChild!;
    expect(group.localName).toBe("g");
    expect(group.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(markOf(group)).toBe("shapes_1 {x}");
    expect(group.getAttribute("key")).toBe("{p.id}");
    expect(group.firstElementChild!.localName).toBe("circle");
    // HTML inside <foreignObject> takes the HTML element.
    expect(template.content.querySelector("foreignObject")!.firstElementChild!.localName).toBe(TAG);
  });

  it("reaches hosts inside template contents", () => {
    const template = hosts(`<svg><template pp-for="i in items"><${TAG} ${site("item_1")}></${TAG}></template></svg>`, "item_1");
    // Inside <svg> a template is SVG's element: its children are its own.
    expect(template.content.querySelector("svg template")!.firstElementChild!.localName).toBe("g");
    const html = hosts(`<ul><template pp-for="i in items"><${TAG} ${site("item_2")}></${TAG}></template></ul>`, "item_2");
    const content = (html.content.querySelector("template") as HTMLTemplateElement).content;
    expect(content.firstElementChild!.localName).toBe(TAG);
  });

  it("makes no element under <select>, and says which component could not stand there", () => {
    const errors: string[] = [];
    const spy = vi.spyOn(console, "error").mockImplementation((message) => {
      errors.push(String(message));
    });
    const template = hosts(
      `<select><${TAG} ${site("opts_1")}></${TAG}><option>kept</option></select>` +
        `<select><template pp-for="o in list"><${TAG} ${site("opts_2")}></${TAG}></template></select>`,
      "opts_1",
      "opts_2",
    );
    spy.mockRestore();

    expect(template.content.querySelector(TAG)).toBeNull();
    expect(template.content.querySelector("select")!.innerHTML).toBe(`<option>kept</option>`);
    const content = (template.content.querySelector("template") as HTMLTemplateElement).content;
    expect(content.childNodes.length).toBe(0);
    expect(errors.length).toBe(2);
    expect(errors[0]).toContain(`Component <${TAG}> was not mounted`);
    expect(errors[0]).toContain("<select>");
    expect(errors[1]).toContain(`Component <${TAG}> was not mounted`);
  });
});

describe("parsing markup that holds a component's element in a table", () => {
  const parse = (html: string): HTMLTemplateElement => {
    const template = document.createElement("template");
    stage(template.content, html);
    return template;
  };
  const WRAP = `<${TAG} style="display: contents;" ${site("cells_1")}>`;
  const END = `</${TAG}>`;

  it("keeps a wrapper inside the <tr> it was serialized in", () => {
    const html = `<table><tbody><tr id="r">${WRAP}<td>a</td><td>b</td>${END}</tr></tbody></table>`;
    const template = parse(html);

    const row = template.content.querySelector("#r")!;
    const wrapper = row.firstElementChild!;
    expect(wrapper.tagName.toLowerCase()).toBe(TAG);
    expect(componentIdOf(wrapper)).toBe("cells_1");
    expect((wrapper as HTMLElement).style.display).toBe("contents");
    expect(wrapper.querySelectorAll(":scope > td").length).toBe(2);
    // The round trip is exact, so byte-equality caches keep holding.
    expect(markupOf(template.content)).toBe(html);
  });

  it("keeps nested wrappers, through a loop template, where they were", () => {
    const html =
      `<table><tbody><template pp-for="r in rows">` +
      `<${TAG} ${site("rows_1")}><tr>${WRAP}<td>a</td>${END}</tr></${TAG}>` +
      `</template></tbody></table>`;
    const template = parse(html);

    expect(markupOf(template.content)).toBe(html);
    const loop = template.content.querySelector("template") as HTMLTemplateElement;
    expect(loop.content.querySelector(`${TAG} > tr > ${TAG} > td`)).toBeTruthy();
    expect(template.content.querySelector("template[pp-carrier]")).toBeNull();
  });

  it("rewrites tags only: the name in an attribute value or a script is data", () => {
    const html =
      `<table><tbody><tr title="<${TAG} x>" data-end="${END}">${WRAP}<td>a</td>${END}</tr></tbody></table>` +
      `<script type="application/json">"<${TAG} y>${END}"</script>`;
    const template = parse(html);

    const row = template.content.querySelector("tr")!;
    expect(row.getAttribute("title")).toBe(`<${TAG} x>`);
    expect(row.getAttribute("data-end")).toBe(END);
    expect(template.content.querySelector("script")!.textContent).toBe(
      `"<${TAG} y>${END}"`,
    );
    expect(row.querySelector(`${TAG} > td`)).toBeTruthy();
  });

  it("parses a table wrapper beside an SVG pp-for, whose template has no content", () => {
    const html =
      `<table><tbody><tr>${WRAP}<td>a</td>${END}</tr></tbody></table>` +
      `<svg><template pp-for="p in points"><circle r="1"></circle></template></svg>`;
    const template = parse(html);

    expect(template.content.querySelector(`tr > ${TAG} > td`)).toBeTruthy();
    expect(template.content.querySelector("svg circle")).toBeTruthy();
    expect(markupOf(template.content)).toBe(html);
  });

  it("parses markup with no table in it natively", () => {
    const html = `<ul>${WRAP}<li>a</li>${END}</ul>`;
    expect(markupOf(parse(html).content)).toBe(html);
  });
});
