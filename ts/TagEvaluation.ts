import { failureDetail, threw, whereIs } from "./FailureDetail.js";
import { setTrustedAttribute } from "./TrustedTypes.js";
import { AstParser } from "./AstParser.js";
import {
  handedProps,
  propsOwnerOf,
  type Writer,
  writerId,
  bindingNames,
  bindingValue,
  carriesNoBinding,
  removeBinding,
  setKeyOf,
  stateOf
} from "./ComponentBoundary.js";
import { ownerFrom, ownerScope, type TreeNode } from "./ComponentTree.js";
import { commitBoundSelectValue } from "./FormControlPolicy.js";
import { BOOL_ATTRS, TAG_RECORD } from "./constants.js";
import {
  createScopeBundle,
  decodeHtmlEntities,
  isNativeEventAttributeName,
  type ScopeBundle,
  kebabToCamelCase,
  parseBracedExpressionBinding,
  replaceBracedExpressions,
  containsEscapedBraceEntity,
  decodeBraceEntities,
} from "./utils.js";

export type CachedFunctionResolver = (
  cache: Map<string, Function>,
  expr: string,
  keys: string[],
  keySig: string,
  maxSize: number,
) => Function;

/**
 * What one sweep's `applyBoundaryBindings` evaluated for a boundary, kept on
 * the element for the props run that follows it in the same sweep. A parent's
 * `label="{format(item)}"` used to be evaluated twice per parent render:
 * once for the root attribute, once for `pp.props`. The values are good for
 * exactly the scope bundle they were computed against.
 */
type BoundValues = { bundle: ScopeBundle | null; values: Record<string, any> };
/** Each element's bound values, private to this module. */
const boundValues = new WeakMap<Element, BoundValues>();

/**
 * A loop row's captured prop, `{__pp_loop_read('id')}`: the compiler's own
 * output for an object or callback prop on a component in a loop. Every row
 * has its own id, so a thousand rows are a thousand distinct expressions, which
 * no bounded cache holds; each one was resolved again on every sweep. Read
 * straight from the capture store instead.
 */
/** The prop name the tag's record is read under before it becomes the props. */
const RECORD_PROP = kebabToCamelCase(TAG_RECORD);

const LOOP_CAPTURE_BINDING = /^\{__pp_loop_read\('([^'\\]*)'\)\}$/;
const NOT_A_CAPTURE = Symbol("not a capture");

function readLoopCaptureBinding(raw: string, scope: Record<string, any>): unknown {
  if (raw.charCodeAt(1) !== 95 /* _ */) return NOT_A_CAPTURE;
  const match = LOOP_CAPTURE_BINDING.exec(raw);
  if (match === null) return NOT_A_CAPTURE;
  const read = scope.__pp_loop_read;
  return typeof read === "function" ? read(match[1]) : NOT_A_CAPTURE;
}

/** Where a render keeps what its loop rows captured; `Component` owns the store. */
export const captures = { read: (_id: string): unknown => undefined };

/** The record each component's element was last handed by its tag. */
const tagRecords = new WeakMap<Element, Record<string, any>>();
/** Hands `element` its record directly, as a row rendered as nodes does for the tags in it. */
export function handTagRecord(element: Element, record: Record<string, any>): void {
  tagRecords.set(element, record);
}

/**
 * The record `element` was handed, when it is all its props are read from:
 * a tag in a loop row or among passed children, which carries no binding
 * of its own and was given no `props` by a script. A record is never
 * written after it is handed, so the same record is the same props.
 */
export function recordAlone(element: Element): Record<string, any> | undefined {
  const record = tagRecords.get(element);
  if (record === undefined || !carriesNoBinding(element) || handedProps(element) !== undefined) return undefined;
  const raw = stateOf(element).rawBindings;
  if (raw !== undefined) for (const _ in raw) return undefined;
  return record;
}

/**
 * What a component's tag says, evaluated in the scope of the file that wrote
 * it: the record of props the component renders with
 * (`computePropsFromAttributes`), and the bindings written on a child's
 * element (`applyBoundaryBindings`).
 */
export class TagEvaluation {
  private interpolationCache: Map<string, Function> | null = null;
  private scopeEvalCache: Map<string, Function> | null = null;
  private propEvalCache: Map<string, Function> | null = null;

  constructor(
    private readonly componentId: string,
    private readonly getCachedFunction: CachedFunctionResolver,
    /** The component it evaluates tags for, where owners are looked up from. */
    private readonly self?: TreeNode,
  ) {}

