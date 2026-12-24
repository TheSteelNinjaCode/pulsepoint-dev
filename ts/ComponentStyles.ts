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

const rules: string[] = [];
const ruleSet = new Set<string>();
const sheets = new WeakMap<Document, CSSStyleSheet>();

/** Whether this browser takes an `@scope` rule; asked once, when a rule is refused. */
let scopeSupported: boolean | undefined;
let noScopeSaid = false;

function supportsScope(): boolean {
  if (scopeSupported === undefined) {
    try {
      new CSSStyleSheet().insertRule("@scope (a) {}", 0);
      scopeSupported = true;
    } catch {
      scopeSupported = false;
    }
  }
  return scopeSupported;
}

function sayNoScope(): void {
  if (noScopeSaid) return;
  noScopeSaid = true;
  console.warn(
    "[PP-WARN] This browser has no CSS @scope: a component's <style> stays where it is written and styles the whole page. Prefix its selectors with the component's tag (x-card .title), or style components from the page's CSS.",
  );
}

const escapeTag = (tag: string): string => tag.replace(/[^a-z0-9-]/g, "\\$&");

/**
 * Adopts `css` scoped to the elements named `tags`. False when the text does
 * not parse as a scope's body; the caller then leaves its `<style>` in place.
 */
export function scopeStyle(tags: readonly string[], css: string): boolean {
  const rule = `@scope (${tags.map(escapeTag).join(", ")}) {\n${css}\n}`;
  if (ruleSet.has(rule)) return true;
  const sheet = sheetOf(document);
  if (sheet === undefined) return false;
  try {
    sheet.insertRule(rule, sheet.cssRules.length);
  } catch {
    if (!supportsScope()) sayNoScope();
    return false;
  }
  ruleSet.add(rule);
  rules.push(rule);
  return true;
}

function sheetOf(doc: Document): CSSStyleSheet | undefined {
  let sheet = sheets.get(doc);
  if (sheet !== undefined) return sheet;
  const Sheet = doc.defaultView?.CSSStyleSheet ?? CSSStyleSheet;
  try {
    sheet = new Sheet();
    for (const rule of rules) sheet.insertRule(rule, sheet.cssRules.length);
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
  } catch {
    return undefined;
  }
  sheets.set(doc, sheet);
  return sheet;
}

/** Gives `doc`, which a component moved to, the scoped rules so far. */
export function adoptComponentStyles(doc: Document): void {
  if (rules.length > 0) sheetOf(doc);
}

/** Drops every scoped rule and the page's sheet; for test isolation. */
export function resetComponentStyles(): void {
  const sheet = sheets.get(document);
  if (sheet !== undefined) {
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter((adopted) => adopted !== sheet);
    sheets.delete(document);
  }
  rules.length = 0;
  ruleSet.clear();
  scopeSupported = undefined;
  noScopeSaid = false;
}
