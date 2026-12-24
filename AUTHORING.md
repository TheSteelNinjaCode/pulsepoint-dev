# Writing PulsePoint components

A component is an HTML file. `src/components/ui/Card.html` is the tag
`<x-card>`, in every file, with no import. PulsePoint defines a class for it
that extends `HTMLElement` and registers it with `customElements.define`, so
the element is the component: it has its props as a property (`el.props`),
the methods its script offers, native events and the platform lifecycle. PulsePoint adds what HTML
has no answer for (props, state, effects, context, refs) and nothing where
HTML has one: forms are native controls, modals are `<dialog>`, menus are
`popover`, style is CSS.

One way to do each thing:

| Need | The one way |
|---|---|
| [Show a value](#show-a-value) | `{expr}` in text or an attribute |
| [Repeat](#repeat) | `<template pp-for="item in items">` with `key` |
| [Show only sometimes](#show-only-sometimes) | `<template pp-for="shown in (open ? [true] : [])">`, or `hidden="{!open}"` to keep it mounted |
| [Reach an element](#reach-an-element) | `pp-ref="name"` + `pp.ref()` |
| [Take children](#take-children) | `<slot />` |
| [Read what the parent passed](#read-what-the-parent-passed) | `pp.props` |
| [Pass props on](#pass-props-on) | `{...rest}` on a tag or an element |
| [Hand values to the children](#hand-values-to-the-children) | `<slot row="{row}" />` + `<template let="row">` |
| [Choose a component by a value](#choose-a-component-by-a-value) | `<x-dynamic is="{name}">` |
| [Local state](#local-state) | `pp.state` |
| [Derived value](#derived-value) | `pp.memo` |
| [Side effect](#side-effect) | `pp.effect` (`pp.layoutEffect` to measure before paint) |
| [Tell the parent](#tell-the-parent) | A callback prop: the tag writes `on-pick="{(value) => setPicked(value)}"`, the component calls `pp.props.onPick(value)` |
| [Offer methods](#offer-methods) | `pp.imperativeHandle` (callable on the element) |
| [Share down the tree](#share-down-the-tree) | `pp.createContext` / `pp.context` |
| [Expose state to CSS](#expose-state-to-css) | A class or attribute binding on the component's own markup |
| [Style a component](#style-a-component) | A `<style>` in its root, scoped to its tag |
| [Accessibility](#accessibility) | `role` and `aria-…` attributes with bindings |
| [Catch errors](#catch-errors) | `pp.errorBoundary` |
| [Pages and layouts](#pages-and-layouts) | `index.html` and `layout.html` files under `src/app/` |
| [Start a component later](#start-a-component-later) | `data-pp-hydrate="visible"` on an element around its tag |
| [Query values](#query-values) | `pp.searchParams()` |
| [Route parameters](#route-parameters) | `pp.params()` |
| [Current path](#current-path) | `pp.pathname()` |
| [A unique id](#a-unique-id) | `pp.id()` |
| [Forms](#forms) | Native controls inside the component |
| [Modals, menus](#modals-menus) | Native `<dialog>` and `popover` |
| [Call the server](#call-the-server) | `pp.rpc` |
| [Open a socket](#open-a-socket) | `pp.socket` in a `pp.effect` |
| [Navigate](#navigate) | `<a href>`, or `pp.redirect` from a script |

A file is one root element. Its `<script>` goes inside that root, and the
markup reads that script's names and nothing else: what comes from above
comes as props or context. The script runs from the top at every render, as
a React function's body does: what must happen once, or be undone (a timer,
a subscription, a socket), goes in `pp.effect`. It is a script and no
module: no `import` statement and no `await` at its top level. Each example below is a complete set of files
(`AuthoringExamples.test.ts` mounts every one of them).

## Show a value

```html
<!-- file: src/app/index.html -->
<main>
    <h1 class="title {big ? 'big' : ''}">{greeting}, {name}</h1>
    <img src="/avatars/{id}.png" alt="{name}">
    <script>
        const greeting = "Hello";
        const name = "Ada";
        const id = 7;
        const big = true;
    </script>
</main>
```

A literal brace is a character reference: `&#123;x&#125;` shows `{x}`, and
`&amp;#123;` shows the text `&#123;`. An attribute whose value is `null` or
`undefined` is not written: `href="{link}"` is absent until `link` has a value.
`false` takes a boolean attribute off (`disabled`, `hidden`) and is the text
`false` on any other, so a class is `{big ? 'big' : ''}`, never `{big && 'big'}`.
`style` and `class` take text, not an object. In text, `true`, `false`, `null`
and `undefined` show nothing, a list shows its items, and a string is always
text: markup in it is shown, never built. HTML you trust is set by an effect,
as the `innerHTML` of an element whose own markup is empty.

## Repeat

```html
<!-- file: src/app/index.html -->
<main>
    <ul>
        <template pp-for="(todo, i) in todos">
            <li key="{todo.id}">{i + 1}. {todo.text}</li>
        </template>
    </ul>
    <script>
        const todos = [{ id: 1, text: "Write it" }, { id: 2, text: "Ship it" }];
    </script>
</main>
```

`key` names a row to the renderer, as in React: a row keeps its elements and
state when the list is reordered. It is not an attribute of the element. A row
may be several elements, with the `key` on the first. The loop is written
`item in items` or `(item, i) in items`, each a plain name: `of` and
destructuring (`{ id } in items`) are refused with `[PP-ERROR]`. `items` is an
array or any iterable; `null` and `undefined` give no rows.

## Show only sometimes

```html
<!-- file: src/app/index.html -->
<main>
    <button onclick="setOpen(!open)">Details</button>
    <template pp-for="shown in (open ? [true] : [])">
        <p class="details">Made when it opens, gone when it closes.</p>
    </template>
    <p class="hint" hidden="{open}">Closed</p>
    <script>
        const [open, setOpen] = pp.state(false);
    </script>
</main>
```

A loop of one row or none is the condition: what it holds mounts and goes with
it, its state too. `hidden="{!open}"` keeps the elements and their state and
only hides them. Markup is never a value: `{open && <p>…</p>}` is no binding.

## Reach an element

```html
<!-- file: src/app/index.html -->
<main>
    <input pp-ref="field" placeholder="Name">
    <script>
        const field = pp.ref(null);
        pp.effect(() => field.current.focus(), []);
    </script>
</main>
```

## Take children

```html
<!-- file: src/components/Card.html -->
<section class="card">
    <header><slot name="title" /></header>
    <slot />
</section>
```

```html
<!-- file: src/app/index.html -->
<main>
    <x-card>
        <h2 slot="title">Welcome</h2>
        <p>{message}</p>
    </x-card>
    <script>
        const message = "Children read the file they are written in.";
    </script>
</main>
```

The children read the script of the page that wrote them, not the card's.
A loop among them fills the slot it names (`<template slot="title"
pp-for="…">`), and a component shows its children only sometimes with a
loop whose row is the `<slot />` itself
(`<template pp-for="k in (open ? [1] : [])"><slot /></template>`). What a
`<slot>` holds itself is shown when it is given nothing
(`<slot name="title">Untitled</slot>`). `pp.props.children` is `true` when the
tag has children, and `pp.props.title` when it fills the slot `title`. Children
for a component that has no `<slot />` are an error.

## Read what the parent passed

```html
<!-- file: src/components/Badge.html -->
<span class="badge badge-{pp.props.tone ?? 'info'} {pp.props.class ?? ''}">{pp.props.label}</span>
```

```html
<!-- file: src/app/index.html -->
<main>
    <x-badge label="New" tone="success"></x-badge>
    <x-badge label="{count} items" class="wide"></x-badge>
    <script>
        const count = 3;
    </script>
</main>
```

Everything on a tag is a prop (`user-name` is `pp.props.userName`), except
`key`, `pp-ref` and `slot`, and a value keeps its JavaScript type (a bare
attribute is `true`). Nothing lands on the component's root by itself:
it writes what it wants (`class="… {pp.props.class ?? ''}"`, or `{...rest}`).

## Pass props on

```html
<!-- file: src/components/Button.html -->
<button class="btn btn-{tone ?? 'plain'}" {...rest} onclick="onPress?.()">
    <slot />
    <script>
        const { tone, onPress, children, ...rest } = pp.props;
    </script>
</button>
```

```html
<!-- file: src/app/index.html -->
<main>
    <x-button tone="danger" type="button" aria-label="Delete it" on-press="{() => setGone(true)}">Delete</x-button>
    <p>{gone ? "Gone" : "Here"}</p>
    <script>
        const [gone, setGone] = pp.state(false);
    </script>
</main>
```

On an element a spread writes one attribute per key, and no handler: a
function in it is left out, so write each handler by name (`onclick="onPress?.()"`).
On a component's tag, `<x-button {...rest}>`, every key is a prop, callbacks
included. What is written by name wins over the same key of the spread.

## Hand values to the children

```html
<!-- file: src/components/List.html -->
<ul>
    <template pp-for="(row, i) in pp.props.rows">
        <li key="{row.id}"><slot row="{row}" index="{i}" /></li>
    </template>
</ul>
```

```html
<!-- file: src/app/index.html -->
<main>
    <x-list rows="{users}">
        <template let="row, index"><b>{index + 1}. {row.name}{suffix}</b></template>
    </x-list>
    <script>
        const users = [{ id: 7, name: "Ada" }, { id: 8, name: "Grace" }];
        const suffix = "!";
    </script>
</main>
```

React's render prop: the `<slot>` hands the values, `let` names the ones the
children take, and everything else they read is their own file's. For a named
slot, `<template slot="cell" let="row">`.

## Choose a component by a value

```html
<!-- file: src/components/Note.html -->
<p class="note">{pp.props.text}</p>
```

```html
<!-- file: src/components/Alert.html -->
<p class="alert" role="alert">{pp.props.text}</p>
```

```html
<!-- file: src/app/index.html -->
<!-- import { Note, Alert } from "@/components" -->
<main>
    <x-dynamic is="{kind}" text="Saved"></x-dynamic>
    <button onclick="setKind('Alert')">Louder</button>
    <script>
        const [kind, setKind] = pp.state("Note");
    </script>
</main>
```

`is` is a binding that gives the component's name; the other props and the
children are the chosen component's. Another name mounts another component,
fresh. The import comment is what sends a component the page names only by
value: a name the page was not sent renders nothing, with a `[PP-WARN]`.

## Local state

```html
<!-- file: src/app/index.html -->
<main>
    <button onclick="setCount((n) => n + 1)">Clicked {count} times</button>
    <script>
        const [count, setCount] = pp.state(0);
    </script>
</main>
```

A setter takes the next value or a function of the last one, and replaces the
value: spread an object to change a field, `setUser({ ...user, name })`. The
same value (`Object.is`) renders nothing, so never change an array or object
in place. `pp.state(() => load())` computes the first value once.

A handler is JavaScript in the scope of the file: `event` is the event and
`this` the element.

## Derived value

```html
<!-- file: src/app/index.html -->
<main>
    <p>{visible.length} of {items.length} match</p>
    <script>
        const items = ["apple", "apricot", "banana"];
        const [query] = pp.state("ap");
        const visible = pp.memo(() => items.filter((item) => item.includes(query)), [query]);
    </script>
</main>
```

A value that is cheap to compute is a plain `const`; `pp.memo` keeps one
that is not, or one whose identity matters.

## Side effect

```html
<!-- file: src/app/index.html -->
<main>
    <p>{seconds}s</p>
    <script>
        const [seconds, setSeconds] = pp.state(0);
        pp.effect(() => {
            const timer = setInterval(() => setSeconds((s) => s + 1), 1000);
            return () => clearInterval(timer);
        }, []);
    </script>
</main>
```

`[]` runs an effect once, and no list runs it after every render. The effect
returns its cleanup or nothing: it is never `async`, so call an async function
inside it. An effect with dependencies runs again when they change: its cleanup first,
reading the props the effect ran with, so `return () => leave(pp.props.room)`
leaves the room that `join(pp.props.room)` joined. Everywhere else `pp.props`
is the newest props, also in a callback that runs later. To follow an
outside store, subscribe in an effect and keep the snapshot in state:

```html
<!-- file: src/app/index.html -->
<main>
    <p>{online ? "Online" : "Offline"}</p>
    <script>
        const [online, setOnline] = pp.state(navigator.onLine);
        pp.effect(() => {
            const update = () => setOnline(navigator.onLine);
            addEventListener("online", update);
            addEventListener("offline", update);
            return () => {
                removeEventListener("online", update);
                removeEventListener("offline", update);
            };
        }, []);
    </script>
</main>
```

## Tell the parent

```html
<!-- file: src/components/Picker.html -->
<div class="picker">
    <button onclick="pp.props.onPick('tea')">Tea</button>
    <button onclick="pp.props.onPick('coffee')">Coffee</button>
</div>
```

```html
<!-- file: src/app/index.html -->
<main>
    <x-picker on-pick="{(drink) => setPicked(drink)}"></x-picker>
    <p>Picked: {picked}</p>
    <script>
        const [picked, setPicked] = pp.state("nothing");
    </script>
</main>
```

A callback prop is one stable function across renders. A component that
wants plain JavaScript to hear it too dispatches a native event from its own
script: `root.current.dispatchEvent(new CustomEvent("pick", { bubbles: true }))`.

## Offer methods

A prop is for what is true over time (open, selected, value). A method is
for a one-time command (focus, play, scroll), or for plain JavaScript.

```html
<!-- file: src/components/Search.html -->
<label>
    Search <input pp-ref="input">
    <script>
        const input = pp.ref(null);
        pp.imperativeHandle(pp.props.handle, () => ({ focusInput: () => input.current.focus() }), []);
    </script>
</label>
```

```html
<!-- file: src/app/index.html -->
<main>
    <x-search handle="{search}"></x-search>
    <button onclick="search.current.focusInput()">Find</button>
    <script>
        const search = pp.ref(null);
    </script>
</main>
```

The handle is callable on the element too:
`document.querySelector("x-search").focusInput()`.

## Share down the tree

```html
<!-- file: src/components/ThemeName.html -->
<span class="theme-name">
    {theme}
    <script>
        const theme = pp.context(globalThis.Theme);
    </script>
</span>
```

```html
<!-- file: src/app/index.html -->
<main>
    <globalThis.Theme.Provider value="{theme}">
        <x-theme-name></x-theme-name>
    </globalThis.Theme.Provider>
    <button onclick="setTheme(theme === 'dark' ? 'light' : 'dark')">Toggle</button>
    <script>
        globalThis.Theme ??= pp.createContext("light");
        const [theme, setTheme] = pp.state("dark");
    </script>
</main>
```

A context shared by several files lives where all of them can reach it. A
layout's provider around its `<slot />` reaches the page and the layouts in it. A provider can be
a loop's row, `<template pp-for="row in rows"><Theme.Provider value="{row.theme}">…`, and
each row then provides its own value.

## Expose state to CSS

```html
<!-- file: src/components/Disclosure.html -->
<section class="disclosure {open ? 'open' : ''}" data-state="{open ? 'open' : 'closed'}">
    <button onclick="setOpen(!open)">{pp.props.label}</button>
    <div hidden="{!open}"><slot /></div>
    <script>
        const [open, setOpen] = pp.state(false);
    </script>
</section>
```

```html
<!-- file: src/app/index.html -->
<main>
    <x-disclosure label="Details"><p>More text.</p></x-disclosure>
</main>
```

Until the runtime has defined a component's tag, its element is
`:not(:defined)`, as any custom element is before its class. Hide it until
then, in the page's CSS, so its markup does not show unrendered:

```css
:not(:defined) { visibility: hidden; }        /* every component */
x-disclosure:not(:defined) { visibility: hidden; } /* or one */
```

`visibility` keeps the space the element takes, so nothing moves when it
shows. A plain element is always `:defined`; only a custom element waits.

## Style a component

```html
<!-- file: src/components/Price.html -->
<span class="amount">
    {pp.props.value}
    <style>
        .amount { font-variant-numeric: tabular-nums; color: green; }
    </style>
</span>
```

```html
<!-- file: src/app/index.html -->
<main>
    <x-price value="12.50"></x-price>
</main>
```

A component's own `<style>` is adopted once and scoped to its tag
(`@scope (x-price)`); page CSS styles the component too. It is plain CSS, so
a value that changes goes in the markup: `style="--level: {level}"`. A `<style>` in a page or
a layout styles the whole page.

## Accessibility

```html
<!-- file: src/components/Toggle.html -->
<button role="switch" aria-checked="{on ? 'true' : 'false'}" aria-label="{pp.props.label}" onclick="setOn(!on)">
    {on ? "On" : "Off"}
    <script>
        const [on, setOn] = pp.state(false);
    </script>
</button>
```

```html
<!-- file: src/app/index.html -->
<main>
    <x-toggle label="Dark mode"></x-toggle>
</main>
```

## Catch errors

```html
<!-- file: src/components/Profile.html -->
<p class="profile">{pp.props.user.name}</p>
```

```html
<!-- file: src/app/index.html -->
<main>
    <p>{error ? "Something went wrong: " + error.message : "All good"}</p>
    <button id="break" onclick="setUser(null)">Break it</button>
    <button onclick="setUser({ name: 'Ada' }); reset()">Try again</button>
    <x-profile user="{user}"></x-profile>
    <script>
        const [user, setUser] = pp.state({ name: "Ada" });
        const [error, reset] = pp.errorBoundary();
    </script>
</main>
```

A component whose script calls `pp.errorBoundary()` catches what is thrown by
the scripts, bindings, effects and cleanups below it, and by its own, and
shows what it chooses. What an event handler throws, or an `await` rejects
with, is not caught: `try` it there and keep the error in state. `error` is what
was thrown; a thrown `null`, `0` or `""` comes as an Error that says so, so
`error ? … : …` always tells a failure. `reset()` shows the children again.

## Pages and layouts

```html
<!-- file: src/app/layout.html -->
<div class="shell">
    <nav><a href="/">Home</a> <a href="/users/42">User 42</a></nav>
    <slot />
</div>
```

```html
<!-- file: src/app/index.html -->
<main>
    <h1>Home</h1>
</main>
```

A folder under `src/app/` is a URL segment and its `index.html` the page:
`src/app/users/[id]/index.html` is `/users/42`. `[...parts]` takes the rest of
the path, `[[...parts]]` also none of it, `(group)` adds no segment and
`_private` is never a page. A `layout.html` wraps every page below its folder
and places it at `<slot />`. A `loading.html` stands where the page is while a
page below its folder loads: plain HTML, with no script, binding or component.
`src/app/not-found.html` is the 404 page. Pages and layouts are components
like any other, except that they have no tag.

## Start a component later

```html
<!-- file: src/components/Comments.html -->
<section class="comments">
    <button onclick="setOpen(!open)">{open ? "Hide" : "Show"} comments</button>
    <script>
        const [open, setOpen] = pp.state(false);
    </script>
</section>
```

```html
<!-- file: src/app/index.html -->
<main>
    <article>A long article.</article>
    <div data-pp-hydrate="visible">
        <x-comments></x-comments>
    </div>
</main>
```

When the server sent a component's HTML with the page, that HTML is on screen
before the component runs. Under `data-pp-hydrate="visible"` its script and
effects then wait until it scrolls into view, or is clicked, focused or typed
in, which the component still hears. Each component below the element waits
for itself. One with no server HTML, as after a navigation, starts at once.
Keep what must run from the start (a timer, a shortcut) outside.

## Query values

```html
<!-- file: src/app/index.html -->
<main>
    <p>{term}</p>
    <p>{tags.join(", ")}</p>
    <script>
        const query = pp.searchParams();
        const term = query.get("q") ?? "All";
        const tags = query.getAll("tag");
    </script>
</main>
```

The read-only query snapshot follows navigation. Missing keys return
`null`, an empty value returns `""`, and repeated keys keep their order.
Copy with `new URLSearchParams(query.toString())` before editing. Use a link
or `pp.redirect` to navigate. A direct history write sends no notification.

## Route parameters

```html
<!-- file: src/app/index.html -->
<main>
    <p>{label}</p>
    <script>
        const { id } = pp.params();
        const label = typeof id === "string" ? id : "All products";
    </script>
</main>
```

A backend can include `"params":{"id":"42","parts":["one","two"]}` in the
app description. Use decoded strings for dynamic segments and arrays for
catch-alls. Omit absent optional segments. The hook returns an immutable
snapshot with no inherited keys. A route without parameters returns an
empty object. Like `pp.pathname()`, both hooks belong at the top of the script.

## Current path

```html
<!-- file: src/app/index.html -->
<nav>
    <a href="/" aria-current="{path === '/' ? 'page' : null}">Home</a>
    <script>
        const path = pp.pathname();
    </script>
</nav>
```

Read `const path = pp.pathname();` at the top of a component script. A
shared layout can mark its active link with `aria-current="{path === '/docs' ? 'page' : null}"`.
The hook returns the browser pathname, excluding the query and fragment.
It updates after a successful app navigation, including Back and Forward.
A query-only change keeps the same value. Direct history writes do not
notify the router.

## A unique id

```html
<!-- file: src/components/Field.html -->
<div class="field">
    <label for="{id}">{pp.props.label}</label>
    <input id="{id}" name="{pp.props.name}">
    <script>
        const id = pp.id();
    </script>
</div>
```

```html
<!-- file: src/app/index.html -->
<main>
    <x-field label="Email" name="email"></x-field>
</main>
```

## Forms

A control is a native control inside the component. Components are light
DOM, so the page's `<form>` submits, validates and resets it.

```html
<!-- file: src/app/index.html -->
<main>
    <form onsubmit="submit(event)">
        <x-field label="Name" name="name"></x-field>
        <input value="{email}" oninput="setEmail(event.target.value.trim())">
        <button>Send</button>
    </form>
    <script>
        const [email, setEmail] = pp.state("");
        function submit(event) {
            event.preventDefault();
        }
    </script>
</main>
```

```html
<!-- file: src/components/Field.html -->
<label class="field">{pp.props.label} <input name="{pp.props.name}"></label>
```

`value="{x}"` is the control's property, written whenever it differs from
`x`, also when the handler did not take what was typed; `checked="{x}"` is
the same for a checkbox and a radio. A plain `value="text"` is HTML's own
default, which a reset returns to, while a controlled field shows its state
again after the reset. In a field whose handler rewrites what is typed (upper
case, digits only), the caret stays where the typing left it.
A `<select>` is controlled the same way, by `value="{x}"` on the select (an
array of values for `<select multiple>`); a `selected` on an `<option>` is
HTML's default selection.

## Modals, menus

```html
<!-- file: src/components/Modal.html -->
<dialog pp-ref="dialog" onclose="pp.props.onClose()">
    <slot />
    <button onclick="pp.props.onClose()">Close</button>
    <script>
        const dialog = pp.ref(null);
        pp.effect(() => {
            if (pp.props.open && !dialog.current.open) dialog.current.showModal();
            if (!pp.props.open && dialog.current.open) dialog.current.close();
        }, [pp.props.open]);
    </script>
</dialog>
```

```html
<!-- file: src/app/index.html -->
<main>
    <button onclick="setOpen(true)">Open</button>
    <x-modal open="{open}" on-close="{() => setOpen(false)}"><p>Hello.</p></x-modal>
    <button popovertarget="{menuId}">Menu</button>
    <ul id="{menuId}" popover><li>One</li><li>Two</li></ul>
    <script>
        const [open, setOpen] = pp.state(false);
        const menuId = pp.id();
    </script>
</main>
```

The browser's top layer gives focus, Escape and the backdrop.

## Call the server

```html
<!-- file: src/app/index.html -->
<main>
    <form onsubmit="save(event)">
        <input name="email">
        <small>{errors.email?.[0]}</small>
        <button disabled="{busy}">Save</button>
    </form>
    <p>{status}</p>
    <script>
        const [busy, setBusy] = pp.state(false);
        const [status, setStatus] = pp.state("");
        const [errors, setErrors] = pp.state({});
        async function save(event) {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            setBusy(true);
            setErrors({});
            try {
                const user = await pp.rpc("save_user", data);
                setStatus("Saved " + user.email);
            } catch (error) {
                setErrors(error.errors ?? {});
                setStatus(error.message);
            } finally {
                setBusy(false);
            }
        }
    </script>
</main>
```

`pp.rpc(name, payload, options)` calls a function the server offers, and
answers with its JSON. The payload is an object or a `FormData`; with a `File`
in it, it is sent as an upload. A refused call throws an error with `message`,
`status` (401, 422…), `errors` (messages by field, `{ email: ["…"] }`),
`requestId` and `body`. When the server answers with a redirect, the page
goes there.

| Option | What it does |
|---|---|
| `abortPrevious: true` | Replaces this component's previous call of the same function (a search as you type) |
| `signal` | An `AbortSignal` that stops the call |
| `onStream(chunk)` | Each chunk of a streamed answer; the call then resolves with nothing |
| `onStreamComplete()` | The stream has ended |
| `onStreamError(error)` | Takes any failure of the call, which then does not throw |
| `onUploadProgress({ loaded, total, percent })`, `onUploadComplete()` | Progress of an upload that holds a file |
| `url`, `csrfUrl`, `credentials` | Where the call goes, when not the current path |

A call made with `abortPrevious` or `signal` that was stopped resolves
`{ cancelled: true }`, so read that first:

```js
const found = await pp.rpc("search", { query }, { abortPrevious: true });
if (!found.cancelled) setResults(found);
```

Any other call still on its way when its component goes never answers: the
code after its `await` does not run for a component that is gone.

## Open a socket

```html
<!-- file: src/app/index.html -->
<main>
    <template pp-for="(line, i) in lines"><p key="{i}">{line}</p></template>
    <button onclick="chat.current.send({ text: 'Hi' })">Say hi</button>
    <script>
        const [lines, setLines] = pp.state([]);
        const chat = pp.ref(null);
        pp.effect(() => {
            chat.current = pp.socket("chat", { room: "lobby" }, {
                onMessage: (message) => setLines((all) => [...all, message.text]),
                onError: (error) => setLines((all) => [...all, error.message]),
            });
            return () => chat.current.close();
        }, []);
    </script>
</main>
```

A socket is not closed with its component: open it in an effect and close it
in the cleanup, as above. The handle has `send(value)`, `close()` and
`readyState`. A connection that drops is opened again by itself, with the same
arguments, and what `send` is given meanwhile goes out then; `send` answers
`false` when the socket is closed for good or 256 values already wait. What the
server sent while the connection was down is lost: fetch it again in
`onOpen({ reconnected })` when `reconnected` is `true`. `onClose` and
`onReconnecting` say what the connection does, and `reconnect: false` turns
the reopening off.

## Navigate

```html
<!-- file: src/app/index.html -->
<main>
    <a href="/orders">Orders</a>
    <button onclick="open({ id: 7 })">Order 7</button>
    <script>
        function open(order) {
            pp.redirect("/orders/" + order.id);
        }
    </script>
</main>
```

A link to a page of the app, and `pp.redirect`, navigate without a reload.
A navigation that starts while another is loading takes its place.
Every layout the next page shares with this one (the same file at the same
place, unchanged) stays mounted: its state, effects, refs and elements, a
typed value and a scroll position among them. What its `<slot />` holds is
the next page's, which always mounts anew, also for the same file with other
params.

`pp.redirect(url)` adds a history entry, as a link does. A page that only
sends the reader on (a guard, a moved page, a form that saved) writes
`pp.redirect("/login", { replace: true })`: the next page takes this one's
place in the history, so Back goes to the page before instead of here again.

For a scrolling pane that the page rebuilds, write the same
`<nav id="sidebar" data-preserve-scroll="true">` on both pages. A push
carries its horizontal and vertical offsets even when the element is replaced.
Back and Forward still use each history entry's saved positions.

A link stays the browser's when it leads to another origin, or has `target`,
`download` or `rel="external"`, or when its click handler calls
`event.preventDefault()`. The document hears each navigation as
`pp:navigation:start`, `pp:navigation:complete` and `pp:navigation:error`, with
the `url` in `event.detail`: what a progress bar listens to, in an effect.

## Rules that keep a component right

- **A `pp` hook is called at the top of the script**, in the same order at
  every render: never in an `if`, a loop, a handler or a callback. That is
  every name of the table but `pp.props`, `pp.createContext`, `pp.rpc`,
  `pp.socket` and `pp.redirect`.
- **A file's `<script>` goes in its root.** Children read the script of the
  file they are written in, so a tag's children and a loop's rows hold
  markup only.
- **A live element carries what its author wrote.** What the renderer needs
  for itself (a component's id, its props, a row's `key`) is private state
  on the element, never an attribute to write or read back.
- **A prop is read where it is used.** `pp.props.open` follows the parent;
  keep state only for what the component itself decides.
- **A component tells its parent through a callback prop**,
  `on-pick="{(value) => …}"`, called as `pp.props.onPick(value)`.
- **A tag is its file.** `<x-card>` is `Card.html` wherever it is written;
  `<!-- import { Card as InfoCard } from "@/components/ui" -->` gives it
  another name.
- **The `pp` of a script is the API of the table above.** A React hook it does
  not have (`pp.callback`, `pp.reducer`) is refused with what to use instead.

`npm run check:app` reads the files without running them and says, with the
line and what to write: a tag no file is or two files share, a `<script>` out
of place, handler text on a component's tag, a bound `selected`, a React
hook's name or form default, a layout with no `<slot />`, a `loading.html` with
something to run, and markup that is no tree. The rest shows when the page
runs, as `[PP-ERROR]` and `[PP-WARN]` in the console, each naming the component,
its file and the fix.

## Another library's element

A hyphenated tag that is no component file is another library's custom
element, written as HTML: `selected-item="{item}"` is its `selectedItem`
property when it defines one (or the value is an object or function), else
the attribute; `onitem-change="…"` handles its `item-change` event. Give such
libraries their own prefix, not `x-`.