  /**
   * The component whose scope evaluates what the tag of boundary `el`
   * carries: the one that wrote the tag. Children another component wrote
   * name it on the boundary; otherwise it is the component around it.
   */
  private writerOf(el: Element, around: string | null): string {
    const written =
      propsOwnerOf(el) ??
      around ??
      this.self?.parent?.id;
    if (!written) return this.componentId;
    return ownerFrom(this.self, written)?.id ?? (typeof written === "string" ? written : written.id);
  }

  interpolateAttrString(
    raw: string,
    scope: Record<string, any>,
    bundle?: ScopeBundle,
    /** The boundary whose tag carries `raw`, for a report's `writerOf`. */
    el?: Element,
    around: string | null = null,
  ): string {
    const resolved = bundle ?? createScopeBundle(scope);
    const keys = resolved.keys;
    const values = resolved.values;
    const keySig = resolved.keySig;

    return replaceBracedExpressions(raw, (exprRaw, rawExpression) => {
      const expr = decodeHtmlEntities(exprRaw);

      // `{ ... }` is an interpolation placeholder only when its contents form a
      // valid JS expression (JSX-style). Anything that cannot be an expression —
      // most importantly an inline JSON object literal like {"a":{"b":1}}, whose
      // top-level `"key":` is a syntax error — is data, not code, so emit it
      // verbatim instead of evaluating it. Expression forms that happen to
      // contain a colon, such as the ternary {a ? b : c}, still parse and are
      // interpolated exactly as before.
      if (!AstParser.isValidExpression(expr)) {
        return `{${rawExpression}}`;
      }

      try {
        const fn = this.getCachedFunction(
          (this.interpolationCache ??= new Map()),
          expr,
          keys,
          keySig,
          300,
        );
        const out = fn(...values);

        if (typeof out === "boolean" || out == null) return "";
        if (Array.isArray(out)) return out.join("");
        return String(out);
      } catch (e) {
        const detail = failureDetail(
          el === undefined ? this.componentId : this.writerOf(el, around),
          e,
          expr,
        );
        console.error(
          `[PP-ERROR] Failed attribute interpolation for {${expr}} in ${whereIs(detail.component)}: ${threw(e)}`,
          e,
          detail,
        );
        return "";
      }
    });
  }

  /**
   * Commit a nested boundary's bound root attributes for one render.
   *
   * Reads each expression from the boundary's captured raw bindings rather than
   * from the live attribute, which is what lets the live attribute hold the
   * EVALUATED value continuously. The previous arrangement had to put the raw
   * `{expr}` text back on the element before every evaluation so this pass could
   * find it again, so each binding was written twice per render (once raw, once
   * evaluated) whether or not its value had changed.
   *
   * Every write is now conditional on the committed value actually differing, so
   * a boundary whose props did not change performs no DOM writes at all.
   */
  applyBoundaryBindings(
    el: HTMLElement,
    rawBindings: Record<string, string>,
    bundle: ScopeBundle,
    shouldSkipAttr?: (name: string) => boolean,
  ): void {
    let holder = boundValues.get(el);
    if (holder === undefined) boundValues.set(el, (holder = { bundle: null, values: {} }));
    holder.bundle = bundle;
    const evaluated = holder.values;

    for (const name in rawBindings) {
      if (shouldSkipAttr?.(name)) {
        delete evaluated[name];
        continue;
      }
      // A root's ref is never an attribute value: the component that owns
      // the name binds it. See computePropsFromAttributes.
      if (name === "pp-ref") continue;

      const raw = rawBindings[name];

      // The tag's record is evaluated for the props run and kept off the
      // live element. See TAG_RECORD.
      if (name === TAG_RECORD) {
        this.resolveBoundaryAttributeValue(el, name, raw, bundle, evaluated);
        if (el.hasAttribute(name)) el.removeAttribute(name);
        continue;
      }

      const desired = this.resolveBoundaryAttributeValue(
        el,
        name,
        raw,
        bundle,
        evaluated,
      );

      // A key names the element to the renderer and is no attribute of it.
      if (name === "key") {
        if (desired === null) removeBinding(el, name);
        else setKeyOf(el, desired);
        continue;
      }

      if (desired === null) {
        if (el.hasAttribute(name)) el.removeAttribute(name);
        continue;
      }

      if (el.getAttribute(name) !== desired) {
        setTrustedAttribute(el, name, desired);
      }
      if (name === "value" && el instanceof HTMLSelectElement) {
        commitBoundSelectValue(el, evaluated[name]);
      }
    }
  }

