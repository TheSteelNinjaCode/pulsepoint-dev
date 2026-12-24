/**
 * The children a tag passes, rendered as nodes where the component's
 * `<slot>` places them. They are markup of the file they are written in:
 * their bindings read that writer's scope, their handlers run in its script,
 * and a component's tag among them takes its props from it. The component
 * holding them makes them once, from a copy of what the tag's site keeps,
 * and afterwards writes only the values that changed. Nothing is built as a
 * string, and nothing stands in the page to say where they are.
 */
import {
  guardedValue,
  holdBindingReports,
  resolveExpression,
  stateChangeCount,
  swapBindingWriter,
  type ExpressionFunction,
} from "./ClientCode.js";
import { copyTree, placeOf, setPlace } from "./TagMarks.js";
import {
  claimChildren,
  prepareNativeTree,
  providerOf,
  removeBinding,
  setRowVariables,
  type ProviderRecord,
} from "./ComponentBoundary.js";
import { ownerFrom, ownerScope, type TreeNode } from "./ComponentTree.js";
import {
  applyRowValuePatch,
  planWrites,
  reportUnrendered,
  takeControlBindings,
  valueModesOf,
  writeTextRun,
  VALUE_CHILD,
  type PreparedRowPlan,
} from "./ValueWriters.js";
import {
  elementAt,
  handRecord,
  heldRun,
  loopsHoldRefs,
  NO_RECORD,
  NodeLoop,
  planOf,
  prepareLoop,
  readRefs,
  rowPrototype,
  takeRefs,
  takeWrittenProviders,
  holdProviderAtTop,
  writeProviders,
  type LoopHost,
  type NodeRef,
  type PreparedLoop,
  type RowChildren,
  type Tag,
  flatRows,
  isLoopTemplate,
  loopRows,
} from "./NodeLoops.js";
import type { OwnedChild } from "./ComponentTemplates.js";
import { TemplateCompiler, type PlannedProvider, type PlannedRef, type PlannedTag, type RowPlanSlot } from "./TemplateCompiler.js";
import { TAG_RECORD } from "./constants.js";
import { isNativeEventAttributeName, shallowEqual } from "./utils.js";

export type ChildrenPlan = {
  /** The children as the parser holds them, copied for each element that holds them. */
  holder: HTMLTemplateElement;
  values: ExpressionFunction[];
  /** The source of each value, which a report about it names. */
  sources: string[];
  slots: RowPlanSlot[];
  /** One plan per slot, to write it at its own element. */
  slotPlans: PreparedRowPlan[];
  /** What each value may be for the plan to write it. */
  modes: Uint8Array | undefined;
  /** The children are text alone, and it has bindings: the index of the slot that writes it. */
  text: number;
  loops: PreparedLoop[];
  /**
   * The names they read from the element that holds them, beside their
   * writer's scope: a variable of the row their tag is written in (`site` is
   * the tag's), or a value the `<slot>` placing them hands them (`site` is
   * `null`).
   */
  reads: Array<{ name: string; site: string | null }>;
  /** The tags among them whose record reads those names, so that they evaluate it themselves. */
  tags: Array<{ p: number[]; record: ExpressionFunction | null; row: boolean }>;
  hasEvents: boolean;
  /** A component's tag or a `key` stands among them, which a tree keeps as private state. */
  hasMarks: boolean;
  /** A component stands among them, or among the children they pass on. */
  holdsComponents: boolean;
  /** A context provider stands among them, or among the children they pass on. */
  holdsProviders: boolean;
  /** Rendering them again can do more than write values: rows come and go, a component is handed props. */
  structural: boolean;
  /**
   * Children of another writer they pass on, each at a place among them: the
   * mark of the place, and what goes there (`passThrough` on OwnedChild).
   */
  passes: Array<{ mark: string; child: OwnedChild }>;
  /** The context providers among them; see PlannedProvider. */
  providers: PlannedProvider[] | null;
  /** The refs written among them, which name variables of their writer; see PlannedRef. */
  refs: PlannedRef[];
};

const plans = new WeakMap<OwnedChild, ChildrenPlan | null>();
export type ChildFailure = { owner: string; reason: string; expression?: string };
const refusals = new WeakMap<OwnedChild, ChildFailure>();

