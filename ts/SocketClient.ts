import { nativeInputUpdateScheduler } from "./StateUpdateScheduler.js";
/**
 * The browser half of a server socket.
 *
 * `pp.socket(name, args, handlers)` opens one WebSocket to the server's
 * socket endpoint, names the function in the `name` query parameter, and
 * sends the arguments as the connection's first frame — one JSON object,
 * exactly the payload `pp.rpc` would have posted. Every frame after that is
 * one JSON value, in either direction.
 *
 * The arguments travel in a frame rather than the URL on purpose: a URL is
 * logged by every proxy on the way, and an argument is data.
 *
 * A frame of the shape `{"error": "…"}` (that key alone) is reserved by the
 * wire: it is how the server reports a failure inside an open connection,
 * where no HTTP status line exists any more. It is routed to `onError`
 * rather than `onMessage`, followed by the server closing. With no `onError`
 * a failure is a console error, as a rejected `pp.rpc` nobody catches is.
 *
 * ## Staying connected
 *
 * A quiet connection is not a dead one, so the handle keeps itself alive the
 * way Socket.IO does:
 *
 * - **Heartbeat.** Every `heartbeatInterval` ms an open connection sends
 *   `{"__pp": "ping"}`; the server answers `{"__pp": "pong"}`. If no frame at
 *   all arrives within `heartbeatTimeout` of a ping, the connection is
 *   treated as dead — a laptop that slept, a proxy that dropped it — and
 *   replaced. Control frames (an object whose only key is `__pp`) never reach
 *   `onMessage`.
 * - **Reconnect.** A connection that ends for any reason other than the ones
 *   below is reopened with exponential backoff and jitter, the arguments
 *   frame is sent again, and `send` calls made meanwhile are buffered and
 *   flushed after it. The server function runs again from the top for the
 *   new connection, exactly as it did for the first.
 * - **No reconnect** after `handle.close()`, after a `{"error": …}` frame
 *   (the server refused or the function failed — trying again would fail
 *   again), after a 1000 close (the function returned: the conversation is
 *   over), or after a policy close (1003, 1007, 1008, 1009, 1010).
 * - The browser's `online` event and a hidden tab becoming visible again
 *   skip the backoff wait, and verify an open connection with a ping.
 *
 * Messages the server sent while the connection was down are not replayed:
 * a page that must not miss one should re-fetch what it needs in `onOpen`
 * when `info.reconnected` is true.
 */

export type SocketCloseInfo = {
  code: number;
  reason: string;
  wasClean: boolean;
  /** True when the handle is about to reconnect; false when it is done. */
  willReconnect: boolean;
};

export type SocketOptions = {
  /** The endpoint to connect to. Defaults to the framework's own. */
  url?: string;
  /** Every successful open; `reconnected` is false only for the first. */
  onOpen?: (info: { reconnected: boolean }) => void;
  onMessage?: (message: any) => void;
  /**
   * Handshake refusals (as an HTTP-level close) and server error frames.
   * Without it, each is logged as an error in the console.
   */
  onError?: (error: Error) => void;
  /** Every closed connection, including one about to be replaced. */
  onClose?: (info: SocketCloseInfo) => void;
  /** A reconnect is scheduled `delay` ms from now. */
  onReconnecting?: (info: { attempt: number; delay: number }) => void;
  /** Reopen after an unexpected close. Default true. */
  reconnect?: boolean;
  /** First backoff delay in ms. Default 1000. */
  reconnectDelay?: number;
  /** Backoff ceiling in ms. Default 30000. */
  reconnectDelayMax?: number;
  /** Give up after this many consecutive failed attempts. Default Infinity. */
  maxReconnectAttempts?: number;
  /** Ping period in ms; 0 disables the heartbeat. Default 25000. */
  heartbeatInterval?: number;
  /** How long to wait for any frame after a ping, in ms. Default 20000. */
  heartbeatTimeout?: number;
};

export type SocketHandle = {
  /**
   * Queue one JSON value. While reconnecting the value is buffered and sent
   * once the connection is back. Returns false once the handle is closed
   * for good, or when the buffer is full.
   */
  send: (value: any) => boolean;
  /** Close for good: no reconnect follows. */
  close: (code?: number, reason?: string) => void;
  /** Mirrors WebSocket.readyState; CONNECTING while waiting to reconnect. */
  readonly readyState: number;
};

// PulsePoint is the runtime speaking this wire, whichever server framework
// sits behind it — so the endpoint carries the runtime's name, and every
// backend serves the same path.
const DEFAULT_PATH = "/__pulsepoint/ws";

