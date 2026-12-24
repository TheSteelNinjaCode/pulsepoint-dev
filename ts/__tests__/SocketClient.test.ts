// The socket wire from the browser's side: where the connection goes, what
// the first frame is, and which frames reach which handler.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SocketClient } from "../SocketClient.js";
import { nativeInputUpdateScheduler } from "../StateUpdateScheduler.js";
import { resetSocketClient } from "../test-reset.js";

class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;

  url: string;
  readyState = FakeWebSocket.CONNECTING;
  sent: string[] = [];
  closed: Array<{ code?: number; reason?: string }> = [];

  onopen: (() => void) | null = null;
  onmessage: ((event: { data: any }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose:
    | ((event: { code: number; reason: string; wasClean: boolean }) => void)
    | null = null;

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }

  send(frame: string): void {
    if (this.readyState !== FakeWebSocket.OPEN) {
      throw new Error("not open");
    }
    this.sent.push(frame);
  }

  close(code?: number, reason?: string): void {
    this.closed.push({ code, reason });
    this.readyState = FakeWebSocket.CLOSED;
    this.onclose?.({ code: code ?? 1000, reason: reason ?? "", wasClean: true });
  }

  // Test-side controls.
  open(): void {
    this.readyState = FakeWebSocket.OPEN;
    this.onopen?.();
  }

  receive(data: string): void {
    this.onmessage?.({ data });
  }

  /** The server (or the network) ends the connection. */
  drop(code: number, reason = ""): void {
    this.readyState = FakeWebSocket.CLOSED;
    this.onclose?.({ code, reason, wasClean: code !== 1006 });
  }

  /** A handshake that never opens: error, then the 1006 close. */
  refuse(): void {
    this.readyState = FakeWebSocket.CLOSED;
    this.onerror?.();
    this.onclose?.({ code: 1006, reason: "", wasClean: false });
  }
}

