/**
 * Vitest setup: make the WHATWG stream classes available in every test pool.
 *
 * Browsers expose these globally and the runtime relies on them (streamed
 * `pp.rpc` responses are read through `ReadableStream`). The default `forks`
 * pool inherits them from Node, but a VM-context pool (`vmThreads`/`vmForks`)
 * builds the jsdom global without them, while still exposing Node's `Response`.
 * Filling the gap from `node:stream/web` keeps them interoperable with that
 * `Response`, since both come from Node's own implementation. Existing globals
 * are never overwritten.
 */
import * as webStreams from "node:stream/web";

const STREAM_GLOBALS = [
  "ReadableStream",
  "ReadableStreamDefaultReader",
  "ReadableByteStreamController",
  "WritableStream",
  "TransformStream",
  "TextEncoderStream",
  "TextDecoderStream",
  "ByteLengthQueuingStrategy",
  "CountQueuingStrategy",
] as const;

const target = globalThis as Record<string, unknown>;

for (const name of STREAM_GLOBALS) {
  if (typeof target[name] === "undefined") {
    Object.defineProperty(target, name, {
      value: webStreams[name],
      writable: true,
      configurable: true,
    });
  }
}
