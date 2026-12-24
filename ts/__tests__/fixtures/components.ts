import { namedNode } from "../../ComponentTree.js";

// A test that names a component by the id the runtime minted reads it the
// way a message does (`namedNode`); the runtime itself reaches a component
// from its element or along the tree.

/** The mounted component the runtime named `id`, if it is still mounted. */
export const instanceNamed = (id: string | null | undefined): any =>
  id ? namedNode(id) : undefined;

/** The scope the component named `id` last rendered with. */
export const scopeNamed = (id: string | null | undefined): Record<string, any> | undefined =>
  instanceNamed(id)?.latestScope;