const CONTROL_KEY = "__pp";
const PING_FRAME = JSON.stringify({ [CONTROL_KEY]: "ping" });

// Frames `send` may hold while the connection is down. Past this `send`
// answers false rather than growing memory for a server that may never
// come back.
const MAX_PENDING = 256;

// Close codes after which reopening cannot help: the server ended the
// conversation (1000) or rejected what this client sent.
const FINAL_CLOSE_CODES = new Set([1000, 1003, 1007, 1008, 1009, 1010]);

// WebSocket.readyState values for the moments no WebSocket exists: waiting
// to reconnect, and closed for good.
const CONNECTING = 0;
const CLOSED = 3;

/** The reserved failure frame: a JSON object whose only key is `error`. */
function errorOf(value: any): string | null {
  if (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).length === 1 &&
    typeof value.error === "string"
  ) {
    return value.error;
  }
  return null;
}

/** A heartbeat frame: a JSON object whose only key is `__pp`. */
function isControl(value: any): boolean {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).length === 1 &&
    CONTROL_KEY in value
  );
}

/** What `SocketClient.active` holds: anything the reset path can close. */
type Closable = { close: (code?: number, reason?: string) => void };

export class SocketClient {
  private readonly active = new Set<Closable>();

  connect(
    functionName: string,
    args: Record<string, any> = {},
    options: SocketOptions = {},
  ): SocketHandle {
    const url = new URL(options.url ?? DEFAULT_PATH, window.location.origin);
    url.searchParams.set("name", functionName);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    const target = url.toString();
    const argsFrame = JSON.stringify(args ?? {});

    const shouldReconnect = options.reconnect !== false;
    const baseDelay = Math.max(0, options.reconnectDelay ?? 1000);
    const maxDelay = Math.max(baseDelay, options.reconnectDelayMax ?? 30000);
    const maxAttempts = options.maxReconnectAttempts ?? Infinity;
    const heartbeatInterval = Math.max(0, options.heartbeatInterval ?? 25000);
    const heartbeatTimeout = Math.max(1, options.heartbeatTimeout ?? 20000);

    // Frames queued while no connection is open; flushed after the argument
    // frame, so `pp.socket(…).send(…)` on one line just works, and so does a
    // send made mid-reconnect.
    const pending: string[] = [];

    let ws: WebSocket | null = null;
    let open = false;
    let everOpened = false;
    let finished = false;
    let attempt = 0;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let pingTimer: ReturnType<typeof setInterval> | null = null;
    let pongTimer: ReturnType<typeof setTimeout> | null = null;

    const fail = (error: Error) => {
      if (options.onError) {
        options.onError(error);
        return;
      }
      console.error(
        `[PP-ERROR] Socket "${functionName}" failed and has no onError, so the ` +
          `page shows nothing of it: ${error.message}\nPass onError in the ` +
          `options of pp.socket("${functionName}", …) and say it on the page.`,
      );
    };

    const stopHeartbeat = () => {
      if (pingTimer !== null) clearInterval(pingTimer);
      if (pongTimer !== null) clearTimeout(pongTimer);
      pingTimer = null;
      pongTimer = null;
    };

    const ping = () => {
      if (!ws || !open) return;
      try {
        ws.send(PING_FRAME);
      } catch {
        return;
      }
      // Any frame at all proves the peer is alive; only silence after a
      // ping counts against it.
      if (pongTimer === null) {
        pongTimer = setTimeout(() => {
          pongTimer = null;
          if (ws) drop(ws, 1006, "heartbeat timeout");
        }, heartbeatTimeout);
      }
    };

    const startHeartbeat = () => {
      stopHeartbeat();
      if (heartbeatInterval > 0) pingTimer = setInterval(ping, heartbeatInterval);
    };

    const detach = (socket: WebSocket) => {
      socket.onopen = null;
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;
    };

    const onWindowWake = () => {
      if (finished) return;
      if (retryTimer !== null) {
        // Waiting out a backoff: the network or the tab just came back, so
        // try now instead.
        clearTimeout(retryTimer);
        retryTimer = null;
        openSocket();
      } else if (open) {
        // Timers were throttled while hidden; confirm the connection now
        // rather than at the next scheduled ping.
        ping();
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") onWindowWake();
    };

    const release = () => {
      finished = true;
      stopHeartbeat();
      if (retryTimer !== null) clearTimeout(retryTimer);
      retryTimer = null;
      pending.length = 0;
      this.active.delete(controller);
      window.removeEventListener("online", onWindowWake);
      document.removeEventListener("visibilitychange", onVisibility);
    };

    /**
     * One connection ended. Report it, then either schedule the next one or
     * release the handle.
     */
    const ended = (
      code: number,
      reason: string,
      wasClean: boolean,
      final: boolean,
    ) => {
      open = false;
      ws = null;
      stopHeartbeat();

      const nextAttempt = attempt + 1;
      const willReconnect =
        !finished && !final && shouldReconnect && nextAttempt <= maxAttempts;

      options.onClose?.({ code, reason, wasClean, willReconnect });

      if (!willReconnect) {
        release();
        return;
      }

      attempt = nextAttempt;
      const exp = Math.min(maxDelay, baseDelay * 2 ** (attempt - 1));
      // Full jitter over the upper half, so a server restart is not met by
      // every tab reconnecting in the same millisecond.
      const delay = Math.round(exp / 2 + Math.random() * (exp / 2));
      options.onReconnecting?.({ attempt, delay });
      retryTimer = setTimeout(() => {
        retryTimer = null;
        openSocket();
      }, delay);
    };

    /** Abandon a connection that stopped answering and move on at once. */
    const drop = (socket: WebSocket, code: number, reason: string) => {
      detach(socket);
      try {
        socket.close(4000, reason);
      } catch {}
      ended(code, reason, false, false);
    };

    const openSocket = () => {
      if (finished) return;
      const socket = new WebSocket(target);
      ws = socket;
      let sawError = false;

      socket.onopen = () => {
        // The first frame is the payload, always — the server waits for it
        // before calling the function, `{}` included.
        socket.send(argsFrame);
        open = true;
        const reconnected = everOpened;
        everOpened = true;
        attempt = 0;
        for (const frame of pending.splice(0)) socket.send(frame);
        startHeartbeat();
        options.onOpen?.({ reconnected });
      };

      socket.onmessage = (event) => {
        if (pongTimer !== null) {
          clearTimeout(pongTimer);
          pongTimer = null;
        }
        if (typeof event.data !== "string") return; // A JSON wire has no binary.

        let value: any = event.data;
        try {
          value = JSON.parse(event.data);
        } catch {
          // Not JSON: hand the text through as it is, the way the rpc stream
          // reader does, rather than dropping a frame someone sent.
        }

        if (isControl(value)) return;

        const failure = errorOf(value);
        if (failure !== null) {
          sawError = true;
          fail(new Error(failure));
          return;
        }
        // Every message reaches the handler, but the renders the state it
        // sets are committed once per animation frame: a socket that sends
        // faster than the page can render coalesces instead of building a
        // backlog the browser never pushes back on.
        nativeInputUpdateScheduler.runWithDeferral(true, () =>
          options.onMessage?.(value),
        );
      };

      socket.onerror = () => {
        // The browser reports no detail here by design. The close event that
        // follows carries what little there is, so the readable message is
        // built there; this only covers the first connection never opening.
        // A failed reconnect is reported through onClose/onReconnecting
        // instead of repeating the same error on every attempt.
        if (!open && !sawError && !everOpened && attempt === 0) {
          fail(
            new Error(
              `Socket "${functionName}" could not connect. The server refuses ` +
                `unknown names, cross-origin pages, and — for auth sockets — ` +
                `missing sessions before the connection opens.`,
            ),
          );
        }
      };

      socket.onclose = (event) => {
        detach(socket);
        const final = sawError || FINAL_CLOSE_CODES.has(event.code);
        ended(event.code, event.reason, event.wasClean, final);
      };
    };

    const controller: Closable = {
      close: (code?: number, reason?: string) => {
        const socket = ws;
        const wasFinished = finished;
        release();
        if (socket) {
          detach(socket);
          try {
            socket.close(code ?? 1000, reason);
          } catch {}
        }
        if (!wasFinished) {
          open = false;
          ws = null;
          options.onClose?.({
            code: code ?? 1000,
            reason: reason ?? "",
            wasClean: true,
            willReconnect: false,
          });
        }
      },
    };

    this.active.add(controller);
    window.addEventListener("online", onWindowWake);
    document.addEventListener("visibilitychange", onVisibility);
    openSocket();

    return {
      send: (value: any) => {
        if (finished) return false;
        const frame = JSON.stringify(value);
        if (!open || !ws) {
          if (pending.length >= MAX_PENDING) return false;
          pending.push(frame);
          return true;
        }
        try {
          ws.send(frame);
          return true;
        } catch {
          return false;
        }
      },
      close: controller.close,
      get readyState() {
        if (ws) return ws.readyState;
        return finished ? CLOSED : CONNECTING;
      },
    };
  }
}