describe("SocketClient", () => {
  let client: SocketClient;

  beforeEach(() => {
    FakeWebSocket.instances = [];
    vi.stubGlobal("WebSocket", FakeWebSocket as unknown as typeof WebSocket);
    client = new SocketClient();
  });

  afterEach(() => {
    resetSocketClient(client);
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const last = () => FakeWebSocket.instances.at(-1)!;

  it("connects to the endpoint with the name in the query", () => {
    client.connect("chat", { room: "lobby" });
    const url = new URL(last().url);
    expect(url.protocol).toBe("ws:");
    expect(url.pathname).toBe("/__pulsepoint/ws");
    expect(url.searchParams.get("name")).toBe("chat");
  });

  it("sends the arguments as the first frame, {} included", () => {
    client.connect("chat", { room: "lobby" });
    last().open();
    expect(last().sent[0]).toBe('{"room":"lobby"}');

    client.connect("feed");
    last().open();
    expect(last().sent[0]).toBe("{}");
  });

  it("keeps the arguments out of the URL", () => {
    client.connect("chat", { room: "secret-lobby" });
    expect(last().url).not.toContain("secret-lobby");
  });

  it("buffers sends until the connection opens, after the argument frame", () => {
    const handle = client.connect("chat", { room: "lobby" });
    expect(handle.send({ text: "early" })).toBe(true);
    expect(last().sent).toEqual([]);

    last().open();
    expect(last().sent).toEqual(['{"room":"lobby"}', '{"text":"early"}']);
  });

  it("parses frames as JSON for onMessage", () => {
    const seen: any[] = [];
    client.connect("chat", {}, { onMessage: (m) => seen.push(m) });
    last().open();
    last().receive('{"text":"hello"}');
    last().receive('"plain"');
    expect(seen).toEqual([{ text: "hello" }, "plain"]);
  });

  it("defers the renders a message's state causes to the next frame", () => {
    let deferred: boolean | null = null;
    client.connect("ticks", {}, {
      onMessage: () => {
        deferred = nativeInputUpdateScheduler.shouldDefer();
      },
    });
    last().open();
    last().receive('{"n":1}');

    expect(deferred).toBe(true);
    expect(nativeInputUpdateScheduler.shouldDefer()).toBe(false);
  });

  it("routes the reserved error frame to onError, not onMessage", () => {
    const seen: any[] = [];
    const errors: Error[] = [];
    client.connect(
      "chat",
      {},
      { onMessage: (m) => seen.push(m), onError: (e) => errors.push(e) },
    );
    last().open();
    last().receive('{"error":"server: no such room"}');
    expect(seen).toEqual([]);
    expect(errors).toHaveLength(1);
    expect(errors[0].message).toContain("no such room");
  });

  it("logs a failure nobody handles, and nothing when onError does", () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      client.connect("chat", {}, { onError: () => {} });
      last().open();
      last().receive('{"error":"no such room"}');
      expect(logged).not.toHaveBeenCalled();

      client.connect("chat");
      last().open();
      last().receive('{"error":"no such room"}');
      expect(logged).toHaveBeenCalledTimes(1);
      const said = String(logged.mock.calls[0][0]);
      expect(said).toContain('[PP-ERROR] Socket "chat" failed and has no onError');
      expect(said).toContain("no such room");

      // A connection that never opens is the other failure, said once.
      client.connect("ticks", {}, { reconnect: false });
      last().refuse();
      expect(logged).toHaveBeenCalledTimes(2);
      expect(String(logged.mock.calls[1][0])).toContain('"ticks" could not connect');
    } finally {
      logged.mockRestore();
    }
  });

  it("a payload that merely contains an error key is a message", () => {
    const seen: any[] = [];
    client.connect("chat", {}, { onMessage: (m) => seen.push(m) });
    last().open();
    last().receive('{"error":"mine","other":1}');
    expect(seen).toEqual([{ error: "mine", other: 1 }]);
  });

  it("reports the close and refuses sends afterwards", () => {
    const closes: any[] = [];
    const handle = client.connect("chat", {}, { onClose: (c) => closes.push(c) });
    last().open();
    handle.close();
    expect(closes).toEqual([
      { code: 1000, reason: "", wasClean: true, willReconnect: false },
    ]);
    expect(handle.send({ text: "late" })).toBe(false);
  });

  it("reset closes every socket the client opened", () => {
    client.connect("chat");
    client.connect("feed");
    FakeWebSocket.instances.forEach((ws) => ws.open());

    resetSocketClient(client);
    expect(
      FakeWebSocket.instances.every((ws) => ws.closed.length === 1),
    ).toBe(true);
  });

  it("reports a first open as not reconnected", () => {
    const opens: any[] = [];
    client.connect("chat", {}, { onOpen: (info) => opens.push(info) });
    last().open();
    expect(opens).toEqual([{ reconnected: false }]);
  });

  describe("staying connected", () => {
    beforeEach(() => {
      vi.useFakeTimers();
      // Pin the jitter so delays are exact: delay = exp/2 + 0.5 * exp/2.
      vi.spyOn(Math, "random").mockReturnValue(0.5);
    });

    it("hides heartbeat frames from onMessage", () => {
      const seen: any[] = [];
      client.connect("chat", {}, { onMessage: (m) => seen.push(m) });
      last().open();
      last().receive('{"__pp":"pong"}');
      last().receive('{"text":"real"}');
      expect(seen).toEqual([{ text: "real" }]);
    });

    it("pings on the heartbeat interval after the argument frame", () => {
      client.connect("chat", { room: "a" }, { heartbeatInterval: 1000 });
      last().open();
      vi.advanceTimersByTime(1000);
      expect(last().sent).toEqual(['{"room":"a"}', '{"__pp":"ping"}']);
    });

    it("a quiet but answering connection stays open", () => {
      const closes: any[] = [];
      client.connect(
        "chat",
        {},
        {
          heartbeatInterval: 1000,
          heartbeatTimeout: 500,
          onClose: (c) => closes.push(c),
        },
      );
      const ws = last();
      ws.open();
      for (let i = 0; i < 10; i++) {
        vi.advanceTimersByTime(1000);
        ws.receive('{"__pp":"pong"}');
      }
      expect(closes).toEqual([]);
      expect(FakeWebSocket.instances).toHaveLength(1);
    });

    it("replaces a connection that stops answering pings", () => {
      const closes: any[] = [];
      client.connect(
        "chat",
        { room: "a" },
        {
          heartbeatInterval: 1000,
          heartbeatTimeout: 500,
          reconnectDelay: 100,
          onClose: (c) => closes.push(c),
        },
      );
      const first = last();
      first.open();
      vi.advanceTimersByTime(1000); // ping
      vi.advanceTimersByTime(500); // no answer
      expect(first.closed).toHaveLength(1);
      expect(closes[0]).toMatchObject({
        reason: "heartbeat timeout",
        willReconnect: true,
      });

      vi.advanceTimersByTime(100);
      expect(FakeWebSocket.instances).toHaveLength(2);
      last().open();
      expect(last().sent[0]).toBe('{"room":"a"}');
    });

    it("reconnects after the server's idle close and resends the arguments", () => {
      const opens: any[] = [];
      const reconnecting: any[] = [];
      client.connect(
        "notifications",
        { user: "u1" },
        {
          reconnectDelay: 100,
          onOpen: (info) => opens.push(info),
          onReconnecting: (info) => reconnecting.push(info),
        },
      );
      last().open();
      last().drop(4000, "idle timeout");

      expect(reconnecting).toEqual([{ attempt: 1, delay: 75 }]);
      vi.advanceTimersByTime(75);
      expect(FakeWebSocket.instances).toHaveLength(2);
      last().open();
      expect(last().sent).toEqual(['{"user":"u1"}']);
      expect(opens).toEqual([{ reconnected: false }, { reconnected: true }]);
    });

    it("reconnects after a network drop and delivers messages again", () => {
      const seen: any[] = [];
      client.connect(
        "chat",
        {},
        { reconnectDelay: 100, onMessage: (m) => seen.push(m) },
      );
      last().open();
      last().drop(1006);
      vi.advanceTimersByTime(100);
      last().open();
      last().receive('{"note":"after"}');
      expect(seen).toEqual([{ note: "after" }]);
    });

    it("buffers sends while reconnecting and flushes them after the arguments", () => {
      const handle = client.connect("chat", { room: "a" }, { reconnectDelay: 100 });
      last().open();
      last().drop(1006);

      expect(handle.readyState).toBe(FakeWebSocket.CONNECTING);
      expect(handle.send({ text: "while away" })).toBe(true);
      vi.advanceTimersByTime(100);
      last().open();
      expect(last().sent).toEqual(['{"room":"a"}', '{"text":"while away"}']);
    });

    it("backs off exponentially up to the ceiling and resets after an open", () => {
      const delays: number[] = [];
      client.connect(
        "chat",
        {},
        {
          reconnectDelay: 100,
          reconnectDelayMax: 400,
          onReconnecting: (info) => delays.push(info.delay),
        },
      );
      last().refuse();
      for (let i = 0; i < 4; i++) {
        vi.advanceTimersByTime(1000);
        last().refuse();
      }
      // exp: 100, 200, 400, 400, 400 -> delay = 0.75 * exp
      expect(delays).toEqual([75, 150, 300, 300, 300]);

      vi.advanceTimersByTime(1000);
      last().open();
      last().drop(1006);
      expect(delays.at(-1)).toBe(75);
    });

    it("reports a connect failure once, not on every retry", () => {
      const errors: Error[] = [];
      client.connect(
        "chat",
        {},
        { reconnectDelay: 100, onError: (e) => errors.push(e) },
      );
      last().refuse();
      vi.advanceTimersByTime(100);
      last().refuse();
      vi.advanceTimersByTime(200);
      last().refuse();
      expect(errors).toHaveLength(1);
    });

    it("gives up after maxReconnectAttempts", () => {
      const closes: any[] = [];
      client.connect(
        "chat",
        {},
        {
          reconnectDelay: 100,
          maxReconnectAttempts: 2,
          onClose: (c) => closes.push(c),
        },
      );
      last().refuse();
      vi.advanceTimersByTime(1000);
      last().refuse();
      vi.advanceTimersByTime(1000);
      last().refuse();
      vi.advanceTimersByTime(10_000);
      expect(FakeWebSocket.instances).toHaveLength(3);
      expect(closes.map((c) => c.willReconnect)).toEqual([true, true, false]);
    });

    it("does not reconnect after the handler returned (1000)", () => {
      const closes: any[] = [];
      const handle = client.connect(
        "chat",
        {},
        { reconnectDelay: 100, onClose: (c) => closes.push(c) },
      );
      last().open();
      last().drop(1000);
      vi.advanceTimersByTime(10_000);
      expect(FakeWebSocket.instances).toHaveLength(1);
      expect(closes).toEqual([
        { code: 1000, reason: "", wasClean: true, willReconnect: false },
      ]);
      expect(handle.send("late")).toBe(false);
    });

    it("does not reconnect after an error frame", () => {
      client.connect("chat", {}, { reconnectDelay: 100 });
      last().open();
      last().receive('{"error":"needs a signed-in session"}');
      last().drop(1008);
      vi.advanceTimersByTime(10_000);
      expect(FakeWebSocket.instances).toHaveLength(1);
    });

    it("does not reconnect after a policy close", () => {
      client.connect("chat", {}, { reconnectDelay: 100 });
      last().open();
      last().drop(1009);
      vi.advanceTimersByTime(10_000);
      expect(FakeWebSocket.instances).toHaveLength(1);
    });

    it("close() cancels a pending reconnect", () => {
      const handle = client.connect("chat", {}, { reconnectDelay: 100 });
      last().open();
      last().drop(1006);
      handle.close();
      vi.advanceTimersByTime(10_000);
      expect(FakeWebSocket.instances).toHaveLength(1);
      expect(handle.readyState).toBe(FakeWebSocket.CLOSED);
    });

    it("reconnect: false keeps the old one-shot behavior", () => {
      const closes: any[] = [];
      client.connect(
        "chat",
        {},
        { reconnect: false, onClose: (c) => closes.push(c) },
      );
      last().open();
      last().drop(1006);
      vi.advanceTimersByTime(60_000);
      expect(FakeWebSocket.instances).toHaveLength(1);
      expect(closes[0].willReconnect).toBe(false);
    });

    it("coming back online skips the backoff wait", () => {
      client.connect("chat", {}, { reconnectDelay: 10_000 });
      last().open();
      last().drop(1006);
      expect(FakeWebSocket.instances).toHaveLength(1);
      window.dispatchEvent(new Event("online"));
      expect(FakeWebSocket.instances).toHaveLength(2);
    });

    it("a tab becoming visible re-checks an open connection", () => {
      client.connect("chat", {}, { heartbeatInterval: 60_000 });
      last().open();
      document.dispatchEvent(new Event("visibilitychange"));
      expect(last().sent).toContain('{"__pp":"ping"}');
    });

    it("close() removes the window listeners", () => {
      const handle = client.connect("chat", {}, { reconnectDelay: 100 });
      last().open();
      handle.close();
      window.dispatchEvent(new Event("online"));
      expect(FakeWebSocket.instances).toHaveLength(1);
    });
  });
});