  /**
   * The value one bound boundary attribute should carry after this render, or
   * null when it should be absent.
   *
   * Objects, functions and unparseable expressions keep the raw binding text:
   * they cannot be serialized into an attribute, and `computePropsFromAttributes`
   * re-evaluates them from the same raw text when it builds the child's props.
   */
  private resolveBoundaryAttributeValue(
    el: Element,
    name: string,
    raw: string,
    bundle: ScopeBundle,
    evaluated: Record<string, any>,
  ): string | null {
    let out: any = readLoopCaptureBinding(raw, bundle.scope);

    if (out === NOT_A_CAPTURE) {
      // Until this name is evaluated below, nothing is on offer for it.
      delete evaluated[name];
      const binding = parseBracedExpressionBinding(raw);

      if (!binding) {
        // A brace written as a reference beside a binding (`@&#123;x&#125;{n}`)
        // is a brace of the value. It is held aside while the bindings are
        // read, so it is neither read as one nor left as a reference.
        const held = containsEscapedBraceEntity(raw);
        const source = held
          ? decodeBraceEntities(raw.replace(/[{}]/g, (brace) => (brace === "{" ? "\uE000" : "\uE001")))
              .replace(/[{}]/g, (brace) => (brace === "{" ? "\uE002" : "\uE003"))
              .replace(/[\uE000\uE001]/g, (mark) => (mark === "\uE000" ? "{" : "}"))
          : raw;
        const interpolated = this.interpolateAttrString(
          source,
          bundle.scope,
          bundle,
          el,
          this.componentId,
        );
        const text = held
          ? interpolated.replace(/[\uE002\uE003]/g, (mark) => (mark === "\uE002" ? "{" : "}"))
          : interpolated;
        evaluated[name] = text;
        return text;
      }

      const expr = decodeHtmlEntities(binding.expression);
      if (!AstParser.isValidExpression(expr)) return raw;

      try {
        const fn = this.getCachedFunction(
          (this.scopeEvalCache ??= new Map()),
          expr,
          bundle.keys,
          bundle.keySig,
          300,
        );
        out = fn(...bundle.values);
      } catch (err) {
        const detail = failureDetail(this.writerOf(el, this.componentId), err, expr);
        console.error(`[PP-ERROR] Failed to eval "${expr}" in ${whereIs(detail.component)}: ${threw(err)}`, err, detail);
        return raw;
      }
    }

    evaluated[name] = out;

    const t = typeof out;

    if (BOOL_ATTRS.has(name.toLowerCase())) {
      if (t === "boolean") {
        return out ? "" : null;
      }
      // A falsy non-boolean PRIMITIVE (""/0/NaN/0n) must REMOVE a boolean
      // attribute. Otherwise it falls through to the generic branch, which
      // commits it as a present attribute (String("") === ""), and a present
      // HTML boolean attribute is true regardless of value — the opposite of
      // the author's falsy expression. Truthy primitives still fall through
      // so their string value is committed, and objects fall through and stay
      // the raw binding string (re-evaluated later for component props).
      if (!out && (t === "string" || t === "number" || t === "bigint")) {
        return null;
      }
    }

    if (out == null) return null;

    if (
      t === "string" ||
      t === "number" ||
      t === "boolean" ||
      t === "bigint"
    ) {
      return String(out);
    }

    return raw;
  }

