# PulsePoint

PulsePoint adds reactivity to native HTML components. A component follows the
HTML component pattern: a `.html` file whose tag (`<x-card>`) is a custom element,
backed by a class that extends `HTMLElement` and is registered with
`customElements.define` (`ts/NativeComponents.ts`). The class is the component:
it has the element's own properties (`el.props`), methods (what the component
hands `pp.imperativeHandle`), native events and the platform lifecycle
(`connectedCallback`, `connectedMoveCallback`, `adoptedCallback`,
`disconnectedCallback`).

PulsePoint is the reactivity: through the component's `pp` it renders the
element and keeps it up to date, following the React component pattern (props,
children, state, effects, context, refs) where HTML has no answer of its own,
and using the platform where it has one (native form controls, `<dialog>`,
`popover`, CSS). The element is the component.

How to write one is `AUTHORING.md`: one page, one way per need, each example a set of
files `ts/__tests__/AuthoringExamples.test.ts` mounts. Keep it in step with the API: a new need is a
row of its table, a section of that name and a behaviour in that test.

## Layout

- `ts/` — runtime source (entry: `ts/pp-utilities.ts`, registers the global `pp`; it does not mount:
  the page calls `pp.mount()`, see "What a page loads and what a server answers"). `ts/main.ts` is
  the live page's boot and in no bundle: it mounts by itself and adds a global `twMerge`
- `ts/__tests__/` — Vitest suites (jsdom, `vmThreads` pool); `ts/test-reset.ts` resets runtime state between tests
- `ts/__tests__/setup/source-compiler.ts` — installs the development source compiler; see "The runtime compiles nothing"
- `ts/__tests__/setup/web-streams.ts` — restores `ReadableStream` & co., which VM-context pools omit (needed by streamed `pp.rpc` tests)
- `ts/__tests__/fixtures/` — shared test fixtures (e.g. the 3,000-boundary product tree);
  `app-harness.ts` mounts `.html` pages/components through the dev router and boots the runtime,
  so a test reads like the React component it mirrors (`ReactComponentPatterns.test.ts`)
