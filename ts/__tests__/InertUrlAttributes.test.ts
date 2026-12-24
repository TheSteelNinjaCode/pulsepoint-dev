import { afterEach, describe, expect, it } from "vitest";

import { createAppHarness, settle } from "./fixtures/app-harness.js";

const app = createAppHarness();

const URL_ATTRS = ["src", "srcset", "sizes", "imagesrcset", "imagesizes", "poster"];

const attrs = (id: string) => {
  const el = document.getElementById(id)!;
  return { src: el.getAttribute("src"), srcset: el.getAttribute("srcset") };
};

const parkedAttributes = () =>
  Array.from(document.body.querySelectorAll("*")).flatMap((el) =>
    el.getAttributeNames().filter((name) => name.startsWith("pp-inert-")),
  );

/**
 * Every raw `{...}` URL value that was connected to the document at any point.
 * The browser parses `srcset` (and fetches `src`) the moment one is, logging
 * "Failed parsing 'srcset' attribute value" / "Dropped srcset candidate".
 * Records arrive after the synchronous mount rewrote the values, so the
 * attribute `oldValue` is what reveals a raw value that was briefly live.
 */
function watchRawUrlAttributes() {
  const seen: string[] = [];
  const check = (el: Element) => {
    for (const name of URL_ATTRS) {
      const value = el.getAttribute(name);
      if (value?.includes("{")) seen.push(`${name}="${value}"`);
    }
  };
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === "attributes") {
        if (record.oldValue?.includes("{")) {
          seen.push(`${record.attributeName}="${record.oldValue}"`);
        }
        continue;
      }
      record.addedNodes.forEach((node) => {
        if (node.nodeType !== Node.ELEMENT_NODE) return;
        check(node as Element);
        (node as Element).querySelectorAll("*").forEach(check);
      });
    }
  });
  observer.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeOldValue: true,
    attributeFilter: URL_ATTRS,
  });
  return {
    take() {
      for (const record of observer.takeRecords()) {
        if (record.type === "attributes" && record.oldValue?.includes("{")) {
          seen.push(`${record.attributeName}="${record.oldValue}"`);
        }
        record.addedNodes.forEach((node) => {
          if (node.nodeType !== Node.ELEMENT_NODE) return;
          check(node as Element);
          (node as Element).querySelectorAll("*").forEach(check);
        });
      }
      observer.disconnect();
      return seen;
    },
  };
}

/**
 * Every `<img>` that stood in the page's document with a raw `{...}` `src`
 * at the microtask after it got there, connected or not. A browser starts
 * fetching an image's `src` then, as soon as the image is in a document
 * with a window: one the runtime builds and never connects still requests
 * the binding's text. jsdom fetches nothing, so this reads the DOM calls.
 */
function watchAdoptedRawSrc() {
  const seen: string[] = [];
  const restore: Array<() => void> = [];
  const check = (node: unknown) => {
    if (!(node instanceof Node) || !("querySelectorAll" in node)) return;
    const root = node as ParentNode & Node;
    const images = [...(root instanceof HTMLImageElement ? [root] : []), ...root.querySelectorAll("img")];
    for (const image of images) {
      queueMicrotask(() => {
        const src = image.getAttribute("src");
        if (image.ownerDocument === document && src?.includes("{")) seen.push(src);
      });
    }
  };
  const wrap = (proto: object, name: string) => {
    const target = proto as Record<string, (...args: unknown[]) => unknown>;
    const original = target[name];
    target[name] = function (this: unknown, ...args: unknown[]) {
      const result = original.apply(this, args);
      check(this);
      args.forEach(check);
      return result;
    };
    restore.push(() => (target[name] = original));
  };
  wrap(Node.prototype, "appendChild");
  wrap(Node.prototype, "insertBefore");
  wrap(Element.prototype, "append");
  wrap(Element.prototype, "prepend");
  wrap(Element.prototype, "replaceChildren");
  return {
    async take() {
      await Promise.resolve();
      restore.forEach((undo) => undo());
      return [...new Set(seen)];
    },
  };
}

