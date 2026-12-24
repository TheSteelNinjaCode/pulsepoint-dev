import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { buildTree, MarkupError, writtenNameOf } from "../MarkupTree.js";
import { copyTree, markOf, placeComment, placeOf, setMark } from "../TagMarks.js";
import { compareTrees, describeTree, firstDifference } from "./fixtures/tree-compare.js";

const expectSameAsParser = (markup: string) => {
  const result = compareTrees(markup);
  if (result.kind === "different") throw new Error(firstDifference(result.built, result.parsed));
  expect(result).toEqual({ kind: "same" });
};

describe("the tree builder makes the parser's tree where the parser keeps markup in place", () => {
  it.each([
    ["text and elements", `<div class="a"><span>x</span> y</div>`],
    ["character references", `<p title="&amp;&lt;&#65;&#x42;&copy=1&notit;">&amp; &lt; &copy &notit; &#128; &#0; &#xD800;</p>`],
    ["a legacy reference in text", `<p>&ampx &lt3 &AMP;</p>`],
    ["attribute forms", `<input value=plain disabled data-x = 'q"uote' title="a'b" x=a/>`],
    ["duplicate attributes", `<b id="1" id="2" ID="3"></b>`],
    ["upper case", `<DIV CLASS="x"><SPAN>y</SPAN></DIV>`],
    ["void elements", `<p>a<br>b<img src="x"><input></p><hr><wbr>`],
    ["an hr closes a p", `<p>a<hr>b`],
    ["a self-closing non-void tag stays open", `<div><span />text</div>`],
    ["a form's end tag leaves open what stands open inside it", `<div><form><slot /><button>go</button>\n</form>\n</div><p>after</p>`],
    ["a form's end tag after an open element and an implied end", `<section><form><div>a<p>b</form>c</section>d`],
    ["a form closed where it is the open element", `<form><input name="a"></form>\n<p>after</p>`],
    ["implied ends of p", `<p>one<p>two<div>three</div><p>four`],
    ["implied ends of li", `<ul><li>a<li>b<li><div>c</div></ul>`],
    ["implied ends of dt and dd", `<dl><dt>a<dd>b<dt>c</dl>`],
    ["implied ends of options", `<select><option>a<option>b<optgroup label="g"><option>c</select>`],
    ["the implied tbody", `<table><tr><td>a<td>b<tr><th>c</table>`],
    ["the implied colgroup", `<table><col span="2"><tbody><tr><td>x</td></tr></tbody></table>`],
    ["table sections", `<table><caption>c</caption><thead><tr><th>h</thead><tbody><tr><td>b</tbody><tfoot><tr><td>f</table>`],
    ["white space in a table", `<table>\n  <tr>\n    <td>x</td>\n  </tr>\n</table>`],
    ["cells close cells", `<table><tr><td><div>a<td>b</table>`],
    ["rows at the top", `<tr><td>a</td></tr><tr><td>b</td></tr>`],
    ["cells at the top", `<td>a</td><td>b</td>`],
    ["an option at the top", `<option value="1">a</option><option>b`],
    ["templates", `<template><tr><td>x</td></tr></template><template><p>a<p>b</template>`],
    ["a loop template", `<ul><template pp-for="x in xs"><li key="{x}">{x}</li></template></ul>`],
    ["raw text", `<script>if (a < b && c > d) { x = "</div>"; }</script><style>a > b { c: "&amp;" }</style>`],
    ["escapable raw text", `<textarea>\n&amp; <b>x</b></textarea><title>&lt;t&gt;</title>`],
    ["a newline after pre", `<pre>\nx\n</pre><pre>y</pre>`],
    ["comments", `<!-- a --><!----><!--><!---><div><!-- b --!></div><!-- c`],
    ["bogus comments", `<!x y><?php z ?></ 1>`],
    ["a < that starts nothing", `<p>{n < 1 ? "a" : "b"} a<-b <1 <</p>`],
    ["CRLF", `<p>\r\na\rb\r\n</p>`],
    ["svg", `<svg viewBox="0 0 10 10" xmlns:xlink="http://www.w3.org/1999/xlink"><clipPath id="c"/><linearGradient gradientUnits="x"></linearGradient><use xlink:href="#c"/><path d="M0 0"/><foreignObject><div>html</div></foreignObject><title>t</title></svg>`],
    ["svg style and script are markup", `<svg><style>a{}</style><script>x</script></svg>`],
    ["CDATA in svg", `<svg><text><![CDATA[a<b]]></text></svg>`],
    ["math", `<math definitionURL="u"><mi>x</mi><mtext><b>t</b></mtext><annotation-xml encoding="text/html"><div>d</div></annotation-xml></math>`],
    ["a component file", `<!-- import Card from "@/components/Card.html" -->\n<section>\n  <x-card title="{t}" onpick="pick(event)">\n    <h3>{title}</h3>\n    <slot />\n  </x-card>\n  <script>\n    const t = "a";\n  </script>\n</section>`],
    ["names the DOM refuses but the parser takes", `<span {...rest} @click="x" =odd></span>`],
    ["a formatting element closed in its own cell", `<table><tr><td><b>x</td><td>y</td></tr></table>`],
    ["a formatting element closed by its end tag", `<p><b>x <i>y</i></b> z</p>`],
    ["a formatting element left open to the end", `<div><b>x`],
    ["an end tag that closes nothing is ignored", `<div>a</span></div></b>`],
    ["a formatting element closed early, then its end tag", `<div><b>x</div></b>y`],
    ["nested lists", `<ul><li>a<ul><li>b</ul><li>c</ul>`],
    ["headings", `<h1>a</h2><h3>b</h3>`],
  ])("%s", (_name, markup) => expectSameAsParser(markup));
});

