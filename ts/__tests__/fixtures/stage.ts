import { componentsMarkedIn, setBoundaryMarkup } from "../../ComponentBoundary.js";
import { TAG_RECORD } from "../../constants.js";
import { copyTree, markOf, placeOf, setMark, setPlace } from "../../TagMarks.js";
import { TemplateCompiler } from "../../TemplateCompiler.js";

/** The comments that stand for a place of children, as a suite writes them (see `PLACE` in TagMarks). */
const PLACE_DATA = /^(?:given|__PP_OWNED_[^>]*__|__PP_(?:PASS_TPL|SLOT)_\d+__)$/;

/**
 * `html` built, with what a suite writes for the runtime's marks (`site`,
 * a place comment) set on the nodes as the runtime's stages set them: no
 * markup carries a mark, and the builder takes none.
 */
function built(html: string): DocumentFragment {
  const holder = document.createElement("template");
  setBoundaryMarkup(holder, html);
  takeMarks(holder.content);
  return holder.content;
}

function takeMarks(root: ParentNode): void {
  for (let node = root.firstChild; node !== null; node = node.nextSibling) {
    if (node.nodeType === 8) {
      if (PLACE_DATA.test((node as Comment).data)) setPlace(node as Comment, (node as Comment).data);
      continue;
    }
    if (node.nodeType !== 1) continue;
    const element = node as Element;
    const mark = element.getAttribute(TAG_RECORD);
    if (mark !== null) {
      setMark(element, mark);
      element.removeAttribute(TAG_RECORD);
    }
    takeMarks(element instanceof HTMLTemplateElement ? element.content : element);
  }
}

/**
 * The markup of `root`'s children with each mark written as a suite writes
 * it (`site`) and each place as its comment: what a test reads a tree as.
 */
export function markupOf(root: ParentNode): string {
  const holder = document.createElement("template");
  for (let node = root.firstChild; node !== null; node = node.nextSibling) {
    const from = node;
    const copy = copyTree(node);
    holder.content.append(copy);
    writeMarks(from, copy);
  }
  return holder.innerHTML;
}

function writeMarks(from: Node, to: Node): void {
  if (from.nodeType === 8) {
    const place = placeOf(from);
    if (place !== null) (to as Comment).data = place;
    return;
  }
  if (from.nodeType === 1) {
    const mark = markOf(from as Element);
    if (mark !== null) (to as Element).setAttribute(TAG_RECORD, mark);
    if (from instanceof HTMLTemplateElement) writeMarks(from.content, (to as HTMLTemplateElement).content);
  }
  let source = from.firstChild;
  let target = to.firstChild;
  while (source !== null && target !== null) {
    writeMarks(source, target);
    source = source.nextSibling;
    target = target.nextSibling;
  }
}

/**
 * What a render writes on a component's element, for the unit suites of a
 * stage that take a render's markup as their input: the tag site the element
 * was written at, then the record of its props. No author writes it, and an
 * application test never does: it mounts `.html` files with `createAppHarness`.
 */
export const site = (id: string, record = ""): string => `${TAG_RECORD}="${id} ${record}"`;

/**
 * Puts a render's markup in `target` as the runtime builds it, so that the
 * marks `site` writes are held on the elements, as they are between a
 * render and the tree it becomes.
 */
export function stage(target: ParentNode, html: string): void {
  target.replaceChildren(built(html));
}

/** How many components' elements a render's markup holds. */
export function componentsIn(html: string): number {
  const holder = document.createElement("template");
  holder.content.append(built(html));
  const count = (root: ParentNode): number => {
    let found = componentsMarkedIn(root).length;
    for (const template of root.querySelectorAll("template")) found += count(template.content);
    return found;
  };
  return count(holder.content);
}

/**
 * The plan of a render's markup: its tree built as a definition is, then
 * planned. For the plan compiler's unit suites.
 */
export function planMarkup(
  markup: string,
  ...rest: Parameters<typeof TemplateCompiler.compileComponentBodyPlan> extends [unknown, ...infer R] ? R : never
): ReturnType<typeof TemplateCompiler.compileComponentBodyPlan> {
  return TemplateCompiler.compileComponentBodyPlan(built(markup), ...rest);
}
