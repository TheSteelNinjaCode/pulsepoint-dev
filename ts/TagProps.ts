/**
 * What a component's tag hands the component, as one record: the props its
 * writer wrote, evaluated where they are written, as `createElement(Card,
 * { title, onPick, ...rest })` is in React. A render names the record on the
 * tag's element once (`TAG_RECORD`); no prop is an attribute of its own.
 */
export type TagProps = Record<string, unknown>;

const camelNames = new Map<string, string>();
function camel(name: string): string {
  if (!name.includes("-")) return name;
  let known = camelNames.get(name);
  if (known === undefined) {
    known = name.replace(/-([a-z0-9])/g, (_all, char: string) => char.toUpperCase());
    camelNames.set(name, known);
  }
  return known;
}

/** The name a spread travels under in a tag's pairs, as its author writes it. */
export const SPREAD = "...";

/**
 * The record of one tag from its pairs, `name, value, …` in the order
 * written. A `{...object}` spreads every key of the object, as in JSX; a
 * prop written by name wins over the same key, wherever it is written, and
 * `children` and `key` are the tag's own and are never spread.
 */
export function tagProps(pairs: readonly unknown[]): TagProps {
  const props: TagProps = {};
  let spread: unknown;
  for (let index = 0; index + 1 < pairs.length; index += 2) {
    const name = pairs[index] as string;
    if (name === SPREAD) spread = pairs[index + 1];
    else props[camel(name)] = pairs[index + 1];
  }
  if (spread !== null && typeof spread === "object") {
    for (const name of Object.keys(spread)) {
      if (name === "children" || name === "key" || name in props) continue;
      props[name] = (spread as TagProps)[name];
    }
  }
  return props;
}

/** A prop written as text around bindings (`label="Hi {name}!"`), joined as an attribute's is. */
export function joinText(parts: readonly unknown[]): string {
  let text = "";
  for (const part of parts) {
    if (typeof part === "boolean" || part == null) continue;
    text += Array.isArray(part) ? part.join("") : String(part);
  }
  return text;
}
