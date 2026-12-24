import { afterEach, describe, expect, it } from "vitest";

import { createAppHarness, settle, text } from "./fixtures/app-harness.js";

// `value="{x}"` writes the control's property whenever it differs from the
// value, also after an edit the handler did not take: a handler that keeps
// only digits leaves the state as it was, so nothing renders, and the field
// must still show the state, not the letter the user typed. While the edit's
// own render is pending the field is left alone, so typing is never eaten.

const app = createAppHarness();

afterEach(() => app.teardown());

/** What a user typing does: the browser changes the value and caret, then fires `input`. */
async function typeAt(input: HTMLInputElement | HTMLTextAreaElement, value: string, focus = true): Promise<void> {
  if (focus) input.focus();
  input.value = value;
  if (focus) input.setSelectionRange(value.length, value.length);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  await settle();
}

const DIGITS = `<main>
  <input id="n" value="{x}" oninput="setX(event.target.value.replace(/\\D/g, ''))">
  <p id="s">{x}</p>
  <script>const [x, setX] = pp.state("12");</script>
</main>`;

const field = () => document.querySelector("#n") as HTMLInputElement;

describe("a handler that rejects a character", () => {
  it("shows the state's value in the field the user is typing in, caret kept", async () => {
    app.mount({ "src/app/index.html": DIGITS });
    await settle();

    await typeAt(field(), "12a");
    expect([field().value, text("#s")]).toEqual(["12", "12"]);
    expect(field().selectionStart).toBe(2);

    await typeAt(field(), "123");
    await typeAt(field(), "123b");
    expect([field().value, text("#s")]).toEqual(["123", "123"]);
  });

  it("shows the state's value in a field that is not focused", async () => {
    app.mount({ "src/app/index.html": DIGITS });
    await settle();

    await typeAt(field(), "12a", false);
    expect([field().value, text("#s")]).toEqual(["12", "12"]);
  });

  it("shows what the handler made of the edit when it changes the text", async () => {
    app.mount({
      "src/app/index.html": `<main>
        <input id="n" value="{x}" oninput="setX(event.target.value.toUpperCase())">
        <script>const [x, setX] = pp.state("");</script>
      </main>`,
    });
    await settle();

    await typeAt(field(), "ab");
    expect(field().value).toBe("AB");
    expect(field().selectionStart).toBe(2);
  });

  it("does the same in a textarea, and in a field a child component renders", async () => {
    app.mount({
      "src/components/Digits.html": `<label><input class="d" value="{pp.props.value}"
        oninput="pp.props.onChange(event.target.value.replace(/\\D/g, ''))"></label>`,
      "src/app/index.html": `<!-- import Digits from "@/components/Digits.html" -->
      <main>
        <textarea id="t" value="{t}" oninput="setT(event.target.value.replace(/\\D/g, ''))"></textarea>
        <x-digits value="{d}" on-change="{(v) => setD(v)}"></x-digits>
        <script>
          const [t, setT] = pp.state("1");
          const [d, setD] = pp.state("2");
        </script>
      </main>`,
    });
    await settle();

    const area = document.querySelector("#t") as HTMLTextAreaElement;
    await typeAt(area, "1x");
    expect(area.value).toBe("1");

    const child = document.querySelector(".d") as HTMLInputElement;
    await typeAt(child, "2y");
    expect(child.value).toBe("2");
  });

  describe("typed in the middle of the text", () => {
    /** A keystroke at `at`: the character goes in there, and the caret ends after it. */
    async function keyAt(input: HTMLInputElement | HTMLTextAreaElement, at: number, typed: string): Promise<void> {
      input.focus();
      input.value = input.value.slice(0, at) + typed + input.value.slice(at);
      input.setSelectionRange(at + typed.length, at + typed.length);
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await settle();
    }
    const page = (start: string, clean: string) => ({
      "src/components/Field.html": `<label><input class="child" value="{pp.props.value}" oninput="pp.props.onChange(clean(event.target.value))"><script>const clean = (typed) => ${clean};</script></label>`,
      "src/app/index.html": `<main>
        <input id="n" value="{x}" oninput="setX(clean(event.target.value))">
        <textarea id="t" value="{x}" oninput="setX(clean(event.target.value))"></textarea>
        <x-field value="{x}" on-change="{(next) => setX(next)}"></x-field>
        <script>const [x, setX] = pp.state("${start}"); const clean = (typed) => ${clean};</script>
      </main>`,
    });
    const fields = () => [field(), document.querySelector("#t") as HTMLTextAreaElement, document.querySelector(".child") as HTMLInputElement];

    it("leaves the caret before the text that was already after it when the character is refused", async () => {
      app.mount(page("1234", `typed.replace(/\\D/g, "")`));
      await settle();
      for (const input of fields()) {
        await keyAt(input, 2, "x");
        expect([input.value, input.selectionStart, input.selectionEnd]).toEqual(["1234", 2, 2]);
      }
      await keyAt(field(), 0, "y");
      expect([field().value, field().selectionStart]).toEqual(["1234", 0]);
    });

    it("leaves the caret after the character when the handler rewrites it", async () => {
      app.mount(page("ABCD", `typed.toUpperCase()`));
      await settle();
      const [input, area, child] = fields();
      await keyAt(input, 2, "x");
      expect([input.value, input.selectionStart]).toEqual(["ABXCD", 3]);
      await keyAt(area, 1, "y");
      expect([area.value, area.selectionStart]).toEqual(["AYBXCD", 2]);
      await keyAt(child, 6, "z");
      expect([child.value, child.selectionStart]).toEqual(["AYBXCDZ", 7]);
    });

    it("leaves the caret after the character when a formatter puts a separator before it", async () => {
      app.mount(page("12", `typed.replace(/\\D/g, "").replace(/(\\d{2})(?=\\d)/g, "$1-")`));
      await settle();
      await keyAt(field(), 2, "3");
      expect([field().value, field().selectionStart]).toEqual(["12-3", 4]);
      await keyAt(field(), 1, "9");
      expect([field().value, field().selectionStart]).toEqual(["19-23", 2]);
    });
  });

  it("does the same in a component large enough that its input renders wait for a frame", async () => {
    const filler = Array.from({ length: 120 }, (_, i) => `<i>${i}</i>`).join("");
    app.mount({
      "src/app/index.html": `<main>
        <input id="n" value="{x}" oninput="setX(event.target.value.replace(/\\D/g, ''))">
        <p id="s">{x}</p>
        <div>${filler}</div>
        <script>const [x, setX] = pp.state("12");</script>
      </main>`,
    });
    await settle();

    await typeAt(field(), "123");
    await typeAt(field(), "123c");
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect([field().value, text("#s")]).toEqual(["123", "123"]);
  });
});