export function childFailure(child: OwnedChild): ChildFailure {
  return refusals.get(child) ?? {
    owner: child.ownerId,
    reason: "children with no render plan: check the bindings and place the children in an HTML element",
  };
}


/** How `child` renders as nodes, or `null` when the renderer cannot write it. */
export function childrenPlan(child: OwnedChild): ChildrenPlan | null {
  let plan = plans.get(child);
  if (plan === undefined) plans.set(child, (plan = compileChildren(child)));
  return plan;
}

/** Whether a ref is written among them, in their rows, or among what they pass on. */
export function childrenHoldRefs(plan: ChildrenPlan): boolean {
  return (
    plan.refs.length > 0 ||
    loopsHoldRefs(plan.loops) ||
    plan.passes.some(({ child }) => {
      const passed = childrenPlan(child);
      return passed !== null && childrenHoldRefs(passed);
    })
  );
}

/** Where a writer's own `<slot>` stands among the children it passes on; see ComponentTemplates. */
const PASS_MARK = /^__PP_PASS_TPL_(\d+)__$/;
/** The same place, as the plan reads a place of children. */
const PASS_PLACE = (index: string) => `__PP_OWNED_PASS_${index}__`;
/** What the runtime's own glue is named, which no stage leaves among children. */
const RUNTIME_MARK = "__PP_";

/**
 * Whether a mark of the runtime's own is left among `root`'s nodes, which no
 * stage fills here: a place no plan reads, or `__PP_` in text or an
 * attribute. Template contents included.
 */
function holdsUnfilled(root: ParentNode): boolean {
  for (let node = root.firstChild; node !== null; node = node.nextSibling) {
    const place = placeOf(node);
    if (place !== null) {
      if (!place.startsWith("__PP_OWNED_PASS_")) return true;
    } else if (node.nodeType === 3 || node.nodeType === 8) {
      if ((node as CharacterData).data.includes(RUNTIME_MARK)) return true;
    } else if (node.nodeType === 1) {
      const element = node as Element;
      for (const attribute of Array.from(element.attributes)) {
        if (attribute.name.includes(RUNTIME_MARK) || attribute.value.includes(RUNTIME_MARK)) return true;
      }
      if (holdsUnfilled(element instanceof HTMLTemplateElement ? element.content : element)) return true;
    }
  }
  return false;
}

/** Whether `root` holds nothing but white space. */
const blank = (root: ParentNode): boolean =>
  Array.from(root.childNodes).every((node) => node.nodeType === 3 && (node as Text).data.trim() === "");

/** Whether an element under `root` carries a `key`, template contents included. */
function holdsKey(root: ParentNode): boolean {
  for (let element = root.firstElementChild; element !== null; element = element.nextElementSibling) {
    if (element.hasAttribute("key")) return true;
    if (holdsKey(element instanceof HTMLTemplateElement ? element.content : element)) return true;
  }
  return false;
}

/** Every place under `root`, template contents included. */
function placesUnder(root: Node, out: Comment[] = []): Comment[] {
  for (let node = root.firstChild; node !== null; node = node.nextSibling) {
    if (placeOf(node) !== null) out.push(node as Comment);
    else if (node.nodeType === 1) placesUnder(node instanceof HTMLTemplateElement ? node.content : node, out);
  }
  return out;
}

