/** What every component tag starts with: `Card.html` is `<x-card>`. */
export const COMPONENT_TAG_PREFIX = "x-";

/**
 * Written by an author around components that may mount late (`ts/Hydration.ts`):
 * the one `data-pp-` attribute that is not the runtime's own.
 */
export const HYDRATE_ATTR = "data-pp-hydrate";

/** What `pp` offers for the work of a React hook, by that hook's name (said when a script calls one, and by `npm run check:app`). */
export const HOOK_ADVICE: Readonly<Record<string, string>> = {
  callback: "a plain function: a callback prop is already one stable function",
  event: "pp.effect with dependencies, which subscribes again when what it reads changes",
  reducer: "pp.state with a function",
  transition: "pp.state for a pending flag",
  deferredValue: "the value itself",
  optimistic: "pp.state",
  syncExternalStore: "pp.effect to subscribe and pp.state to keep the snapshot",
  portal: "a native <dialog> (showModal) or popover, which the top layer shows with no node moved",
};

export const JS_RESERVED = new Set([
  "class",
  "for",
  "while",
  "if",
  "else",
  "return",
  "function",
  "var",
  "let",
  "const",
  "import",
  "export",
  "this",
  "debugger",
  "delete",
  "typeof",
  "void",
  "new",
  "in",
  "instanceof",
  "do",
  "try",
  "catch",
  "finally",
  "switch",
  "case",
  "default",
  "break",
  "continue",
  "yield",
  "await",
  "with",
  "super",
  "enum",
  "extends",
  "implements",
  "interface",
  "package",
  "private",
  "protected",
  "public",
  "static",
]);

/**
 * Between a render and the tree it becomes: the one mark that names the
 * record an element is handed. On a component's tag that is the record of
 * its props (see `TagProps.ts`): the writer's scope builds it, a change
 * renders the component. On a custom element of another library it is the
 * values its author wrote on it (see `WebComponentBindings.ts`). No live
 * element carries the mark, a prop or a value. The value is the name the
 * stages read the mark under among an element's bindings (`bindingNames`);
 * only a unit test's markup writes it as an attribute (`site` in
 * `ts/__tests__/fixtures/stage.ts`).
 */
export const TAG_RECORD = "pp-props";

/**
 * A spread on an element (`<span {...rest}>`) between the template stage and
 * the compiler: the spread as its author wrote it, as the value, under a
 * name no author can write and the HTML parser keeps as it is. The compiler
 * writes one attribute per key in its place.
 */
export const ELEMENT_SPREAD_ATTR = ":...";


/**
 * How a context provider's captures are named: the prefix, the id of the
 * component whose render made the capture, and a sequence number.
 */
export const CONTEXT_TOKEN_CAPTURE_PREFIX = "ppcontexttoken_";
export const CONTEXT_VALUE_CAPTURE_PREFIX = "ppcontextvalue_";

/**
 * Attributes HTML reads by presence, lowercase. A `{expr}` on one toggles the
 * attribute: `false` removes it, `true` writes it bare, a string keeps its
 * value (`hidden="until-found"`, `download="report.csv"`).
 *
 * The enumerated attributes are deliberately absent: `draggable`,
 * `contenteditable`, `spellcheck` and `translate` read the words
 * `"true"`/`"false"` (or `"yes"`/`"no"`), so `draggable={true}` has to render
 * `draggable="true"` and `spellcheck={false}` has to render
 * `spellcheck="false"`, which is what every other attribute does.
 */
export const BOOL_ATTRS = new Set([
  "allowfullscreen",
  "async",
  "autofocus",
  "autoplay",
  "checked",
  "controls",
  "default",
  "defer",
  "disabled",
  "download",
  "formnovalidate",
  "hidden",
  "inert",
  "ismap",
  "itemscope",
  "loop",
  "multiple",
  "muted",
  "nomodule",
  "novalidate",
  "open",
  "playsinline",
  "readonly",
  "required",
  "reversed",
  "selected",
  "shadowrootclonable",
  "shadowrootdelegatesfocus",
  "shadowrootserializable",
]);
