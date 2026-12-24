/**
 * Loaded by the live test page served compiled, before the runtime boots: the
 * dev server compiled the routes' code ahead of time into `/_pp/client.js`
 * (settings/client-compiler.ts), a classic script that ran before this module
 * and left the registry on `globalThis.__pp_client`. Nothing is compiled in
 * the browser, so the page runs without `'unsafe-eval'`. Never part of the
 * runtime bundle.
 */
import { registerClient, type ClientRegistry } from "../ClientCode.js";

registerClient((globalThis as { __pp_client?: ClientRegistry }).__pp_client ?? {});