- `types/` — generated `.d.ts` for the runtime (`npm run types`; don't edit them by hand), plus the
  hand-written global `pp` declaration (`types/pp-global.d.ts`, with `ComponentScriptAPI`: exactly
  `AUTHORING.md`'s API, each entry with a one-line example) and
  `types/__tests__/` type checks run against those declarations (`types/tsconfig.json`).
  `types/app/` checks `dist/pp.d.ts`, the one declaration file an application ships beside the bundle
  (`settings/build-app-types.ts`: the `PulsePoint` namespace, and a global `pp` with no hooks), as an
  app's modules and compiled scripts use it
- `settings/` — build tooling (`build-types.ts`, `build-app-types.ts`, `minify.ts`, `client-compiler.ts`, `test-compiled.ts`),
  `check-app.ts`, and the live server (`live.vite.config.ts`, `app-router.ts`)
- `src/app/` — file-routed SPA for live testing (Next.js App Router model):
  `index.html` pages, `layout.html` layouts (`<slot />`), `[id]` / `[...slug]` / `[[...slug]]` /
  `(group)` / `_private` folders, `not-found.html`, `loading.html` (HTML only, shown where the page is
  while a page its folder covers loads; the route description lists them); `{{ params.x }}` / `{{ params.x | json }}` is
  the only server interpolation
- `src/components/` — `.html` components. A tag is its file, in every file, with no import:
  `ui/Card.html` is `<x-card>`; two files of one name take their folders, nearest first
  (`Counter.html` and `native/Counter.html` are `<x-counter>` and `<x-native-counter>`), and a
  tag two files still share names neither (`componentTable` in `settings/app-router.ts`). An
  import comment only renames: `<!-- import { Card as InfoCard } from "@/components/ui" -->`
  → `<x-info-card>` (`@/` = `src/`, or relative). One tag is one component: a rename to another
  file's tag, or one tag renamed to two files in a route, is a render error. As in React, what a tag carries is props and nothing else:
  nothing lands on the component's root by itself, so the component writes what it wants
  from them (`<button disabled="{pp.props.disabled}" class="btn {pp.props.class ?? ''}">`,
  or `{...rest}`), and a page that needs an `id` puts it on a wrapper element. Children go at
  `<slot />`, and `<x-inner><slot /></x-inner>` passes them on still owned by their author.
  `pp` and the handlers in a component's markup are the component's own, its root included
  (`{pp.props.label}`, `onclick="pp.props.onPick()"`, `<form onsubmit="handleSubmit(event)">`)
- `src/app/examples/` + `src/components/examples/` — usage examples, one page each: a todo
  list (controlled form, keyed list, callback props), an accordion (children in a loop that
  read the row and the page's state), a validated form (with a component around a native input,
  `Quantity`), a modal (a native `<dialog>`) and a menu (a native `popover`). Each has
  live tests under its route in `public/live-tests.js`
- `src/app/edge/` + `src/components/edge/` — edge cases of a growing tree, live: a five-level
  chain of props, state and a callback, keyed rows holding components and inputs, a component
  that writes itself, children shown only sometimes, an error boundary, a controlled input
  and `<select>` inside a native `<dialog>`, and components passed on into a form inside a
  `<dialog>` two components down; `/edge/places` holds children in every place (a `<slot />`
  that is a loop's row, rows under a `<tbody>`, shapes handed to a component's `<svg>`, a
  named slot filled by a loop, a form reset around controlled fields); `/edge/browser` holds what
  only a browser does (a modal in a modal and a popover in it, an open modal in a row that
  moves, the caret of a field that rewrites what is typed, a scrolled list, a `<details>`,
  frames in rows that move, a selection). `ts/__tests__/DeepTreeEdgeCases.test.ts` covers
  the same and more (changed and clashing keys, `<x-dynamic>`, render props, `<tr>` roots,
  rows moving between groups, a 40-level chain, a shuffled 300-row list). The
  `GrowingTree*.test.ts` suites grow the tree further, one concern each: `Children` (children
  in every row of the holder's loop, placed twice, render props inside render props),
  `Forwarding` (children passed on inside the passing component's own markup, loops, providers,
  `<x-dynamic>` and itself), `RenderProps` (a value-handing `<slot>` passed on through more
  components), `Dialogs` (a modal per row, a modal in a modal, forms inside), `Context`
  (providers around passed children, refs and handles handed down, a boundary per row) and
  `Lifecycle` (a child that removes itself while mounting, teardown order, tables and selects
  three components deep). Trees as React apps compose them, one suite each:
  `CompoundComponents.test.ts` (tabs, accordions, menus, wizards in modals, toasts, parts that
  register themselves through context, compounds of compounds), `StructuralTrees.test.ts`
  (a tree that writes itself, wrapper chains, named slots in every shape, `<x-dynamic>`, SVG,
  tables, boundaries, layouts kept across a navigation), `FormsInTrees.test.ts` (controlled
  and uncontrolled fields through components, dialogs and loops, refused edits, resets,
  validation), `EffectsAndEventsInTrees.test.ts` (batching, effect order and what a cleanup
  reads, events through components), `ElementSurfaceInTrees.test.ts` (the element's own
  surface: script-made elements, `el.props`, moves, clones, handles) and
  `ChildrenInEveryPlace.test.ts` (a `<slot />` as a loop's row, a loop filling a named slot,
  shapes handed to an `<svg>`, a slot only passed on). What a tree does over time, one suite
  each: `AsyncInTrees.test.ts` (a promise that settles after its component went, its row
  moved or its page was left, the newest of several requests, a callback prop called after an
  await, a navigation that starts while another loads, a server call whose component goes),
  `ErrorsInTrees.test.ts` (a boundary component around its children, several components
  down, in rows, a modal, a layout; a script, an effect, a cleanup, a handler and a callback
  prop that throw; a retry; what goes on around a failure no boundary catches) and
  `LongLivedTrees.test.ts` (components, rows and pages that come and go many times are
  collected, with the collector run from the test, and the document's listeners and
  adopted rules do not grow)
- `settings/app-router.ts` — the dev server's side of a page (tests: `settings/__tests__/`).
  It does what a production server does and no more: it matches the URL and sends each file
  the route reaches once, as written, plus the route (`describeRoute`). What the
  runtime needs for itself (ids, owners, marks) it keeps on the elements it makes
- `ts/ComponentBoundary.ts` — a component is its element, and its identity is private state
  on that element (`boundaryIdOf`). Between a render and the tree it becomes, the element
  names the tag site it was written at inside the one mark its props record travels under
  (`siteOf`; `<site> <record>`), held on the element and never as its attribute
  (`ts/TagMarks.ts`: set on the element by the stage that makes it, kept by `copyTree`, and by
  `stampTree` for a tree copied many times and never written again, a loop's row or a
  definition's nodes: one native deep clone, marks copied only to the nodes found to hold one;
  no markup carries a mark or a place, and no stage hands a tree on as text), which `prepareNativeTree`
  turns into the component's id and carried record before anything is shown. Live, a component is always one element:
  the tag's own `<x-…>`, a registered custom element, and nothing the author did not write.
  Where the HTML parser takes no `<x-…>` (a table, a `<select>`, an `<svg>`) it is the
  component's own root when its markup is one element with no binding on it
  (`<tr class="row">…</tr>`, `<option>…</option>`); else it is still the tag, which the DOM
  takes where the parser does not (`<tbody><x-rows><tr>…`, laid out as its rows by a
  `:where(x-rows) { display: contents }` rule in an adopted stylesheet, never an inline style), and
  inside `<svg>` SVG's own `<g>`. `<x-dynamic>` is an `<x-dynamic>` element, and a `<slot>`
  that hands its children values (`<slot row="{row}">`) is a `<slot>` element holding them.
  Markup is built from its tokens (`ts/MarkupTree.ts`, through `setBoundaryMarkup`, never a
  bare `innerHTML`), so every element stands where it is written, also where the HTML parser
  would move it; the tag is then settled where it stands (`markHost`, `settleHosts`). Markup
  only the parser's repairs make a tree of (`<div><b>x</div>y`) is reported, `[PP-ERROR]
  Markup was not built`, and builds nothing (tests: `MarkupTree.test.ts`; the app harness
  checks every file it mounts against the parser).
  A component that needs its tag under `<select>`, `<optgroup>` or `<colgroup>` cannot mount
  (the platform lets only their own elements live there): the builder
  keeps the tag where it is written, and it renders nothing and logs
  `[PP-ERROR] Component … was not mounted`. Written as one `<option>` or `<col>` with no binding
  on it, the component is that element and stands there (tests: `ParserOnlyContexts.test.ts`)
- A component is reached from its element (`componentOf(el)`, `nodeOf` in `ts/ComponentTree.ts`)
  and holds the components around it by reference: its `parent`, its `children`, and its
  place in the context tree (`contextNode`, `ts/ContextManager.ts`, where a provider its
  markup writes is a place too, and consumers are held per context). Hook state, scope and
  the children it holds live on the instance. Its id is the site its tag was written at
  and a counter (`<site>_<n>`, minted in `ChildComponents`), said only in messages and by `pp.id()`; a message finds the
  component by it (`namedNode`); everything else reaches it by reference
  (tests: `ComponentTree.test.ts`)
- Who wrote a node is held on the node, never in markup (`handlerOwnerOf`, `refOwnerOf`,
  `propsOwnerOf` in `ts/ComponentBoundary.ts`), as the writing component itself: a handler runs in the script of the file it is
  written in, a ref names a variable of that file, and a tag's props are evaluated there, also
  when another component places the node at its `<slot />`. Passed children are recorded with
  their writer on their nodes as their holder makes them (`claimChildren`); where they go is a
  comment that says nothing, its place held on it (`placeOf` in `ts/TagMarks.ts`). A ref on a tag reaches the component's root
  as the caller's (`{ref}`, braced), beside the root's own bare `pp-ref="own"`
- A live element carries only what its author wrote. What the renderer needs for itself is
  private state in `ts/ComponentBoundary.ts`: the component's id, its carried props, and a
  row's `key` (`keyOf` / `setKeyOf`; never `getAttribute("key")` or a `[key]` selector on a
  live element, in the runtime or in a test). Another library's custom element
  (a hyphenated tag the file did not import) is written as HTML: `selected-item="{item}"` is
  its `selectedItem` property when it defines one or the value is an object or function,
  else the attribute; `onitem-change="…"` handles its `item-change` event
  (`ts/WebComponentBindings.ts`, tests: `WebComponents.test.ts`). Every app-harness test ends by checking
  this (`runtimeAttributes` in `app-harness.ts`), and so does every live route
- What a tag writes reaches its component as one record, as `createElement(Card, { title,
  onPick, ...rest })` does in React (`ts/TagProps.ts`; tests: `TagPropsRecord.test.ts`,
  `CarriedProps.test.ts`). The writer's scope builds it when the writer renders: `{expr}` is
  the value, text around bindings is the text, a bare attribute is `true`, `on…` is the function
  that runs the handler, `{...rest}` spreads (a prop written by name wins), `user-name` is
  `userName`. The tag's element names the record with one mark between a render and the tree
  it becomes (`markOf`; the stages read it among the element's bindings under the name
  `TAG_RECORD`, never an attribute) and carries no prop. Outside a loop the mark is the record's code, evaluated
  for the component in the writer's scope; in a loop row it is a capture of the row's record.
  A row's record that says what the last one said is the last one, and a callback in it is one
  stable function that calls the newest, so a parent render re-renders only the rows whose
  props changed (`handRecord` in `ts/NodeLoops.ts`). Another library's custom element is
  handed its values the same way, under the same mark
- A component's props are a property of its element (`ts/NativeComponents.ts`): `el.props`
  reads the props it last rendered with, and `el.props = { items, onPick }` hands it a record
  as a tag does in markup, values keeping their JavaScript types, and renders it again. On an
  element a script created, a handed value wins over the attribute of its name; on an element
  a tag wrote, the tag's props win, since their writer owns them. Any attribute of a
  script-created element is a prop too, so they are watched by a `MutationObserver`
  (`attributeChangedCallback` fires only for names fixed when the class is defined)
  (tests: `NativeComponents.test.ts`). Since a tag is one component, a script-made element
  of any tag the page was sent mounts, from its definition: what the script put inside it is
  replaced (children are what a tag passes in markup, and a deep clone holds what the original
  rendered, which nothing tells from children), and an element its parent took out again
  before its `connectedCallback` ran mounts nothing. Put under a table it gets the
  `display: contents` rule a tag written there gets; under `<select>`, `<optgroup>` or
  `<colgroup>` it is not mounted and says so (`standsWhereMade`; tests:
  `ElementSurfaceInTrees.test.ts`). A root the parser places (`<tr>`, `<option>`, SVG `<g>`) is no class: it gets the same
  `props` accessor as its own property while the component lives, its handle's methods as any
  element does, and its own attributes stay its markup, never props (tests: `ParserPlacedRoots.test.ts`)
- A component tells its parent through a callback prop: the tag's
  `on-pick="{(id) => setPicked(id)}"` is `pp.props.onPick`, which the child calls with what it
  passes. That is the one way up, in every example and route: handler text on a tag,
  `onpick="setPicked(event)"`, is the lowercase prop `pp.props.onpick` (reading the value as
  `event`), and `npm run check:app` reports it with the callback prop to write. A component that wants plain JavaScript to hear it
  dispatches a native event on its root from its own script (tests: `DispatchedEvents.test.ts`).
  What it hands `pp.imperativeHandle` is
  callable on its element too (`document.querySelector("x-modal").open()`, the same handle a
  ref reaches; `Component.exposeHandle`), its functions own properties of the element until the
  handle changes or the component goes; a name the element already has (`focus`, `props`) is
  refused with `[PP-ERROR]` once and stays on the ref (tests: `ElementMethods.test.ts`)
- An element mounts from its own `connectedCallback` when it stands alone (`mountElement` in
  `ts/Component.ts`). A nested one mounts from its parent's render, with the scope that render
  hands it as private state (`stateOf(el).handed`, with the parent) while the body it made is
  still apart from the page (`heldBody`): the render puts the body in, then mounts what is in
  it in document order (`insertHeldBody`), and `connectedCallback` leaves those alone
  (`handed.awaited`). Never mount a level of a tree inside a browser callback of the level
  above: a browser runs only some forty inside one another (Chrome's limit is 44), whatever
  stack is left, and the tree would end there. A component that would be the 201st inside
  one another is not mounted and says so (`MAX_NESTED_COMPONENTS`): the browser's own layout
  fails, and Chrome's tab dies, on some 250. One handed its scope while already connected
  (a row a loop adds to a live body) mounts then. A script runs before those of
  the components it writes; layout effects and effects run child first
  (tests: `MountOrder.test.ts`)
- An effect that sets state on every run is stopped after 50 renders in a row
  (`MAX_NESTED_PASSIVE_UPDATES` in `ts/HooksSystem.ts`). In a row means in one chain: a render
  that an event, a timer or a mount caused, and the renders the effects of that chain ask for.
  A component another one's effect updates once per event starts a new chain each time
  (tests: `ReactEffectEdgeCases.test.ts`)
- A loop's row is copied from a prototype that holds none of the attributes the plan writes
  (`rowPrototype` in `ts/NodeLoops.ts`): the browser parses `cx="{p.x}"` as soon as an element of
  the page's document has it, and logs an error. New rows go in first to last, as the parser
  adds them, so a `<select>` no binding controls shows its first option
  (tests: `PlannedSvgLoops.test.ts`, `LoopAndMountEdgeCases.test.ts`)
- The state changes of one task are one batch (`HooksSystem.flushPendingRenders`): the first
  render queued commits them all, nearest the page first, and a render that begins is also
  the one queued for its component (`prepareRender`), so a handler that set a child's state
  and its parent's renders the parent, which renders the child once. A discrete event commits
  the batch before each of its handlers, so a handler reads what the ones below it set, and
  the handler of an element that batch removed is dropped. `pp.props` is the newest props
  wherever it is read; only a cleanup that runs because a dependency changed reads the props
  its effect ran with (`EffectFrame`), as a React cleanup's closure does. The effects of one
  commit run together (`Component.runPassiveBatch`): every component's cleanups, then every
  component's effects, so a child that leaves a room has left it before its sibling joins. A
  handle's cleanup clears a ref only if the ref still holds that handle, since the component
  taking its place has written its own by then
  (tests: `EffectsAndEventsInTrees.test.ts`, `CompoundComponents.test.ts`)
- What throws is offered to the nearest `pp.errorBoundary` up the component tree, else said
  once in the console (`deliverErrorToBoundary` in `ts/Component.ts`, `captureError` in
  `ts/HooksSystem.ts`). Every child that throws before the boundary has rendered its
  fallback is the one failure it already holds (`capturedSinceRender`): a list whose rows all
  throw wears no boundary out, and only a fallback that keeps failing render after render
  does (`MAX_BOUNDARY_CAPTURES`). A thrown `null`, `undefined`, `0` or `""` is held as an
  Error that says so, the value its `cause`, since a falsy `error` says "no error"
  (`heldError`). A component whose script threw the first time it rendered keeps its
  definition's nodes (`initialPlan`) and mounts whole in the render that no longer throws;
  one that throws later keeps the body and the state of every hook it had. A cleanup that
  throws as its component goes is said with the component's tag and file, read before its
  name is forgotten (tests: `ErrorsInTrees.test.ts`, `ErrorBoundary.test.ts`)
- A component follows its element where the DOM moves it (`ts/NativeComponents.ts`):
  `moveBefore` keeps it as it is (`connectedMoveCallback`, no teardown); where the browser has
  no `moveBefore`, a move in one task is a disconnect the microtask finds connected again.
  Either way a script-made element then reads the providers now around it, and so does every
  component below it (`settleMoved`); one a tag wrote keeps the place its writer gave it. A
  move to another document keeps it running, and that document adopts its own sheet of the
  `display: contents` rules (`adoptedCallback`, `adoptHostRules`; tests:
  `ElementLifecycle.test.ts`, and the `/native` live route)
- A form control is a native control inside the component: components are light DOM, so a
  `<input name="{pp.props.name}">` in one submits with the page's `<form>`, is validated and reset
  by it, and a `<label>` around the tag labels it (tests: `FormControls.test.ts`; `/examples/form`, whose `Quantity` is the
  example). A controlled control shows its binding's value again once a change no handler
  took has settled, whichever element's handler heard it (the control's own, or a form's):
  its text, a checkbox's or radio group's checked state, a `<select>`'s options
  (`restoreBoundControl` in `ts/FormControlPolicy.ts`), and so does every controlled control
  of a form after the form's reset (`followResets`), which puts the others on HTML's defaults
  (tests: `FormsInTrees.test.ts`, `ChildrenInEveryPlace.test.ts`). A value written over the
  text the user is editing leaves the caret as far from the end as it was when the text after
  it is unchanged (a refused character, one made upper case, a separator put before it), else
  as far from the start (`caretAfterRewrite`; tests: `RejectedKeystroke.test.ts`, the
  `/edge/browser` live route)
- A render writes nodes, never a string (`TemplateCompiler.compileComponentBodyPlan`,
  `Component.tryBodyPlanCommit`; tests: `BodyPlan.test.ts`): text and attribute bindings
  (an attribute whose value is `null` or `undefined` is taken off, as in React: an empty
  `form`, `for`, `pattern` or `href` is not the same as none; `false` is the text `false`
  except on a boolean attribute),
  form controls' properties (`value="{x}"`, `checked="{x}"`: the property, written whenever it
  differs from the value, also after an edit the handler did not take, `restoreBoundValue`;
  a plain `value="text"` is HTML's own default, which a form reset returns to), refs,
  context providers, native handlers and the tags of other components, whose elements are
  left to them, and a `<template pp-for>` (`ts/NodeLoops.ts`): each row is a copy of its
  elements kept by its key, so a render writes the values that changed, makes, removes and
  moves rows (only those outside the longest run that kept its order, each with `moveBefore`
  where the browser has it, so a moved row keeps its focus; where it has none, the row holding
  the focus stays and the others move around it, so a field or an open modal `<dialog>` in it
  never leaves the document; `KeyedRowMoves.test.ts`), and a
  render that only made or removed rows mounts and retires just theirs (`RowMountPass.test.ts`),
  and leaves no template, comment or attribute behind; a provider written at the
  top of a row gives each row its own value, the row being what it holds (tests:
  `ProviderLoopRows.test.ts`). A row's variables and the
  record of a tag in it are handed to its elements by reference (`rowVariablesOf`,
  `handTagRecord`), never written on them. So are the children a tag passes, where the
  component's `<slot>` places them (`ts/NodeChildren.ts`): the component holding them makes
  them once from a copy of what the tag's site keeps, evaluates them in their writer's scope,
  records the writer on their nodes (`claimChildren`) and afterwards writes only the values
  that changed; a loop or a component's tag among them is rendered as it is in a body, and no
  comment stands where they are. A name they read from their holder (a variable of the row
  their tag is written in, a value the `<slot>` placing them hands them) is a variable of the
  scope they are evaluated in, read from the holder at each render. Their writer tells the
  holder when it has rendered, and the holder renders again only if what they read changed.
  Every render, at mount and after, writes nodes: none compiles a string template, parses
  or morphs. A body the renderer cannot write (a `pp-` attribute it does not know, a
  `<script>` in a loop row) is reported once, `[PP-ERROR] Component <tag> was not
  rendered`, and left empty (`reportUnrendered`); a value that is no renderable child
  (an object, a function) is reported and written as nothing (`ts/ValueWriters.ts`). A body
  another script changed under the renderer is mounted again from its definition, its state
  kept (`bodyLeftPlan`, `remountBody`; tests: `PlannedRemount.test.ts`)
- A navigation (`navigateTo` in `ts/pp-utilities.ts`) keeps every layout the next route
  shares with the one on screen, from the root layout down: the same file at the same place,
  its route element and every definition under it sent unchanged (`sharedRouteEntries` in
  `ts/NativeComponents.ts`). Each keeps its state, effects, refs and nodes; the route element
  the deepest one places at its `<slot />` mounts the rest of the next route in place
  (`continueRoute`), and the page always mounts anew. A route element is named by its depth
  (`<pulse-route-0>` the root layout, the deepest the page; `routeTag`), so a layout's
  `<slot />` places the same element whether a page or a nested layout stands below it, and
  the layout stays when that changes; the element there mounts from the definition its tag
  has on the next route. A changed layout mounts again; with none shared the body is the
  next page's, and another root layout is a full load. A kept layout that is not showing its
  `<slot />` when the navigation comes stays too: the element it places there when it shows it
  again mounts from the route installed (`continueRoute`). Only the route changes: the head, `<html>` and `<body>` attributes
  follow the page as for any navigation. While the next page loads, its `loading.html` stands
  in the page's element and only the page is torn down (`awaitPage`). A route element below
  the root mounts itself, so no render's walk hands it its place in the context tree: it takes
  the nearest provider region around it in the layout's markup (`providerAround` in
  `ts/Component.ts`), and a provider a layout wraps around its `<slot />` reaches the page and
  the layouts nested in it, kept or new. A navigation that starts while another is on its way
  takes its place (`navigation`, an `AbortController` per `navigateTo`): the request of the
  one before is aborted, and its answer, should it still come, pushes no entry, mounts no
  page and completes nothing, also when it is Back that comes meanwhile. A server call
  (`pp.rpc`) is in flight until its body is read, so one whose component goes in between
  never answers (`RpcClient.call`). `pp.redirect(url, { replace: true })` writes the next page
  over the entry the reader is on (`HistoryWrite`: a link and a plain redirect `push`, this one
  `replace`, Back and Forward `none`), so a page that sends the reader on as it mounts is no
  entry Back returns to; a full load it ends in is `location.replace` (`leaveTo`), and a
  server redirect it meets stays in that entry. Tests: `LayoutNavigation.test.ts`,
  `AsyncInTrees.test.ts`, `pp-utilities.test.ts`
- `ts/ComponentTemplates.ts` — how a page becomes components: the server sends each
  component once plus the route (`<script type="application/json" pp-app>`). A component's
  element fills itself from its definition when it mounts (`fillBoundary`): the markup of
  the component that writes `<x-card>` holds the tag and its props: nothing of what Card
  renders, and nothing of the children the tag passes. Those are a record the tag's site
  keeps (`Passed`: one `Run` per slot, naming the component that wrote it), the same for every
  element the tag becomes, and never markup: an element mounts from a copy of its definition's
  nodes with one comment where each `<slot>` places children, and its component renders the
  run there in the writer's scope (`fillBoundary` returns them; `OwnedChild`). Children of a tag written in a loop
  read the row from the variables the loop hands the tag's element (`rowVariablesOf` in
  `ts/ComponentBoundary.ts`, read by `Component.rowValues`), so a loop never writes
  into them and a row whose own markup did not change is kept; the component that wrote
  them tells the elements holding them when it has rendered (`holdersOf` in `Component.ts`).
  A definition is a tree: built once (per namespace), and each tag site resolves a copy of
  it (`expand`), its tags replaced by their elements, marked; children and `<slot>`
  fallbacks are fragments, and an element mounts from a copy per shape of children.
  `<x-inner><slot /></x-inner>` passes children on by reference: the inner element
  reads them from the instance that holds them when it mounts; so does the writer's own
  `<slot>` among other children (`<x-inner><h3>…</h3><slot /></x-inner>`), which is a mark in
  the run (`Reference`), filled with what the `<slot>` holds itself when the writer was given
  nothing. That holds wherever the `<slot>` stands among them: inside an element
  (`<x-inner><form><slot /></form></x-inner>`: what is passed on counts as held by the run it
  stands in, its components and providers included, `holdsComponents`), in a row of a loop
  among them (each row makes its own copy, `NodeRun.placedInRow`), and in a render prop
  (`<template let="item"><slot /></template>`). One that hands values there
  (`<x-each><template let="item"><slot item="{item}" /></template></x-each>`) is, for a writer
  given children that take values, a `<slot>` element of its own among those children
  (`Reference.site`), so a render prop is passed on through any number of components; a tag
  written in a render prop reads the values handed as it reads a loop row's. Children are
  placed as written: no white space is added around them
  (tests: `GrowingTreeForwarding.test.ts`, `GrowingTreeRenderProps.test.ts`). A component whose root the HTML parser places itself (`<tr>`,
  `<td>`, `<option>`, an SVG shape…) fills from its definition the same way: nothing is
  written where a tag was. The record's mark is the runtime's internal format between its own
  stages; no author or server writes it and no live element carries it (`DefinitionDrivenHosts.test.ts` holds that, and a
  ceiling on how often the source names each). On a tag everything is a
  prop except `key`, `pp-ref` and `slot` (`pp.props.key` does not exist, as in React). `slot`
  names the slot of the component whose tag the child is written in; on a tag written inside
  any other element it stays the element's attribute, which another library's shadow tree
  places it by (`carrying`). Also: `<slot row="{row}">` + `<template let="row">`
  (render prop),
  `<x-dynamic is="{name}">` (component chosen by a value: a tag imported there, else any
  component the page was sent, so `as="Link"` hands a component down; a name the page was not
  sent renders nothing and is said once with `[PP-WARN]` and the import to write; its `key`
  and `pp-ref` are the component's, as on any tag: `BodyLoopPlan.pick.key`), `<x-card {...rest}>`
  (spread props; a prop written by name wins) and `<span {...rest}>` (one attribute per key;
  a tag's `aria-label` and `data-kind`, `ariaLabel` and `dataKind` in its record, are written
  as the attributes they were, `writeSpread`).
  A loop among a tag's children fills the slot it names, or the one all its rows name
  (`<template slot="actions" pp-for="…">`, `<template pp-for="…"><button slot="actions">`:
  `splitChildren`, `rowsSlot`), and stays a loop. A `<slot />` that is a loop's row itself
  (`{open && children}`: `<template pp-for="k in (open ? [1] : [])"><slot /></template>`, also
  inside a provider at the top of the row) stays an element, since a row is its elements: the
  `<slot>` the author wrote, holding the children (`rowAround`, `standsAsRow` in
  `ts/TagMarks.ts`; `display: contents` is a `<slot>`'s own), among an `<svg>`'s shapes SVG's
  `<g>`. A slot a tag only passes on (`<x-base><slot name="title" slot="title" /></x-base>`)
  is filled for the inner component when its writer was given it or the `<slot>` holds
  something itself: else `pp.props.title` is not `true` there (`unfilledSlotProps`).
  Children a component places among the shapes of its `<svg>` (`<svg><slot /></svg>`) are
  SVG's elements whoever wrote them: ones written where HTML is
  (`<x-chart><circle r="3"></circle></x-chart>`) are built again in SVG's namespace and case,
  once (`amongShapes`, `builtAsShapes` in `ts/MarkupTree.ts`), a tag among them is settled as
  `<g>` (`<tspan>` inside SVG's text), and what a `<foreignObject>` holds stays HTML
  (tests: `StructuralTrees.test.ts`, `ChildrenInEveryPlace.test.ts`).
  Style is the `style` attribute (`style="{…}"`), and a component's own `<style>` is adopted
  once as rules scoped to the tags it is imported under (`@scope (x-card, x-tile) { … }`,
  `ts/ComponentStyles.ts`; no instance carries a `<style>`, page CSS still styles it, no
  Shadow DOM). A page's or layout's `<style>` stays where it is written, and so does one where
  no tag stands around what the component renders (a parser-placed root such as `<tr>`, SVG, a
  loop row); shown through `<x-dynamic>`, which its scope does not name, it is said with
  `[PP-WARN]`; a browser with no `@scope` (before Chrome 118, Safari 17.4, Firefox 146)
  keeps every `<style>` where it is written, styling the whole page, said once with
  `[PP-WARN]` (tests: `ScopedStyles.test.ts`, the `/native` live route),
  `pp.props.<slot>` is `true` for a named slot the tag fills, a component importing itself
  (an element like any other: how deep it goes is the data's to say).
  Tests: `ReactComponentLadder.test.ts`, `ReactComponentEdgeCases.test.ts`;
  `npm run test:compiled` reruns every app-harness suite compiled
  (`createAppHarness({ compiled: true })`: registry only, no compiler in the page) — part of
  `npm run check`.
  None of a component's props is written on its element (`<x-row label="{name}">` is a bare
  `<x-row>` live): a name HTML gives a meaning would act on the whole component
  (tests: `ComponentTagCarriesNoProps.test.ts`).
- What an author writes that needs saying (tests: `LiteralBraces.test.ts`,
  `LiteralBracesInFormFields.test.ts`,
  `ChildrenAndScripts.test.ts`): a literal brace is a character reference
  (`&#123;x&#125;` shows `{x}` in text, an attribute or a prop, and is never a binding; a
  server writes a value's brace the same way, and a value's own `&` as `&amp;`, so
  `&amp;#123;` shows the text `&#123;`: every string reads as written). A file's
  script goes inside its root, also when that root is a component's tag
  (`<x-card>…<script>…</script></x-card>`): it is the file's script, not a child. A
  `<script>` among any other tag's children is refused with `[PP-ERROR]`: children read the
  script of the file they are written in
- Tests are written as an app is: `.html` pages and components mounted with
  `createAppHarness` (`ts/__tests__/RootRef.test.ts` is the shortest example). The few
  unit suites of one stage (the event manager, the boundary helpers, the plan compiler) take a render's
  markup as their input and write a component's element with `site("id")` from
  `fixtures/stage.ts`; no test writes a runtime attribute by hand, and no new test starts
  from a render's markup when an app shows the same thing
- Markup reads the scope of the file it is written in and no other
  (`ownerScope` in `ts/ComponentTree.ts`, a walk up the component tree to the file's component): a component, and the children it writes, never see
  a name only an ancestor declares; what comes from above comes as props or context. The
  route a server sends names files only (`{ component }`): ids are the runtime's to mint.
  `pp-ref="refs.field"` (a bare path) is read from the scope, never compiled. The client
  registry's `propsOnly` lists the scripts a server proved read only `pp.props`
  (`observesOnlyProps` in `ts/ComponentScript.ts`): those components get no hooks system
- `public/index.html` + `public/live-tests.js` — the document shell (the route renders at its
  `<slot />`) and the live browser tests. Tests
  are grouped per route (`routes` in `live-tests.js`): the route on screen runs its own tests
  in place on load and after each navigation; the "Run all routes" button in the panel at the
  top visits every route, then runs the cross-route navigation tests. Run them in a visible
  tab: navigation waits on animation frames, which hidden tabs never run. `/react/*` routes
  (components in `src/components/react/`) cover React patterns: props and callbacks, children,
  lists and keys, context and refs

## Commands

- `npm run check` — regenerate types + typecheck (source and `types/`) + `check:app` + full test suite, also compiled and mangled (run before finishing any change)
- `npm run check:app` — reads `src/` without running it (`settings/check-app.ts`) and prints `file:line message` for a tag no file is,
  a tag clash or a rename to another file's tag, handler text on a component's tag, a `<script>` among children or in a loop row,
  a bound `selected` on an `<option>`, a React form default (`defaultvalue`), `pp` called by a React hook's name (`HOOK_ADVICE` in
  `ts/constants.ts`; any other name `pp` does not have throws when the script runs), a layout with no `<slot />`, a `loading.html`
  with something to run, and markup the tree builder refuses; exit code 1 on any finding
- `npm test` / `npm run test:watch` / `npm run test:coverage` — Vitest
- `npm run test:compiled` — the app-harness suites on code compiled ahead of time (`settings/test-compiled.ts`)
- `npm run typecheck` — `tsc --noEmit` on `ts/`, then `tsc -p types` on the declarations and `types/app` twice on
  `dist/pp.d.ts` (TypeScript 7, native compiler). `dist/` is not in git: run `npm run types` first in a fresh clone
- `npm run live` — live test page (routes compiled in the browser by `ts/dev/install.ts`) at `http://127.0.0.1:4180/` (or `$PORT`), runtime served from `ts/` source.
  `settings/live.vite.config.ts` serves `index.html` raw: Vite's HTML transform rewrites
  `<img srcset>` and corrupts `{...}` placeholders, so never serve live pages through it
- `npm run live:strict` — the same live page as a production server must serve it (port 4181 in
  `.claude/launch.json`): the routes' code compiled ahead of time by
  `settings/client-compiler.ts` into `/_pp/client.js` (a classic script, loaded by
  `ts/dev/install-compiled.ts`), native handlers under their inert `pp-on…` names, and a CSP with
  no `'unsafe-eval'`, no inline script, and Trusted Types enforced. All live tests must pass in
  both modes; `CompiledLivePages.test.ts` mounts every route on the registry alone
- `npx vite build --mode min` — minified ESM bundle `dist/pp-reactive-v2.min.js` only. What only it does is
  `settings/minify.ts`: the properties the runtime keeps to itself are renamed (`internalNames`: read as `x.name`
  by the runtime and said by no test, no file of `settings/`, `src/` or `public/`, no line of the `pp` declaration or
  `AUTHORING.md`, no member of a type `ts/ComponentRuntime.ts` declares (what `dist/pp.d.ts` is generated from: an
  option a page passes, a field it reads), no string of the runtime, and no object of the platform). Nothing else differs: the minified
  bundle says every message in full, as the readable one does, since a message is what a person or an agent reads
  to know what went wrong and what to write, wherever the page runs. Never shorten or number a message to save
  bytes (tests: `settings/__tests__/minify.test.ts`)
- `npm run test:mangled` — the full suite on a runtime whose internal names are renamed as the minified bundle
  renames them (`vitest run --mode mangled`, each as `_$name$_`): a name a test, a string or the platform reads
  must not be among them. A browser name jsdom lacks goes in `PLATFORM_NAMES`
- `npm run build` — both `dist/pp-reactive-v2.js` (readable) and `dist/pp-reactive-v2.min.js`, then `npm run types`
- `npm run types` — regenerate `types/*.d.ts` from `ts/` (config: `tsconfig.types.json`), then `dist/pp.d.ts` from them
  (`npm run types:app` alone)
- `npm run build:watch` — rebuilds the readable `dist/pp-reactive-v2.js` on every change

## What a page loads and what a server answers

A page loads the bundle, then its client registry, then mounts:
`pp.registerClient(registry)` and `pp.mount()`, in that order. `mount` reads the
`<script type="application/json" pp-app>` of the body (`AppDescription` in
`ts/ComponentTemplates.ts`) and starts the navigation. The rest of the global
`pp` is `createContext`, `redirect`, `rpc`, `socket`, and the render timings:
`pp.enablePerf()`, `disablePerf`, `getPerfStats`, `resetPerfStats`, with
`localStorage["pp-perf"] = "1"` to time the mount too (`PUBLIC_METHODS` in
`ts/pp-utilities.ts`). No hook is on it.

- Server HTML shown before the mount stands between `<!--pp-ssr-->` and
  `<!--/pp-ssr-->`, a component's tag in it marked `pp-ssr`. The mount takes over
  the elements that match the definitions and builds the others again
  (`ts/Hydration.ts`; tests: `SsrSwap.test.ts`). A component whose server HTML stands under
  `data-pp-hydrate="visible"` keeps it and mounts when it is seen or first used
  (`deferProjection`); without `IntersectionObserver` it mounts at once. With no such range the body is
  hidden and `inert` until the first render.
- A navigation is a `GET` with `X-PP-Navigation: true`, answered with the whole
  page, an error page too, or a redirect (`X-PP-Redirect`, or HTTP's own). It is
  given 15 seconds; what fails, or has no HTML, is loaded in full by the browser.
  The document hears `pp:navigation:start`, `complete` and `error`.
- A page may name a registry already loaded (`registry`) and send only what changed
  of a template it sent before (`plan`, `values`, the `X-PP-Plans` header;
  `resolveRegistry` in `ts/ClientCode.ts`). One the page cannot resolve is a full load.
- `pp.rpc` (`ts/RpcClient.ts`; tests: `RpcClient.test.ts`) is a `POST` to the current
  path with `X-PP-RPC: true` and `X-PP-Function`, its payload JSON, or multipart when
  it holds a `File` (values before files). `X-CSRF-Token` is the page's
  `__Host-pp_csrf`, `pp_csrf_<port>` or `pp_csrf` cookie (`csrfCookieNames`), asked for
  with a `GET` when there is none. The answer is JSON, a `text/event-stream` of
  `data:` lines or a redirect; a refusal is `{ error, errors, requestId }` or
  Problem Details' `detail`. Calls belong to their component (`RpcScope`).
- `pp.socket` (`ts/SocketClient.ts`; tests: `SocketClient.test.ts`) opens
  `/__pulsepoint/ws?name=…`. The first frame is the arguments, every other one JSON
  value. `{"error": "…"}` alone is a failure and ends it, `{"__pp": "ping"}` is
  answered `{"__pp": "pong"}`. It reopens with backoff except after `close()`, a
  failure, or a close code in `FINAL_CLOSE_CODES`. A socket belongs to the page, not
  to a component: the script that opened it closes it in an effect's cleanup.

## The runtime compiles nothing

The runtime never turns page text into code, so a page needs no `'unsafe-eval'`
and markup injected into it stays text:

- `ts/ClientCode.ts` is where code comes from. Authored code — a `{binding}`, an
  inline handler, a component `<script>` — is looked up in the client registry a
  server compiles ahead of time and loads before `pp.mount()`
  (`pp.registerClient({ expressions, handlers, scripts })`). The template
  compiler's own glue is a closed `__pp_name(arg, …)` call language evaluated
  there directly; a callee must be a `__pp_` name in scope. Unregistered code is
  inert: text in markup, a no-op component script. A binding that is JSON
  (`{3}`, `{[{&quot;id&quot;:1}]}`) is that value, as a number or a string
  is, registered or not: how a server writes a typed prop on a tag it repeats.
  It is `JSON.parse`, one frozen value per binding text (`jsonValue`; tests:
  `ClientCode.test.ts`, `JsonProps.test.ts`).
- A server-compiled component script is an empty
  `<script pp-script="key" pp-data="[json]"></script>`; `pp-data` holds the
  values it reads as `__pp_server[i]`. Handlers in loop rows read the row's
  variables the loop hands their element (`rowVariablesOf`, read by
  `EventManager`), over the scope of the file they are written in; handler text is
  never rewritten, because it is the registry key.
- `ts/TrustedTypes.ts` owns the `pulsepoint` Trusted Types policy. Every HTML
  parse, script-text write and generic attribute copy goes through it.
- `ts/dev/eval-source-compiler.ts` compiles source with `Function` for the test
  suite (`ts/__tests__/setup/source-compiler.ts`, which also fails a test whose
  compiler glue reaches it) and the live page (`ts/dev/install.ts`). The runtime
  never imports `ts/dev/`; `ClientCode.test.ts` holds that, and that no runtime
  module contains `Function(` or `eval(`.
