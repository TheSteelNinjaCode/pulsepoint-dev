/**
 * What a component's tag hands the component, as one record: the props its
 * writer wrote, evaluated where they are written, as `createElement(Card,
 * { title, onPick, ...rest })` is in React. A render names the record on the
 * tag's element once (`TAG_RECORD`); no prop is an attribute of its own.
 */
export type TagProps = Record<string, unknown>;
/** The name a spread travels under in a tag's pairs, as its author writes it. */
export declare const SPREAD = "...";
/**
 * The record of one tag from its pairs, `name, value, …` in the order
 * written. A `{...object}` spreads every key of the object, as in JSX; a
 * prop written by name wins over the same key, wherever it is written, and
 * `children` and `key` are the tag's own and are never spread.
 */
export declare function tagProps(pairs: readonly unknown[]): TagProps;
/** A prop written as text around bindings (`label="Hi {name}!"`), joined as an attribute's is. */
export declare function joinText(parts: readonly unknown[]): string;