function compileChildren(child: OwnedChild): ChildrenPlan | null {
  // Made once: the plan is compiled from a copy of the holder's nodes.
  const holder = document.createElement("template");
  holder.content.append(copyTree(child.nodes));
  // What they pass on stands at a place of children, rendered by a run of
  // its own in its own writer's scope.
  const passes: ChildrenPlan["passes"] = [];
  if (child.passThrough !== undefined) {
    for (const at of placesUnder(holder.content)) {
      const key = placeOf(at)!;
      const index = PASS_MARK.exec(key)?.[1];
      const passed = index === undefined ? undefined : child.passThrough.get(key);
      if (passed === undefined) continue;
      setPlace(at, PASS_PLACE(index!));
      passes.push({ mark: PASS_PLACE(index!), child: passed });
    }
  }
  // The names they read from their holder are variables of the scope they
  // are evaluated in: the row's of the loop their tag is written in, then
  // the values the `<slot>` placing them hands them, which win.
  const reads: ChildrenPlan["reads"] = [
    ...(child.row?.names ?? []).map((name) => ({ name, site: child.row!.site })),
    ...(child.lets ?? []).map((name) => ({ name, site: null })),
  ];
  if (holdsUnfilled(holder.content)) return null;

  if (blank(holder.content)) {
    // White space, or nothing: placed as written.
    return {
      holder, values: [], sources: [], slots: [], slotPlans: [], modes: undefined, text: -1, loops: [], reads: [], tags: [],
      hasEvents: false, hasMarks: false, holdsComponents: false, holdsProviders: false, structural: false, passes: [], providers: null,
      refs: [],
    };
  }

  // A tag among children that read such names takes its record from them.
  const writtenTags: PlannedTag[] | null = reads.length > 0 ? [] : null;
  const compiled = TemplateCompiler.compileComponentBodyPlan(
    copyTree(holder.content),
    true,
    writtenTags,
    passes.length > 0,
  );
  if (compiled === null) {
    if (TemplateCompiler.refusal) refusals.set(child, {
      owner: child.ownerId, reason: TemplateCompiler.refusal, expression: TemplateCompiler.refusedExpression,
    });
    return null;
  }
  const tags: ChildrenPlan["tags"] = [];
  for (const tag of writtenTags ?? []) {
    const record = tag.code === null ? null : resolveExpression(tag.code);
    if (tag.code !== null && record === null) return null;
    tags.push({ p: tag.p, record, row: tag.row === 1 });
  }
  const { slots, loops: writtenLoops, events, boundaries, providers, refs } = compiled.descriptor;

  const values: ExpressionFunction[] = [];
  for (const source of compiled.exprs) {
    const fn = resolveExpression(guardedValue(source));
    if (fn === null) {
      refusals.set(child, { owner: child.ownerId, expression: source,
        reason: `an unregistered binding {${source}}: rebuild the client registry and reload the page` });
      return null;
    }
    values.push(fn);
  }
  const loops: PreparedLoop[] = [];
  for (const loop of writtenLoops ?? []) {
    const prepared = prepareLoop(loop);
    if (prepared === null) return null;
    loops.push(prepared);
  }

  // What they pass on is held where they are: a component or a provider
  // among it is one the element holding them has to mount and keep.
  const passed = passes.map((pass) => childrenPlan(pass.child));
  const holdsComponents =
    boundaries === 1 || loops.some((loop) => loop.tags.length > 0) || passed.some((plan) => plan?.holdsComponents === true);
  return {
    holder,
    values,
    sources: compiled.exprs,
    slots,
    slotPlans: slots.map((slot) => planOf([{ ...slot, p: [] }], values.length).plan),
    modes: valueModesOf(slots, values.length),
    text: slots.findIndex((slot) => slot.kind === "text" && slot.p.length === 0),
    loops,
    reads,
    tags,
    hasEvents: events === 1 || loops.some((loop) => loop.hasEvents),
    hasMarks: boundaries === 1 || holdsKey(holder.content),
    holdsComponents,
    holdsProviders: providers !== undefined || passed.some((plan) => plan?.holdsProviders === true),
    // What a provider captures is its writer's until the writer renders
    // again, so they are evaluated again whenever their holder renders.
    structural:
      holdsComponents || loops.length > 0 || providers !== undefined || passed.some((plan) => plan?.structural === true),
    passes,
    providers: providers ?? null,
    refs: refs ?? [],
  };
}

