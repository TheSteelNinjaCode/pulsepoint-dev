import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setMark } from "../TagMarks.js";

import { registerClient, resetClientCode } from "../ClientCode.js";
import { resetPulsePointInstance } from "../test-reset.js";
import {
  resetTrustedTypesPolicy,
  setScriptText,
  trustedAttribute,
} from "../TrustedTypes.js";

import { mountComponent } from "./fixtures/mount-renderer.js";
import { destroyMounted, forgetNames } from "../ComponentTree.js";
/**
 * jsdom has no Trusted Types, so this suite stands one in: every sink the
 * browser guards under `require-trusted-types-for 'script'` throws on a plain
 * string, as an enforcing browser does, and only the `pulsepoint` policy may
 * be created (`trusted-types pulsepoint`).
 */
class TrustedValue {
  constructor(
    readonly kind: string,
    private readonly value: string,
  ) {}
  toString() {
    return this.value;
  }
}

const restorers: Array<() => void> = [];

function guard(kind: string, value: unknown): string {
  if (!(value instanceof TrustedValue) || value.kind !== kind) {
    throw new TypeError(`This document requires '${kind}' assignment.`);
  }
  return String(value);
}

function patchSetter(proto: object, property: string, check: (self: any, value: any) => any) {
  const descriptor = Object.getOwnPropertyDescriptor(proto, property)!;
  Object.defineProperty(proto, property, {
    ...descriptor,
    set(value) {
      descriptor.set!.call(this, check(this, value));
    },
  });
  restorers.push(() => Object.defineProperty(proto, property, descriptor));
}

function enforceTrustedTypes() {
  const attributeType = (tag: string, name: string) => {
    if (/^on/i.test(name)) return "TrustedScript";
    if (tag === "iframe" && name === "srcdoc") return "TrustedHTML";
    if (tag === "script" && name === "src") return "TrustedScriptURL";
    return null;
  };
  (globalThis as any).trustedTypes = {
    getAttributeType: attributeType,
    createPolicy(name: string, rules: Record<string, (value: string) => string>) {
      if (name !== "pulsepoint") throw new TypeError(`Policy "${name}" disallowed.`);
      return {
        createHTML: (value: string) => new TrustedValue("TrustedHTML", rules.createHTML(value)),
        createScript: (value: string) =>
          new TrustedValue("TrustedScript", rules.createScript(value)),
        createScriptURL: (value: string) =>
          new TrustedValue("TrustedScriptURL", rules.createScriptURL(value)),
      };
    },
  };

  patchSetter(Element.prototype, "innerHTML", (_self, value) => guard("TrustedHTML", value));
  patchSetter(Node.prototype, "textContent", (self, value) =>
    self instanceof HTMLScriptElement ? guard("TrustedScript", value) : value,
  );

  const parse = DOMParser.prototype.parseFromString;
  DOMParser.prototype.parseFromString = function (value: any, type: DOMParserSupportedType) {
    return parse.call(this, guard("TrustedHTML", value), type);
  };
  restorers.push(() => (DOMParser.prototype.parseFromString = parse));

  const setAttribute = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function (name: string, value: any) {
    const kind = attributeType(this.localName, name);
    setAttribute.call(this, name, kind ? guard(kind, value) : value);
  };
  restorers.push(() => (Element.prototype.setAttribute = setAttribute));
}

describe("Trusted Types", () => {
  beforeEach(() => {
    forgetNames();
    resetClientCode();
    document.body.textContent = "";
    enforceTrustedTypes();
    resetTrustedTypesPolicy();
  });

  afterEach(() => {
    destroyMounted();
    forgetNames();
    resetPulsePointInstance();
    (globalThis as any).pp = null;
    resetClientCode();
    restorers.splice(0).reverse().forEach((restore) => restore());
    delete (globalThis as any).trustedTypes;
    resetTrustedTypesPolicy();
    document.body.innerHTML = "";
  });

  it("refuses a plain string at a guarded sink", () => {
    expect(() => {
      document.createElement("div").innerHTML = "<b>x</b>";
    }).toThrow(TypeError);
  });

  it("renders, loops, and handles events with every write going through the policy", async () => {
    registerClient({
      scripts: {
        list: (pp) => {
          const [picked, setPicked] = pp.state("none");
          return { pp, picked, setPicked, items: ["a", "b"] };
        },
      },
      handlers: {
        "setPicked(item)": function (scope) {
          return scope.setPicked(scope.item);
        },
      },
    });

    const host = document.createElement("div");
    // What a render writes on a component's element, held on it as the builder does.
    setMark(host, "trusted-list ");
    const script = document.createElement("script");
    script.setAttribute("pp-script", "list");
    host.append(script);
    // The fixture itself is written the way an enforcing page would allow.
    const fixture = new DOMParser().parseFromString(
      new TrustedValue(
        "TrustedHTML",
        `<output id="picked">{picked}</output>
         <template pp-for="item in items">
           <button key="{item}" data-item="{item}" onclick="{setPicked(item)}">{item}</button>
         </template>`,
      ) as unknown as string,
      "text/html",
    );
    host.append(...Array.from(fixture.body.childNodes));
    document.body.append(host);

    const component = mountComponent(host);
    (document.querySelector("[data-item='b']") as HTMLButtonElement).click();
    await Promise.resolve();

    expect(document.getElementById("picked")?.textContent).toBe("b");
    component.destroy();
  });

  it("types attribute writes and allows only same-origin script URLs", () => {
    const button = document.createElement("button");
    const script = document.createElement("script");

    expect(trustedAttribute(button, "onclick", "go()")).toBeInstanceOf(TrustedValue);
    expect(trustedAttribute(button, "title", "plain")).toBe("plain");
    expect(String(trustedAttribute(script, "src", "/js/app.js"))).toBe("/js/app.js");
    expect(() => trustedAttribute(script, "src", "https://evil.example/x.js")).toThrow(
      TypeError,
    );
  });

  it("never writes runnable script text", () => {
    const script = document.createElement("script");
    setScriptText(script, "");
    expect(() => setScriptText(script, "alert(1)")).toThrow(TypeError);

    const data = document.createElement("script");
    data.setAttribute("type", "application/json");
    setScriptText(data, "[1]");
    expect(data.textContent).toBe("[1]");
  });
});
