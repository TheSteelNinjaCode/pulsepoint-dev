import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { $, click, createAppHarness, settle, text } from "./fixtures/app-harness.js";

// Every example in AUTHORING.md is a set of complete files: each section's
// files are mounted as an app, render with nothing said in the console, and
// leave no binding unresolved. A few also do what their text says.

const app = createAppHarness();
afterEach(() => {
  app.teardown();
  vi.unstubAllGlobals();
});

/** The server of the socket example: what the page opened, and what it was sent. */
class FakeSocket {
  static last: FakeSocket;
  readonly sent: unknown[] = [];
  closed = false;
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  constructor(readonly url: string) {
    FakeSocket.last = this;
  }
  send(frame: string) {
    this.sent.push(JSON.parse(frame));
  }
  close() {
    this.closed = true;
  }
}

/** What a section's example needs before it is mounted. */
const world: Record<string, () => void> = {
  "Open a socket": () => vi.stubGlobal("WebSocket", FakeSocket),
};

// Read as LF whatever the checkout wrote (`core.autocrlf` makes it CRLF on Windows).
const page = readFileSync(path.resolve(__dirname, "../../AUTHORING.md"), "utf8").replace(/\r\n/g, "\n");

/** Each `## ` section's files, by path, from its ```html blocks headed `<!-- file: … -->`. */
const sections = page
  .split(/^## /m)
  .slice(1)
  .map((section) => {
    const title = section.slice(0, section.indexOf("\n")).trim();
    const files: Record<string, string> = {};
    for (const block of section.matchAll(/```html\n([\s\S]*?)```/g)) {
      const file = /^<!-- file: (\S+) -->\n/.exec(block[1]);
      if (file) {
        // A section may show a page twice (two takes on one need): each is its own app.
        if (files[file[1]] !== undefined && file[1] === "src/app/index.html") files[`${file[1]}#2`] = block[1];
        else files[file[1]] = block[1];
      }
    }
    return { title, files };
  })
  .filter(({ files }) => Object.keys(files).length > 0);

/** What a section's example does, beyond rendering. */
const behaviour: Record<string, () => Promise<void>> = {
  "Show a value": async () => {
    expect(text("h1")).toBe("Hello, Ada");
    expect($("h1").className).toBe("title big");
    expect($("img").getAttribute("src")).toBe("/avatars/7.png");
  },
  Repeat: async () => {
    expect([...document.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["1. Write it", "2. Ship it"]);
  },
  "Show only sometimes": async () => {
    expect($(".details")).toBeNull();
    expect($(".hint").hidden).toBe(false);
    await click("button");
    expect(text(".details")).toBe("Made when it opens, gone when it closes.");
    expect($(".hint").hidden).toBe(true);
    await click("button");
    expect($(".details")).toBeNull();
  },
  "Pass props on": async () => {
    const button = $("button");
    expect([button.className, button.getAttribute("type"), button.getAttribute("aria-label")]).toEqual(["btn btn-danger", "button", "Delete it"]);
    await click("button");
    expect(text("main > p")).toBe("Gone");
  },
  "Hand values to the children": async () => {
    expect([...document.querySelectorAll("li b")].map((b) => b.textContent)).toEqual(["1. Ada!", "2. Grace!"]);
  },
  "Choose a component by a value": async () => {
    expect(text(".note")).toBe("Saved");
    await click("button");
    expect($(".note")).toBeNull();
    expect(text(".alert")).toBe("Saved");
  },
  "Style a component": async () => {
    expect(text(".amount")).toContain("12.50");
  },
  "Pages and layouts": async () => {
    expect(text(".shell h1")).toBe("Home");
  },
  "Start a component later": async () => {
    await click("button");
    expect(text("button")).toBe("Hide comments");
  },
  "Call the server": async () => {
    const answers = [
      new Response(JSON.stringify({ error: "Check the form", errors: { email: ["Required"] } }), { status: 422 }),
      new Response(JSON.stringify({ email: "ada@example.com" }), { status: 200, headers: { "Content-Type": "application/json" } }),
    ];
    const bodies: unknown[] = [];
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      if (init.method === "GET") return new Response("");
      bodies.push(JSON.parse(init.body as string));
      return answers.shift()!;
    });
    const submit = async () => {
      $("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await settle();
      await settle();
    };
    await submit();
    expect(text("small")).toBe("Required");
    expect(text("main > p")).toBe("Check the form");
    $<HTMLInputElement>("input").value = "ada@example.com";
    await submit();
    expect(text("small")).toBe("");
    expect(text("main > p")).toBe("Saved ada@example.com");
    expect(bodies).toEqual([{ email: "" }, { email: "ada@example.com" }]);
  },
  "Open a socket": async () => {
    const socket = FakeSocket.last;
    expect(new URL(socket.url).searchParams.get("name")).toBe("chat");
    socket.onopen!();
    await click("button");
    expect(socket.sent).toEqual([{ room: "lobby" }, { text: "Hi" }]);
    socket.onmessage!({ data: JSON.stringify({ text: "Welcome" }) });
    await vi.waitFor(() => expect(text("main > p")).toBe("Welcome"));
    app.teardown();
    expect(socket.closed).toBe(true);
  },
  "Reach an element": async () => {
    expect(document.activeElement).toBe($("input"));
  },
  "Take children": async () => {
    expect(text("header h2")).toBe("Welcome");
    expect(text(".card > p")).toBe("Children read the file they are written in.");
  },
  "Read what the parent passed": async () => {
    expect([...document.querySelectorAll(".badge")].map((badge) => [badge.className.trim(), badge.textContent])).toEqual([
      ["badge badge-success", "New"],
      ["badge badge-info wide", "3 items"],
    ]);
  },
  "Local state": async () => {
    await click("button");
    expect(text("button")).toBe("Clicked 1 times");
  },
  "Derived value": async () => {
    expect(text("p")).toBe("2 of 3 match");
  },
  "Tell the parent": async () => {
    await click(".picker button:last-child");
    expect(text("main > p")).toBe("Picked: coffee");
  },
  "Offer methods": async () => {
    await click("main > button");
    expect(document.activeElement).toBe($("x-search input"));
    (document.activeElement as HTMLElement).blur();
    (document.querySelector("x-search") as HTMLElement & { focusInput(): void }).focusInput();
    expect(document.activeElement).toBe($("x-search input"));
  },
  "Share down the tree": async () => {
    expect(text(".theme-name")).toBe("dark");
    await click("main > button");
    expect(text(".theme-name")).toBe("light");
  },
  "Expose state to CSS": async () => {
    expect($(".disclosure").getAttribute("data-state")).toBe("closed");
    await click(".disclosure button");
    expect($(".disclosure").className.trim()).toBe("disclosure open");
    expect($(".disclosure").getAttribute("data-state")).toBe("open");
  },
  Accessibility: async () => {
    await click("button");
    expect($("button").getAttribute("aria-checked")).toBe("true");
    expect($("button").getAttribute("aria-label")).toBe("Dark mode");
  },
  "Catch errors": async () => {
    expect(text("main > p")).toBe("All good");
    await click("#break");
    expect(text("main > p")).toMatch(/^Something went wrong: /);
    app.console.length = 0;
  },
  "A unique id": async () => {
    const input = $("input");
    expect(input.id).not.toBe("");
    expect($("label").getAttribute("for")).toBe(input.id);
  },
  Forms: async () => {
    const form = $("form") as HTMLFormElement;
    expect([...form.elements].map((el) => (el as HTMLInputElement).name || el.localName)).toEqual(["name", "input", "button"]);
  },
};

describe("AUTHORING.md", () => {
  it("covers every row of its table", () => {
    const rows = [...page.matchAll(/^\| \[([^\]]+)\]\(#/gm)].map((m) => m[1]);
    expect(rows).toHaveLength(30);
    for (const row of rows) expect(sections.map(({ title }) => title)).toContain(row);
  });

  it("hides an element until its tag is defined, with the rule the live app uses", async () => {
    const rule = ":not(:defined) { visibility: hidden; }";
    expect(page).toContain(rule);
    expect(readFileSync(path.resolve(__dirname, "../../public/index.html"), "utf8")).toContain(rule);

    // A component's element is defined once it mounts; another custom
    // element is not until its own class is, and a plain element always is.
    app.mount({
      "src/components/Disclosure.html": `<section><slot /></section>`,
      "src/app/index.html": `<main><x-disclosure>x</x-disclosure><x-waiting></x-waiting><b></b></main>`,
    });
    await settle();
    const undefinedNow = [...document.querySelectorAll("main :not(:defined)")].map((el) => el.localName);
    expect(undefinedNow).toEqual(["x-waiting"]);
  });

  for (const { title, files } of sections) {
    const pages = Object.keys(files).filter((file) => file.startsWith("src/app/index.html"));
    for (const pageFile of pages) {
      it(`${title}${pageFile.endsWith("#2") ? " (second example)" : ""}`, async () => {
        const mounted: Record<string, string> = {};
        for (const [file, content] of Object.entries(files)) if (!file.startsWith("src/app/index.html")) mounted[file] = content;
        mounted["src/app/index.html"] = files[pageFile];
        world[title]?.();
        app.mount(mounted);
        await settle();
        expect(app.console).toEqual([]);
        expect(document.body.textContent).not.toMatch(/\{[^}]*\}/);
        if (pageFile === "src/app/index.html") await behaviour[title]?.();
        expect(app.console).toEqual([]);
      });
    }
  }
});