describe("the tree builder refuses what the parser would rebuild", () => {
  it.each([
    ["a formatting element reopened", `<div><b>x</div>y`],
    ["a formatting element reopened by white space", `<ul><li><a href="x">a</li>\n<li>b</li></ul>`],
    ["misnested formatting", `<b>x<div>y</b>z</div>`],
    ["an a inside an a", `<a href="1">x<a href="2">y</a></a>`],
    ["</p> with no p", `<div></p></div>`],
    ["</br>", `<div></br></div>`],
    ["an HTML element inside svg", `<svg><div>x</div></svg>`],
    ["a document's own tags", `<html><body>x</body></html>`],
    ["a doctype", `<!DOCTYPE html><p>x</p>`],
    ["an unclosed tag", `<div class="x"`],
    ["a select in a select", `<select><select></select></select>`],
    ["a heading in a heading", `<h1>a<h2>b</h2></h1>`],
    ["text in a table", `<table>x<tr><td>y</td></tr></table>`],
    ["an element of the author's in a table", `<table><div>x</div><tr><td>y</td></tr></table>`],
    ["another library's element in a tbody", `<table><tbody><my-row></my-row></tbody></table>`],
    ["an element of the author's in a select", `<select><span>a</span></select>`],
    ["a cell in a plain element", `<div><td>x</td></div>`],
  ])("%s", (_name, markup) => {
    expect(compareTrees(markup).kind).toBe("refused");
    expect(() => buildTree(markup)).toThrow(MarkupError);
  });
});

describe("the tree builder places as written what the parser would move", () => {
  it.each([
    ["a component's tag in a tbody", `<table><tbody><x-rows><tr><td>a</td></tr></x-rows></tbody></table>`, [
      "<table>", "  <tbody>", "    <x-rows>", "      <tr>", "        <td>", '          "a"',
    ]],
    ["a component's tag in a row", `<table><tr><x-cell></x-cell></tr></table>`, [
      "<table>", "  <tbody>", "    <tr>", "      <x-cell>",
    ]],
    ["rows and cells inside a tag of ours", `<table><tbody><tr><x-cells><td>a</td></x-cells></tr></tbody></table>`, [
      "<table>", "  <tbody>", "    <tr>", "      <x-cells>", "        <td>", '          "a"',
    ]],
    ["a slot in a table", `<table><tbody><slot row="{r}"></slot></tbody></table>`, [
      "<table>", "  <tbody>", '    <slot row="{r}">',
    ]],
    ["a component's tag in a select", `<select><x-options><option>a</option></x-options></select>`, [
      "<select>", "  <x-options>", "    <option>", '      "a"',
    ]],
  ])("%s", (_name, markup, tree) => {
    const built = buildTree(markup);
    expect(built.displaced).toBe(true);
    expect(describeTree(built.fragment)).toEqual(tree);
  });
});

