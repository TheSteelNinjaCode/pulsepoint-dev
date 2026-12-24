import { stateOf } from "./ComponentBoundary.js";
import { isDateLikeInput, supportsTextSelection } from "./FormControlPolicy.js";

export type FocusSnapshot = {
  element: HTMLElement | null;
  index: number;
  selectionStart: number | null;
  selectionEnd: number | null;
  /** The selection in a focused `contenteditable`, as text offsets. */
  editable?: { start: number; end: number };
} | null;

/** The editing host around `element`: the nearest `contenteditable` that is not `false`. */
function editingHost(element: Element): HTMLElement | null {
  return element.closest<HTMLElement>(
    '[contenteditable]:not([contenteditable="false"])',
  );
}

/** Text offset of a DOM position inside `host`, counting text nodes in order. */
function textOffset(host: Node, node: Node, offset: number): number {
  if (node.nodeType !== Node.TEXT_NODE) {
    // A position between children: the text before child `offset`.
    let total = 0;
    for (let index = 0; index < offset && index < node.childNodes.length; index++) {
      total += node.childNodes[index].textContent?.length ?? 0;
    }
    return textBefore(host, node) + total;
  }
  return textBefore(host, node) + offset;
}

function textBefore(host: Node, target: Node): number {
  let total = 0;
  const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node === target || target.contains(node)) return total;
    if (target.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) {
      return total;
    }
    total += node.textContent?.length ?? 0;
  }
  return total;
}

/** The DOM position `offset` characters into `host`'s text. */
function positionAt(host: Node, offset: number): [Node, number] {
  const walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
  let last: Node | null = null;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const length = node.textContent?.length ?? 0;
    if (offset <= length) return [node, offset];
    offset -= length;
    last = node;
  }
  return last ? [last, last.textContent?.length ?? 0] : [host, host.childNodes.length];
}

export class FocusManager {
  constructor(private readonly getRoot: () => HTMLElement | SVGElement) {}

  save(managedInputs: HTMLElement[]): FocusSnapshot {
    const activeEl = document.activeElement as HTMLElement;
    if (!activeEl) return null;

    if (!this.getRoot().contains(activeEl)) return null;

    const inputs = managedInputs;
    const index = inputs.indexOf(activeEl);
    if (index === -1) {
      // A focused `contenteditable` is not a form control, but a binding
      // inside it replaces text the caret sits in. Its selection is kept as
      // text offsets, which survive the text nodes being rewritten.
      const host = editingHost(activeEl);
      const selection = host ? document.getSelection() : null;
      if (!host || !selection || selection.rangeCount === 0) return null;
      const range = selection.getRangeAt(0);
      if (!host.contains(range.startContainer)) return null;
      return {
        element: host,
        index: -1,
        selectionStart: null,
        selectionEnd: null,
        editable: {
          start: textOffset(host, range.startContainer, range.startOffset),
          end: textOffset(host, range.endContainer, range.endOffset),
        },
      };
    }

    const selectionState = this.getTextSelectionState(activeEl);

    return {
      element: activeEl,
      index,
      selectionStart: selectionState.selectionStart,
      selectionEnd: selectionState.selectionEnd,
    };
  }

  restore(snapshot: FocusSnapshot, managedInputs: HTMLElement[]): void {
    if (!snapshot) return;
    if (snapshot.editable) {
      this.restoreEditable(snapshot.element, snapshot.editable);
      return;
    }

    const candidate = snapshot.element;
    const root = this.getRoot();
    const isStillManaged =
      !!candidate &&
      candidate.isConnected &&
      root.contains(candidate);

    const target = isStillManaged
      ? candidate
      : managedInputs[snapshot.index];

    if (!target) return;

    const isAlreadyActive = target === document.activeElement;
    const targetState = stateOf(target);

    if (
      isAlreadyActive &&
      target instanceof HTMLInputElement &&
      isDateLikeInput(target)
    ) {
      return;
    }

    if (!isAlreadyActive) {
      target.focus();
    }

    if (
      snapshot.selectionStart !== null &&
      snapshot.selectionEnd !== null &&
      supportsTextSelection(target)
    ) {
      if (isAlreadyActive && targetState.preserveSelection) {
        delete targetState.preserveSelection;
        return;
      }

      if (
        isAlreadyActive &&
        target.selectionStart === snapshot.selectionStart &&
        target.selectionEnd === snapshot.selectionEnd
      ) {
        return;
      }

      try {
        target.setSelectionRange(snapshot.selectionStart, snapshot.selectionEnd);
      } catch (e) {
        console.warn("Could not restore cursor position", e);
      }
    }
  }

  private restoreEditable(
    host: HTMLElement | null,
    { start, end }: { start: number; end: number },
  ): void {
    if (!host?.isConnected) return;
    const selection = document.getSelection();
    if (!selection) return;
    if (selection.rangeCount > 0) {
      const current = selection.getRangeAt(0);
      if (
        host.contains(current.startContainer) &&
        textOffset(host, current.startContainer, current.startOffset) === start &&
        textOffset(host, current.endContainer, current.endOffset) === end
      ) {
        return;
      }
    }
    if (document.activeElement !== host) host.focus();
    try {
      const range = document.createRange();
      const [startNode, startOffset] = positionAt(host, start);
      const [endNode, endOffset] = positionAt(host, end);
      range.setStart(startNode, startOffset);
      range.setEnd(endNode, endOffset);
      selection.removeAllRanges();
      selection.addRange(range);
    } catch (e) {
      console.warn("Could not restore cursor position", e);
    }
  }

  private getTextSelectionState(element: HTMLElement): {
    selectionStart: number | null;
    selectionEnd: number | null;
  } {
    if (!supportsTextSelection(element)) {
      return {
        selectionStart: null,
        selectionEnd: null,
      };
    }

    try {
      return {
        selectionStart: element.selectionStart,
        selectionEnd: element.selectionEnd,
      };
    } catch {
      return {
        selectionStart: null,
        selectionEnd: null,
      };
    }
  }
}
