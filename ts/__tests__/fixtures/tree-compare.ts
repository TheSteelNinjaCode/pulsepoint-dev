import { buildTree, MarkupError } from "../../MarkupTree.js";

/**
 * Compares the tree `ts/MarkupTree.ts` builds from markup with the one the
 * HTML parser makes, node by node: namespace, name, every attribute in order
 * with its namespace, text, comments and `<template>` contents.
 */

const PREFIX: Record<string, string> = {
  "http://www.w3.org/1999/xhtml": "",
  "http://www.w3.org/2000/svg": "svg:",
  "http://www.w3.org/1998/Math/MathML": "math:",
};

/** One line per node, indented by depth. */
export function describeTree(root: Node, depth = 0, lines: string[] = []): string[] {
  const pad = "  ".repeat(depth);
  for (let node = root.firstChild; node !== null; node = node.nextSibling) {
    if (node.nodeType === 3) {
      lines.push(`${pad}${JSON.stringify((node as Text).data)}`);
    } else if (node.nodeType === 8) {
      lines.push(`${pad}<!--${JSON.stringify((node as Comment).data)}-->`);
    } else if (node instanceof Element) {
      const attrs = Array.from(node.attributes, (attr) => {
        const ns = attr.namespaceURI === null ? "" : `{${attr.namespaceURI}}`;
        return ` ${ns}${attr.name}=${JSON.stringify(attr.value)}`;
      }).join("");
      lines.push(`${pad}<${PREFIX[node.namespaceURI ?? ""] ?? `{${node.namespaceURI}}`}${node.localName}${attrs}>`);
      if (node instanceof HTMLTemplateElement) {
        lines.push(`${pad}  #content`);
        describeTree(node.content, depth + 2, lines);
      }
      describeTree(node, depth + 1, lines);
    }
  }
  return lines;
}

/** The parser's tree of `markup`, as a `<template>`'s contents. */
export function parsedTree(markup: string): DocumentFragment {
  const holder = document.createElement("template");
  holder.innerHTML = markup;
  return holder.content;
}

export type TreeComparison =
  | { kind: "same" }
  | { kind: "displaced" }
  | { kind: "refused"; message: string }
  | { kind: "different"; built: string[]; parsed: string[] };

let comparing = false;
/** Whether a build is this module's own, comparing a file with the parser, and not the runtime's. */
export const comparingTrees = (): boolean => comparing;

/** How the builder's tree of `markup` compares with the parser's. */
export function compareTrees(markup: string): TreeComparison {
  let built;
  comparing = true;
  try {
    built = buildTree(markup);
  } catch (error) {
    if (error instanceof MarkupError) return { kind: "refused", message: error.message };
    throw error;
  } finally {
    comparing = false;
  }
  if (built.displaced) return { kind: "displaced" };
  const builtLines = describeTree(built.fragment);
  const parsedLines = describeTree(parsedTree(markup));
  if (builtLines.join("\n") === parsedLines.join("\n")) return { kind: "same" };
  return { kind: "different", built: builtLines, parsed: parsedLines };
}

/** The first line where two descriptions part, with a few lines of each around it. */
export function firstDifference(built: string[], parsed: string[]): string {
  let at = 0;
  while (at < built.length && at < parsed.length && built[at] === parsed[at]) at++;
  const around = (lines: string[]) => lines.slice(Math.max(0, at - 3), at + 4).join("\n");
  return `at line ${at + 1}\n-- built:\n${around(built)}\n-- parsed:\n${around(parsed)}`;
}