  computePropsFromAttributes(
    el: Element,
    parentId: Writer | null,
    parentBundle?: ScopeBundle,
  ): Record<string, any> {
    // A tag whose props are its handed record reads no scope and no attribute.
    const alone = recordAlone(el);
    if (alone !== undefined) {
      const props: Record<string, any> = {};
      for (const name in alone) props[name] = alone[name];
      return props;
    }

    // The bootstrap pass already merged and described this parent scope for the
    // whole boundary sweep; re-deriving it per child is what made a shell of
    // many small components scale badly.
    let resolvedParent = parentBundle;
    if (!resolvedParent && parentId) {
      const scope = ownerScope(this.self, parentId);
      if (scope) resolvedParent = createScopeBundle(scope);
    }

    const parentScope = resolvedParent?.scope;
    const parentKeys = resolvedParent?.keys ?? [];
    const parentValues = resolvedParent?.values ?? [];

    const rawBindings = stateOf(el).rawBindings;
    // Values a server wrote whose braces are data, never expressions; see
    // `collectRawBindings`.
    const literalAttrs = stateOf(el).literalAttrs;

    // `getAttributeNames()` is a plain string array; the previous
    // Set-of-spreads allocated an Attr wrapper and two intermediate arrays per
    // child per parent render. The raw-binding names are appended only when
    // they are not already live attributes.
    // What a tag wrote is its record: an attribute the element has besides is
    // the component's own markup (a root the parser places, `<tr class>`),
    // never a prop. Only a script-made element's attributes are props.
    const written = rawBindings !== undefined && TAG_RECORD in rawBindings;
    const allAttrNames = bindingNames(el).filter(
      (name) => !written || name in rawBindings || name === "key" || name === "pp-ref",
    );
    if (rawBindings) {
      for (const bindingName in rawBindings) {
        if (!allAttrNames.includes(bindingName)) {
          allAttrNames.push(bindingName);
        }
      }
    }

    const parentKeySig = resolvedParent?.keySig ?? "";

    // This sweep's attribute pass already evaluated the bindings against the
    // same parent scope; see BoundValues.
    const holder = boundValues.get(el);
    const evaluated =
      holder !== undefined &&
      resolvedParent !== undefined &&
      holder.bundle === resolvedParent
        ? holder.values
        : undefined;

    const props: Record<string, any> = {};

    for (let index = 0; index < allAttrNames.length; index++) {
      const rawName = allAttrNames[index];
      const isNativeEvent = isNativeEventAttributeName(rawName, el);
      // A `pp-ref` on the root is a ref, never a prop: the component's own,
      // bound in its own scope, or its caller's, bound by its caller.
      if (
        isNativeEvent ||
        rawName === "pp-ref" ||
        // A key names the element to the renderer and is no prop of it.
        rawName === "key"
      ) {
        continue;
      }

      const name = kebabToCamelCase(rawName);

      // `getAttribute` over `attributes.getNamedItem`: the latter materializes
      // an `Attr` wrapper per attribute per child per parent render, which is
      // the allocation `getAttributeNames()` above exists to avoid. Absent
      // reads back as null here rather than undefined.
      const boundValue = rawBindings?.[rawName];
      const rawValue =
        boundValue !== undefined
          ? boundValue
          : (bindingValue(el, rawName) ?? undefined);

      if (rawValue === undefined) continue;

      // The record a loop row captured for its tag, named by the capture.
      if (rawName === TAG_RECORD && rawValue.charCodeAt(0) !== 123 /* { */) {
        props[name] = captures.read(rawValue);
        continue;
      }

      // An empty value is a bare boolean attribute (`disabled`) or an empty
      // string a server wrote (`user-name=""`). Only the attribute's own
      // kind tells them apart.
      if (rawValue === "") {
        props[name] = BOOL_ATTRS.has(rawName.toLowerCase()) ? true : "";
        continue;
      }

      if (
        evaluated !== undefined &&
        boundValue !== undefined &&
        Object.prototype.hasOwnProperty.call(evaluated, rawName)
      ) {
        props[name] = evaluated[rawName];
        continue;
      }

      if (parentScope && !literalAttrs?.has(rawName)) {
        const capture = readLoopCaptureBinding(rawValue, parentScope);
        if (capture !== NOT_A_CAPTURE) {
          props[name] = capture;
          continue;
        }

        const binding = parseBracedExpressionBinding(rawValue);
        if (binding) {
          const expr = decodeHtmlEntities(binding.expression);
          if (AstParser.isValidExpression(expr)) {
            props[name] = this.evalPropExpression(
              el,
              writerId(parentId),
              expr,
              parentKeys,
              parentKeySig,
              parentValues,
            );
            continue;
          }
        }

        if (rawValue.includes("{")) {
          props[name] = this.interpolateAttrString(
            rawValue,
            parentScope,
            undefined,
            el,
            writerId(parentId),
          );
          continue;
        }
      }

      props[name] = rawValue;
    }

    // What a script handed the element as its `props` property. A value keeps
    // its type, so it wins over the attribute of the same name; what a tag
    // writes below wins over both, since the tag's writer owns its props.
    const given = handedProps(el);
    if (given !== undefined) {
      for (const name in given) {
        if (name !== "children" && name !== "key") props[name] = given[name];
      }
    }

    // What the tag wrote, as one record its writer's scope built: its props
    // are the component's props.
    const evaluatedRecord = props[RECORD_PROP];
    delete props[RECORD_PROP];
    const record =
      evaluatedRecord !== null && typeof evaluatedRecord === "object"
        ? evaluatedRecord
        : tagRecords.get(el);
    if (record === undefined) return props;
    tagRecords.set(el, record);
    for (const name in record) props[name] = record[name];

    return props;
  }

  private evalPropExpression(
    el: Element,
    parentId: string | null,
    expr: string,
    parentKeys: string[],
    parentKeySig: string,
    parentValues: any[],
  ): any {
    try {
      const fn = this.getCachedFunction(
        (this.propEvalCache ??= new Map()),
        expr,
        parentKeys,
        parentKeySig,
        200,
      );
      return fn(...parentValues);
    } catch (e) {
      const detail = failureDetail(this.writerOf(el, parentId), e, expr);
      console.error(
        `[PP-ERROR] Failed to evaluate prop expression "{${expr}}" for ${whereIs(this.componentId)}, written in ${whereIs(detail.component)}: ${threw(e)}`,
        e,
        detail,
      );
      return undefined;
    }
  }
}