it("keeps the name each tag was written with", () => {
  const { fragment } = buildTree(`<ThemeContext.Provider value="{v}"><svg><clipPath/></svg></ThemeContext.Provider>`);
  const provider = fragment.firstElementChild!;
  expect(provider.localName).toBe("themecontext.provider");
  expect(writtenNameOf(provider)).toBe("ThemeContext.Provider");
  expect(writtenNameOf(provider.querySelector("clipPath")!)).toBe("clipPath");
});

it("keeps the name each tag was written with through a copy", () => {
  const { fragment } = buildTree(`<template><ThemeContext.Provider value="{v}"><b>x</b></ThemeContext.Provider></template>`);
  const copy = copyTree(fragment);
  const provider = (copy.firstElementChild as HTMLTemplateElement).content.firstElementChild!;
  expect(writtenNameOf(provider)).toBe("ThemeContext.Provider");
});

it("makes a script as a copy of one the parser made", () => {
  const { fragment } = buildTree(`<div><script>window.__ran = true</script></div>`);
  const script = fragment.querySelector("script")!;
  expect(script.textContent).toBe("window.__ran = true");
  expect(script.ownerDocument).not.toBe(document);
});

describe("every .html file of the project", () => {
  const root = path.resolve("src");
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const file = path.join(dir, name);
      if (statSync(file).isDirectory()) walk(file);
      else if (name.endsWith(".html")) files.push(file);
    }
  };
  walk(root);

  it.each(files.map((file) => [path.relative(root, file).replace(/\\/g, "/"), file]))("%s", (_name, file) => {
    const result = compareTrees(readFileSync(file, "utf8"));
    if (result.kind === "different") throw new Error(firstDifference(result.built, result.parsed));
    if (result.kind === "refused") throw new Error(result.message);
    expect(["same", "displaced"]).toContain(result.kind);
  });
});

describe("the runtime's mark", () => {
  it("is never taken from markup: what is written there is an attribute like any other", () => {
    const { fragment } = buildTree(`<ul><x-row pp-props="row_1 {__pp_tag('n', 1)}"><b>x</b></x-row></ul>`);
    const row = fragment.querySelector("x-row")!;
    expect(markOf(row)).toBeNull();
    expect(row.getAttribute("pp-props")).toBe("row_1 {__pp_tag('n', 1)}");
  });

  it("is held on the element it is set on, and kept by a copy", () => {
    const { fragment } = buildTree(`<ul><x-row><b>x</b></x-row></ul>`);
    setMark(fragment.querySelector("x-row")!, "row_1 ");
    const copy = copyTree(fragment);
    expect(markOf(copy.querySelector("x-row")!)).toBe("row_1 ");
    expect(copy.querySelector("x-row")!.hasAttribute("pp-props")).toBe(false);
  });

  it("holds a place of children on a comment that says nothing, and no comment written in markup is one", () => {
    const { fragment } = buildTree(`<div><!--given--><!-- a note --></div>`);
    for (const comment of Array.from(fragment.firstChild!.childNodes)) expect(placeOf(comment)).toBeNull();
    const place = placeComment("given");
    fragment.firstChild!.appendChild(place);
    expect(place.data).toBe("");
    const copy = copyTree(fragment);
    expect(placeOf(copy.firstChild!.lastChild!)).toBe("given");
  });
});
