/**
 * Writes dist/pp.d.ts (`npm run types:app`): the one declaration file an
 * application ships beside the bundle so its own JavaScript modules can be
 * type-checked (`// @ts-check`) against the runtime they call.
 *
 * It is generated from types/ — the declarations `npm run types` emits from
 * the source — so it cannot drift from the runtime: the hooks and utility
 * types are copied into a `PulsePoint` namespace, and the global `pp` a
 * module sees is declared as the page-level runtime. Hooks (`pp.state`,
 * `pp.effect`, …) exist only inside a component's own script, which is not a
 * module a checker reads, so the global deliberately does not offer them.
 */
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const types = path.join(root, "types");

/** `export interface Name … }` blocks, copied whole. */
function interfaces(file: string, names: string[]): string {
  const source = readFileSync(path.join(types, file), "utf8");
  return names
    .map((name) => {
      const match = source.match(new RegExp(`export interface ${name}\\b[\\s\\S]*?\\n}`));
      if (!match) throw new Error(`${file} declares no interface ${name}`);
      return match[0];
    })
    .join("\n");
}

const runtime = readFileSync(path.join(types, "ComponentRuntime.d.ts"), "utf8")
  .split("\n")
  .filter((line) => !line.startsWith("import ") && line.trim() !== "export {};")
  .join("\n")
  // Inside an ambient namespace a `declare` modifier is not allowed.
  .replace(/^export declare /gm, "export ");

const body = [interfaces("HooksSystem.d.ts", ["RefObject"]), runtime]
  .join("\n")
  .split("\n")
  .map((line) => (line ? `  ${line}` : line))
  .join("\n");

const output = `// PulsePoint v2 — type declarations for an application's own JavaScript.
// Generated from the runtime's declarations; do not edit.
//
// In a module under public/js/, start the file with \`// @ts-check\` and the
// global \`pp\` and the \`PulsePoint\` types are checked against the runtime:
//
//   /** @param {PulsePoint.RuntimeSocketHandle} socket */
//   function listen(socket) { socket.send({ type: "hello" }); }

declare namespace PulsePoint {
${body}
}

/**
 * The page-level runtime: rpc, sockets, navigation. Hooks such as
 * \`pp.state\` belong to a component's own \`<script>\`, not to a module.
 */
declare var pp: PulsePoint.RuntimeUtilityAPI;

interface Window {
  pp: PulsePoint.RuntimeUtilityAPI;
}
`;

mkdirSync(path.join(root, "dist"), { recursive: true });
writeFileSync(path.join(root, "dist", "pp.d.ts"), output);
console.log("Application declarations written to dist/pp.d.ts");