describe("raw {...} URL attributes in component markup", () => {
  afterEach(() => app.teardown());

  /** A layout that holds the page at its slot, as `src/app/layout.html` does. */
  const LAYOUT = `<main><slot /></main>`;

  it("mounts the layout page with evaluated src/srcset and no raw value ever live", async () => {
    const watcher = watchRawUrlAttributes();

    app.mount({
      "src/components/FormOne.html": `<div>
        <img id="main" srcset="{preview ? '' : item.imageSrcSet}" src="{preview ? preview : blank}" sizes="96px" alt="">
        <script>
          const blank = "/blank.gif";
          const item = { imageSrcSet: "/a.jpg 320w, /b.jpg 640w" };
          const [preview, setPreview] = pp.state("");
        </script>
      </div>`,
      "src/components/FormTwo.html": `<div>
        <img id="photo" srcset="{item.set ? item.set : ''}" src="{item.src ? item.src : '/blank.gif'}" alt="">
        <script>const item = pp.props.product || {};</script>
      </div>`,
      "src/components/Panel.html": `<!-- import FormTwo from "./FormTwo.html" -->
      <section>
        <div hidden="{!open}"><x-form-two product="{editing}"></x-form-two></div>
        <button id="open" onclick="show()">open</button>
        <script>
          const [open, setOpen] = pp.state(false);
          const [editing, setEditing] = pp.state(null);
          function show() { setEditing({ set: "/x.jpg 1x", src: "/x.jpg" }); setOpen(true); }
        </script>
      </section>`,
      "src/app/layout.html": `<!-- import FormOne from "@/components/FormOne.html" -->
        <main><x-form-one></x-form-one><slot /></main>`,
      "src/app/index.html": `<!-- import Panel from "@/components/Panel.html" -->
        <div><x-panel></x-panel><script>const [title] = pp.state("page");</script></div>`,
    });

    expect(attrs("main")).toEqual({
      src: "/blank.gif",
      srcset: "/a.jpg 320w, /b.jpg 640w",
    });
    expect(attrs("photo")).toEqual({ src: "/blank.gif", srcset: "" });
    expect(parkedAttributes()).toEqual([]);

    (document.getElementById("open") as HTMLButtonElement).click();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(attrs("photo")).toEqual({ src: "/x.jpg", srcset: "/x.jpg 1x" });
    expect(document.querySelectorAll("#photo")).toHaveLength(1);
    expect(parkedAttributes()).toEqual([]);
    expect(watcher.take()).toEqual([]);
  });

  it("children placed at a component's slot never connect a raw src", async () => {
    // Children authored by the page but placed inside a child component,
    // with the page itself inside the layout.
    const watcher = watchRawUrlAttributes();

    app.mount({
      "src/components/Chip.html": `<div class="chip"><slot /></div>`,
      "src/app/layout.html": LAYOUT,
      "src/app/index.html": `<!-- import Chip from "@/components/Chip.html" -->
        <section>
          <x-chip><img id="slotted" src="{cover ? cover : '/blank.gif'}" poster="{cover}" alt=""></x-chip>
          <button id="set" onclick="setCover('/c.png')">set</button>
          <script>const [cover, setCover] = pp.state("");</script>
        </section>`,
    });

    expect(document.getElementById("slotted")!.getAttribute("src")).toBe("/blank.gif");
    (document.getElementById("set") as HTMLButtonElement).click();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(document.getElementById("slotted")!.getAttribute("src")).toBe("/c.png");
    expect(parkedAttributes()).toEqual([]);
    expect(watcher.take()).toEqual([]);
  });

  it("children placed at a scripted component's slot never fetch a raw src", async () => {
    // The component around the children has a script and bindings of its
    // own, so it mounts as a scope of its own, apart from the page's.
    const watcher = watchRawUrlAttributes();
    const adopted = watchAdoptedRawSrc();

    app.mount({
      "src/components/Frame.html": `<figure class="frame"><slot /><figcaption>{caption}</figcaption>
        <script>const [caption] = pp.state("framed");</script></figure>`,
      "src/app/layout.html": LAYOUT,
      "src/app/index.html": `<!-- import Frame from "@/components/Frame.html" -->
        <section>
          <x-frame><img id="slotted" src="{cover ? cover : '/blank.gif'}" alt=""><span>{cover}</span></x-frame>
          <button id="set" onclick="setCover('/c.png')">set</button>
          <script>const [cover, setCover] = pp.state("");</script>
        </section>`,
    });

    expect(document.getElementById("slotted")!.getAttribute("src")).toBe("/blank.gif");
    expect(await adopted.take()).toEqual([]);
    (document.getElementById("set") as HTMLButtonElement).click();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(document.getElementById("slotted")!.getAttribute("src")).toBe("/c.png");
    expect(parkedAttributes()).toEqual([]);
    expect(watcher.take()).toEqual([]);
  });

  it("a page projected through a layout shell's slot never connects a raw src", async () => {
    // A layout whose shell component receives the page as children: the page
    // is placed at the shell's slot, which the layout fills from its own.
    const watcher = watchRawUrlAttributes();

    app.mount({
      "src/components/Shell.html": `<div>
        <nav><span>{label}</span></nav>
        <main><slot /></main>
        <script>const [label] = pp.state("shell");</script>
      </div>`,
      "src/components/Agent.html": `<section>
        <span class="look"><img id="slotted" src="{video?.look?.url || ''}" alt=""></span>
        <button id="load" onclick="setVideo({ look: { url: '/look.png' } })">load</button>
        <script>const [video, setVideo] = pp.state(null);</script>
      </section>`,
      "src/app/layout.html": `<!-- import Shell from "@/components/Shell.html" -->
        <x-shell><slot /></x-shell>`,
      "src/app/index.html": `<!-- import Agent from "@/components/Agent.html" -->
        <div><x-agent></x-agent></div>`,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(document.getElementById("slotted")!.getAttribute("src")).toBe("");
    (document.getElementById("load") as HTMLButtonElement).click();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(document.getElementById("slotted")!.getAttribute("src")).toBe("/look.png");
    expect(parkedAttributes()).toEqual([]);
    expect(watcher.take()).toEqual([]);
  });

  it("loop rows of a scripted child never connect the child's raw src", async () => {
    const watcher = watchRawUrlAttributes();

    app.mount({
      "src/components/Thumb.html": `<div>
        <img class="thumb" src="{pp.props.item?.url || '/blank.gif'}" alt="">
        <script>const ready = true;</script>
      </div>`,
      "src/app/index.html": `<!-- import Thumb from "@/components/Thumb.html" -->
        <section>
          <template pp-for="item in items"><x-thumb key="{item.id}" item="{item}"></x-thumb></template>
          <button id="add" onclick="setItems([...items, { id: items.length + 1, url: '/t.png' }])">add</button>
          <script>const [items, setItems] = pp.state([{ id: 1, url: '/a.png' }]);</script>
        </section>`,
    });
    (document.getElementById("add") as HTMLButtonElement).click();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(
      Array.from(document.querySelectorAll(".thumb")).map((img) => img.getAttribute("src")),
    ).toEqual(["/a.png", "/t.png"]);
    expect(parkedAttributes()).toEqual([]);
    expect(watcher.take()).toEqual([]);
  });

  it("a component's own template still sees the real attribute names", async () => {
    app.mount({
      "src/components/Card.html": `<div>
        <video id="v" poster="{cover}" src="{clip}"></video>
        <script>const cover = "/c.png"; const clip = "/c.mp4";</script>
      </div>`,
      "src/app/index.html": `<!-- import Card from "@/components/Card.html" -->
        <main><x-card></x-card></main>`,
    });
    await settle();

    const video = document.getElementById("v")!;
    expect(video.getAttribute("poster")).toBe("/c.png");
    expect(video.getAttribute("src")).toBe("/c.mp4");
    expect(parkedAttributes()).toEqual([]);
  });
});
