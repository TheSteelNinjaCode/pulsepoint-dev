// @ts-check
// An application module, checked against dist/pp.d.ts (`npm run typecheck`).
// Every line marked @ts-expect-error must stay an error: the declarations
// are only useful if they catch these mistakes.

/** @param {PulsePoint.RuntimeSocketHandle} socket */
export function greet(socket) {
  socket.send({ type: "hello" });
  // @ts-expect-error a handle has no `emit`.
  socket.emit("hello");
}

export async function load() {
  /** @type {number[] | void} */
  const values = await pp.rpc("series", { points: 64 });
  const handle = pp.socket("office", {}, {
    onMessage: (message) => console.log(message),
    onOpen: ({ reconnected }) => console.log(reconnected),
  });
  handle.close();
  // @ts-expect-error hooks belong to a component's own script.
  pp.state(0);
  // @ts-expect-error `reconnect` is a boolean.
  pp.socket("office", {}, { reconnect: "yes" });
  return values;
}

/** @param {PulsePoint.RefObject<HTMLCanvasElement>} canvas */
export function size(canvas) {
  return canvas.current?.width ?? 0;
}

// Modules often reach the runtime through `globalThis`.
export function viaGlobal() {
  return globalThis.pp.socket("office");
}
