import "./pp-utilities.js";

// The following global names have already been declared elsewhere in the project:
// - pp: Used for the Reactive Core functionality.

// Imports goes here --Start
import { createGlobalSingleton } from "./global-functions.js";
import { mergeTailwindClasses } from "./tailwind-merge.js";

createGlobalSingleton("twMerge", mergeTailwindClasses);


// Imports goes here --End

const pp = (globalThis as any).pp;

if (document.readyState !== "loading") {
	pp?.mount?.();
} else {
	document.addEventListener(
		"DOMContentLoaded",
		() => pp?.mount?.(),
		{ once: true },
	);
}
