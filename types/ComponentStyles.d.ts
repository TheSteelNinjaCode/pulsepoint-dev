/**
 * A component's own `<style>`: one adopted stylesheet per document, each
 * component's rules wrapped in `@scope (<its tags>) { … }`, so they reach its
 * element's subtree and nothing else, while page CSS still styles it (light
 * DOM: no Shadow DOM). The element carries nothing for it; the scope is its
 * tag, which is how the element is written.
 *
 * A browser with no `@scope` (before Chrome 118, Safari 17.4, Firefox 146)
 * takes no such rule: the `<style>` then stays where it is written, as for a
 * root the parser places itself, and styles the whole page. That is said
 * once with `[PP-WARN]`.
 */
/**
 * Adopts `css` scoped to the elements named `tags`. False when the text does
 * not parse as a scope's body; the caller then leaves its `<style>` in place.
 */
export declare function scopeStyle(tags: readonly string[], css: string): boolean;
/** Gives `doc`, which a component moved to, the scoped rules so far. */
export declare function adoptComponentStyles(doc: Document): void;
/** Drops every scoped rule and the page's sheet; for test isolation. */
export declare function resetComponentStyles(): void;