/** One run of children in one element that holds them. */
export class NodeRun {
  failure?: ChildFailure;
  /** The writer's scope these children were last rendered from. */
  scope: Record<string, any> | null = null;
  private last: any[] | null = null;
  /** Each slot's element, or for a run of text its Text node. */
  private targets: Node[] = [];
  /** The node of text-only children, and the element their text is worked out in. */
  private textNode: Text | null = null;
  private scratch: Element | null = null;
  private loops: NodeLoop[] = [];
  private host: (LoopHost & { scope: Record<string, any>; rowBase: Record<string, any> | null }) | null = null;
  /** The component holding them. */
  private holder: TreeNode | null = null;
  /** What they read from their holder, and the scope they are evaluated in: their writer's, with those names. */
  private vars: Record<string, any> | null = null;
  /** The state change in which a binding among them last reported failing. */
  private reportedAt = -1;
  private full: Record<string, any> | null = null;
  /** The elements that read those names: the ones carrying a handler, and the tags. */
  private scoped: Element[] = [];
  private followed = false;
  private tags: Tag[] = [];
  /** The children of other writers they pass on, each a run of its own. */
  private passed: NodeRun[] = [];
  /** Those passed on inside a row of a loop among them: one run per row. */
  private rowPassed = new Set<NodeRun>();
  /** Set by a render that made or removed a row. */
  structural = false;
  rowsChanged = false;
  /** The provider they are placed at the top of: a loop at their top puts its rows in it. */
  provider: ProviderRecord | null = null;
  /** Their own providers, kept as long as they are. */
  private providers: ProviderRecord[] | null = null;
  /** The refs written among them, on their own elements. */
  private refs: NodeRef[] = [];

  constructor(
    readonly child: OwnedChild,
    readonly plan: ChildrenPlan,
    /** The instance that wrote them. */
    /** The component that wrote them. */
    readonly writerNode: TreeNode,
  ) {}

  /** Their writer's id, for messages and the records on their nodes. */
  get writer(): string {
    return this.writerNode.id;
  }

  /**
   * Makes the nodes from `scope`, apart from the page: what `place` then
   * puts where the `<slot>` stood. `null` when these children cannot be
   * written as nodes from this scope; nothing was changed then.
   */
  build(scope: Record<string, any>, holder: TreeNode, parent: Node | (() => Node)): DocumentFragment | null {
    const { plan } = this;
    this.holder = holder;
    const values = this.evaluate(scope);
    if (values === null) return null;

    const document = plan.holder.ownerDocument;
    const root = document.createElement("div");
    root.appendChild(copyTree(plan.holder.content));
    // Their providers first: the paths were counted without them.
    if (plan.providers !== null) {
      this.providers = takeWrittenProviders([root], plan.providers, values, this.provider);
      if (this.providers === null) return null;
    }

    const targets: Node[] = [];
    for (const slot of plan.slots) {
      const element = elementAt(root, slot.p);
      if (element === null) return null;
      if (slot.kind !== "run") {
        targets.push(element);
        continue;
      }
      const run = heldRun(element, slot);
      if (run === null) return null;
      targets.push(run);
    }
    const templates: Element[] = [];
    for (const loop of plan.loops) {
      const template = elementAt(root, loop.path);
      if (!isLoopTemplate(template) || loopRows(template).firstElementChild === null) return null;
      templates.push(template);
    }
    const tagElements: Element[] = [];
    for (const tag of plan.tags) {
      const element = elementAt(root, tag.p);
      if (element === null) return null;
      tagElements.push(element);
    }

    if (plan.refs.length > 0) {
      const refs = takeRefs(root, plan.refs, this.writer);
      if (refs === null) return null;
      this.refs = refs;
    }

    if (plan.text >= 0) {
      this.scratch = document.createElement("div");
      this.textNode = document.createTextNode("");
      root.replaceChildren(this.textNode);
    }
    this.targets = targets;
    if (!this.write(values, null)) return null;
    if (this.refs.length > 0) readRefs(this.refs, this.full ?? scope);

    // Their handlers, refs and tags are their writer's, said on the nodes.
    claimChildren(root, this.writerNode);
    if (plan.hasMarks) prepareNativeTree(root, holder);

    if (plan.reads.length > 0) {
      this.tags = tagElements.map((el) => {
        // These children evaluate the record; the element carries no code for it.
        removeBinding(el, TAG_RECORD);
        return { el, record: null, callbacks: null };
      });
      this.scoped = tagElements.filter((_, index) => plan.tags[index].row);
      this.followed = this.scoped.length > 0;
      if (plan.hasEvents) {
        for (const element of root.querySelectorAll("*")) {
          for (const name of element.getAttributeNames()) {
            if (isNativeEventAttributeName(name, element)) {
              this.scoped.push(element);
              break;
            }
          }
        }
      }
      for (const element of this.scoped) setRowVariables(element, this.vars!);
      this.handRecords(null);
    }

    // What they pass on, each rendered in its own writer's scope: found
    // after the paths above were read, since it adds to what they counted.
    if (plan.passes.length > 0) {
      const places = new Map<string, Comment>();
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_COMMENT);
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        const place = placeOf(node);
        if (place !== null) places.set(place, node as Comment);
      }
      for (const { mark, child } of plan.passes) {
        const at = places.get(mark);
        const writer = ownerFrom(this.writerNode, child.ownerId);
        const written = writer === null || writer.destroyed ? undefined : writer.latestScope;
        const passedPlan = childrenPlan(child);
        if (passedPlan === null) {
          this.failure = childFailure(child);
          return null;
        }
        // A place in a row of a loop among them: each row makes its own copy (`placedInRow`).
        if (at === undefined) continue;
        if (writer === null || written === undefined) {
          this.failure = { owner: child.ownerId,
            reason: "forwarded children whose writer is unavailable: keep the component that supplies them mounted" };
          return null;
        }
        const run = new NodeRun(child, passedPlan, writer);
        // Passed on at the top of a provider written among these children: they stand in it.
        run.provider = providerOf(at);
        const nodes = run.build(written, holder, at.parentNode === root ? parent : at.parentNode!);
        if (nodes === null) {
          this.failure = run.failure;
          return null;
        }
        if (run.provider !== null) holdProviderAtTop(Array.from(nodes.childNodes), run.provider);
        at.replaceWith(nodes);
        this.passed.push(run);
      }
    }

    this.loops = templates.map((template, index) => {
      const loop = plan.loops[index];
      const anchor = document.createTextNode("");
      const rows = new NodeLoop(
        loop,
        template.parentNode === root ? parent : template.parentNode!,
        anchor,
        rowPrototype(flatRows(template), loop)!,
        template.parentNode === root ? this.provider : null,
      );
      template.replaceWith(anchor);
      return rows;
    });

    this.scope = scope;
    this.last = values;
    const nodes = document.createDocumentFragment();
    nodes.append(...Array.from(root.childNodes));
    return nodes;
  }

  /** Whether a handler stands among them, or among what they pass on. */
  hasEvents(): boolean {
    return this.plan.hasEvents || this.passed.some((run) => run.hasEvents());
  }

  /** Every writer of what they hold: theirs, and those of what they pass on. */
  writers(): TreeNode[] {
    const out = [this.writerNode];
    const add = (from: TreeNode, child: OwnedChild): void => {
      for (const passed of child.passThrough?.values() ?? []) {
        const writer = ownerFrom(from, passed.ownerId);
        if (writer === null) continue;
        out.push(writer);
        add(writer, passed);
      }
    };
    add(this.writerNode, this.child);
    return out;
  }

  /**
   * The children passed on at `mark` for one row of a loop among these: a
   * copy of them that row holds, rendered in their own writer's scope.
   */
  private placedInRow(mark: string, parent: Node): RowChildren | null {
    const child = this.plan.passes.find((pass) => pass.mark === mark)?.child;
    const holder = this.holder;
    if (child === undefined || holder === null) return null;
    const writer = ownerFrom(this.writerNode, child.ownerId);
    const written = writer === null || writer.destroyed ? undefined : writer.latestScope;
    const plan = childrenPlan(child);
    if (plan === null || writer === null || written === undefined) {
      this.failure = plan === null ? childFailure(child) : { owner: child.ownerId,
        reason: "forwarded children whose writer is unavailable: keep the component that supplies them mounted" };
      return null;
    }
    const run = new NodeRun(child, plan, writer);
    const nodes = run.build(written, holder, parent);
    if (nodes === null) {
      this.failure = run.failure ?? childFailure(child);
      return null;
    }
    const rows = this.rowPassed;
    rows.add(run);
    const from = this.writerNode;
    return {
      nodes,
      hasEvents: run.hasEvents(),
      collectRefs(out: NodeRef[]): void {
        run.collectRefs(out);
      },
      render(host: LoopHost, first: boolean): boolean {
        if (first) return run.renderLoops(host);
        const now = ownerScope(from, child.ownerId);
        return now !== undefined && run.update(now, host);
      },
      get structural() {
        return run.structural;
      },
      get rowsChanged() {
        return run.rowsChanged;
      },
      release() {
        run.release();
        rows.delete(run);
      },
    };
  }

  /** Renders the rows of the loops among them, once the nodes stand in the page. */
  renderLoops(base: LoopHost): boolean {
    for (const run of this.passed) {
      if (!run.renderLoops(base)) return false;
    }
    if (this.loops.length === 0) return true;
    const host = (this.host ??= {
      ...base,
      writer: this.writer,
      writerNode: this.writerNode,
      scope: this.scope!,
      rowBase: null,
      placedChildren: (mark: string, parent: Node) => this.placedInRow(mark, parent),
    });
    host.scope = this.full ?? this.scope!;
    host.rowBase = this.vars;
    this.structural = false;
    this.rowsChanged = false;
    // A binding in their rows that fails names their writer.
    const previousWriter = swapBindingWriter(this.writer);
    try {
      for (const loop of this.loops) {
        if (!loop.render(host)) return false;
        this.structural ||= loop.structural;
        this.rowsChanged ||= loop.rowsChanged;
      }
    } finally {
      swapBindingWriter(previousWriter);
    }
    return true;
  }

  /** Adds the refs written among them, and among what they pass on and their rows, to `out`. */
  collectRefs(out: NodeRef[]): void {
    for (const ref of this.refs) out.push(ref);
    for (const loop of this.loops) loop.collectRefs(out);
    for (const run of this.passed) run.collectRefs(out);
  }

  /** Renders them again from `scope`. `false` when that cannot be written as nodes. */
  update(scope: Record<string, any>, base: LoopHost): boolean {
    this.structural = false;
    this.rowsChanged = false;
    if (!this.updatePassed(base)) return false;
    // What they read from their holder is not their writer's to announce.
    if (scope === this.scope && this.plan.reads.length === 0) return true;
    const before = this.vars;
    const values = this.evaluate(scope);
    if (values === null || !this.write(values, this.last)) return false;
    if (this.providers !== null) writeProviders(this.providers, this.plan.providers!, values);
    if (this.refs.length > 0) readRefs(this.refs, this.full ?? scope);
    this.scope = scope;
    this.last = values;
    if (this.vars !== before) {
      for (const element of this.scoped) setRowVariables(element, this.vars!);
      if (this.followed) this.rowsChanged = true;
    }
    this.handRecords(base);
    if (!this.renderLoops(base)) return false;
    return true;
  }

  /** Renders again what they pass on, each from its own writer's scope now. */
  private updatePassed(base: LoopHost): boolean {
    for (const run of this.passed) {
      const scope = ownerScope(this.writerNode, run.child.ownerId);
      if (scope === undefined || !run.update(scope, base)) {
        this.failure = run.failure;
        return false;
      }
      this.structural ||= run.structural;
      this.rowsChanged ||= run.rowsChanged;
    }
    // Those in rows follow their own writer too, also when these children's
    // writer did not render and so their loops do not.
    for (const run of this.rowPassed) {
      const scope = ownerScope(this.writerNode, run.child.ownerId);
      if (scope === undefined || !run.update(scope, this.host ?? base)) {
        this.failure = run.failure;
        return false;
      }
      this.structural ||= run.structural;
      this.rowsChanged ||= run.rowsChanged;
    }
    return true;
  }

  /** Hands each tag among them its record; one that says something new is told, once its component is mounted. */
  private handRecords(base: LoopHost | null): void {
    const scope = this.full;
    if (scope === null) return;
    for (let index = 0; index < this.tags.length; index++) {
      const record = this.plan.tags[index].record;
      if (!handRecord(this.tags[index], record === null ? NO_RECORD : record(scope))) continue;
      if (base !== null && !base.refreshTag(this.tags[index].el)) this.structural = true;
    }
  }

  /**
   * Whether rendering them from `scope` would leave them as they are: then
   * the component holding them has nothing to do, and `scope` is what they
   * were rendered from.
   */
  rendersTheSame(scope: Record<string, any>): boolean {
    for (const run of this.passed) {
      const written = ownerScope(this.writerNode, run.child.ownerId);
      if (written === undefined || !run.rendersTheSame(written)) return false;
    }
    for (const run of this.rowPassed) {
      const written = ownerScope(this.writerNode, run.child.ownerId);
      if (written === undefined || !run.rendersTheSame(written)) return false;
    }
    if (scope === this.scope && this.plan.reads.length === 0) return true;
    if (this.plan.structural || this.last === null) return false;
    const before = this.vars;
    const values = this.evaluate(scope);
    // A handler among them may read a name no binding shows.
    if (values === null || this.vars !== before) return false;
    for (let index = 0; index < values.length; index++) {
      if (!Object.is(values[index], this.last[index])) return false;
    }
    this.scope = scope;
    return true;
  }

  /** Lets go of the rows: what stands in the page is another renderer's from here on. */
  release(): void {
    for (const loop of this.loops) loop.release();
    for (const run of this.passed) run.release();
    this.rowPassed.clear();
  }

  /** The names they read from their holder, as it holds them now; the same object while they say the same. */
  private read(): Record<string, any> {
    const holder = this.holder;
    const vars: Record<string, any> = {};
    for (const { name, site } of this.plan.reads) {
      const instance = (site === null ? holder : ownerFrom(holder, site)) as
        | { props?: Record<string, any>; rowValues?: Record<string, any> | null }
        | null;
      vars[name] = site === null ? instance?.props?.[name] : instance?.rowValues?.[name];
    }
    return this.vars !== null && shallowEqual(this.vars, vars) ? this.vars : vars;
  }

  private evaluate(written: Record<string, any>): any[] | null {
    let scope = written;
    if (this.plan.reads.length > 0) {
      const vars = this.read();
      if (vars !== this.vars || this.full === null || Object.getPrototypeOf(this.full) !== written) {
        this.full = Object.assign(Object.create(written), vars);
      }
      this.vars = vars;
      scope = this.full!;
    }
    const fns = this.plan.values;
    const values = new Array(fns.length);
    // A binding that fails names their writer, and is reported once per
    // state change: one change can render their holder twice.
    const previousWriter = swapBindingWriter(this.writer);
    let held: ReturnType<typeof holdBindingReports<boolean>>;
    try {
      held = holdBindingReports(() => {
        for (let index = 0; index < fns.length; index++) {
          const value = fns[index](scope);
          const mode = this.plan.modes?.[index];
          if (mode === VALUE_CHILD) reportUnrendered(value, this.writer, this.plan.sources[index]);
          if (!planWrites(value, mode)) {
            const expression = this.plan.sources[index];
            this.failure = { owner: this.writer, expression,
              reason: `a binding {${expression}} that returned a ${typeof value}: bind a string, number or boolean` };
            return false;
          }
          values[index] = value;
        }
        return true;
      });
    } catch {
      return null;
    } finally {
      swapBindingWriter(previousWriter);
    }
    if (!held.value) return null;
    const change = stateChangeCount();
    if (held.held() > 0 && this.reportedAt !== change) {
      this.reportedAt = change;
      held.report();
    }
    return values;
  }

  private write(values: any[], previous: any[] | null): boolean {
    const { slots, slotPlans, text } = this.plan;
    if (previous === null) takeControlBindings(slots, (index) => (index === text ? null : this.targets[index]));
    for (let index = 0; index < slots.length; index++) {
      const plan = slotPlans[index];
      if (previous !== null && !plan.controlMask) {
        let changed = false;
        const bits = plan.slotBitsByValue;
        for (let v = 0; v < bits.length && !changed; v++) {
          changed = bits[v] !== 0 && !Object.is(values[v], previous[v]);
        }
        if (!changed) continue;
      }
      const slot = slots[index];
      if (index === text) {
        if (!applyRowValuePatch(this.scratch!, plan, values, 1)) return false;
        this.textNode!.data = this.scratch!.textContent ?? "";
      } else if (slot.kind === "run") {
        writeTextRun(this.targets[index] as Text, slot.parts, values);
      } else if (!applyRowValuePatch(this.targets[index] as Element, plan, values, 1)) {
        return false;
      }
    }
    return true;
  }
}
