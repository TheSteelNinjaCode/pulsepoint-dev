import { afterEach, describe, expect, it, vi } from "vitest";

import { RpcClient, RpcError, RpcScope, csrfCookieNames } from "../RpcClient.js";
import { resetRpcClient } from "../test-reset.js";

describe("RpcClient", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("sends JSON RPC requests with the PulsePoint wire contract", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ saved: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = new RpcClient(vi.fn());
    const result = await client.call<{ saved: boolean }>(
      "save_settings",
      { theme: "dark" },
      { credentials: "omit" },
    );

    expect(result).toEqual({ saved: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, request] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${window.location.origin}${window.location.pathname}`);
    expect(request.method).toBe("POST");
    expect(request.credentials).toBe("omit");
    expect(request.body).toBe(JSON.stringify({ theme: "dark" }));
    expect(request.headers).toMatchObject({
      "Content-Type": "application/json",
      "X-PP-Function": "save_settings",
      "X-PP-RPC": "true",
      "X-PulsePoint-Wire": "true",
    });
  });

  it("delegates same-origin response redirects", async () => {
    const redirect = vi.fn<(url: string) => Promise<void>>().mockResolvedValue();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(null, {
          status: 200,
          headers: { "X-PP-Redirect": "/dashboard?tab=security" },
        }),
      ),
    );

    const client = new RpcClient(redirect);
    const result = await client.call(
      "save_settings",
      {},
      { credentials: "omit" },
    );

    expect(redirect).toHaveBeenCalledWith("/dashboard?tab=security");
    expect(result).toEqual({
      redirected: true,
      to: "/dashboard?tab=security",
    });
  });

  it("parses server-sent event chunks and reports completion", async () => {
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode('data: {"count":1}\n\ndata: ready\n\n'),
        );
        controller.close();
      },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(stream, {
          status: 200,
          headers: { "Content-Type": "text/event-stream" },
        }),
      ),
    );
    const onStream = vi.fn();
    const onStreamComplete = vi.fn();
    const client = new RpcClient(vi.fn());

    await client.call("stream_report", {}, {
      credentials: "omit",
      onStream,
      onStreamComplete,
    });

    expect(onStream.mock.calls).toEqual([[{ count: 1 }], ["ready"]]);
    expect(onStreamComplete).toHaveBeenCalledTimes(1);
  });

  it("preserves the specialized unsupported-format error", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(null, { status: 415, statusText: "Unsupported Media Type" }),
      ),
    );
    const client = new RpcClient(vi.fn());

    await expect(
      client.call("save_settings", {}, { credentials: "omit" }),
    ).rejects.toThrow("Server rejected data format (415).");
  });

  it("exposes status, field errors, and request id on a failed call", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            error: "Invalid input",
            errors: { email: ["The email field is required."] },
            requestId: "req-7",
          }),
          { status: 422, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );
    const client = new RpcClient(vi.fn());

    const failure = await client
      .call("save_settings", {}, { credentials: "omit" })
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(RpcError);
    expect(failure).toBeInstanceOf(Error);
    const rpcError = failure as RpcError;
    expect(rpcError.message).toBe("Invalid input");
    expect(rpcError.name).toBe("RpcError");
    expect(rpcError.status).toBe(422);
    expect(rpcError.errors).toEqual({ email: ["The email field is required."] });
    expect(rpcError.requestId).toBe("req-7");
  });

  it("keeps the auth messages while attaching status and body", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: "nope", requestId: "req-8" }), {
          status: 403,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );
    const client = new RpcClient(vi.fn());

    const failure = (await client
      .call("save_settings", {}, { credentials: "omit" })
      .catch((error: unknown) => error)) as RpcError;

    expect(failure.message).toBe("nope");
    expect(failure.status).toBe(403);
    expect(failure.requestId).toBe("req-8");
    expect(failure.errors).toEqual({});
  });

  it.each([401, 403, 423])(
    "reads the detail of a Problem Details refusal with status %i",
    async (status) => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(
          new Response(
            JSON.stringify({ title: "Refused", status, detail: "This team is suspended.", requestId: "req-9" }),
            { status, headers: { "Content-Type": "application/problem+json" } },
          ),
        ),
      );
      const client = new RpcClient(vi.fn());

      const failure = (await client
        .call("save_settings", {}, { credentials: "omit" })
        .catch((error: unknown) => error)) as RpcError;

      expect(failure.message).toBe("This team is suspended.");
      expect(failure.status).toBe(status);
      expect(failure.requestId).toBe("req-9");
    },
  );

  it("keeps an rpc's own error over a detail beside it, and ignores one that is no text", async () => {
    const refusals = [{ error: "Taken.", detail: "Other." }, { detail: { code: 7 } }];
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async () => new Response(JSON.stringify(refusals.shift()), {
        status: 409,
        statusText: "Conflict",
      })),
    );
    const client = new RpcClient(vi.fn());
    const refused = () => client.call("save", {}, { credentials: "omit" });

    await expect(refused()).rejects.toThrow("Taken.");
    await expect(refused()).rejects.toThrow("Request failed: 409 Conflict");
  });

  it("does not log an expected 4xx refusal the caller receives", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: "That is not the password." }), {
          status: 422,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );
    const client = new RpcClient(vi.fn());

    const failure = await client
      .call("sign_in", {}, { credentials: "omit" })
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(RpcError);
    expect(consoleError).not.toHaveBeenCalled();
  });

  it("leaves a server failure to the caller", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: "Something went wrong." }), {
          status: 500,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );
    const client = new RpcClient(vi.fn());

    await expect(
      client.call("sign_in", {}, { credentials: "omit" }),
    ).rejects.toBeInstanceOf(RpcError);
    expect(consoleError).not.toHaveBeenCalled();
  });

  it("aborts an active request when reset", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, request: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          const rejectAsAborted = () => {
            const error = new Error("cancelled");
            error.name = "AbortError";
            reject(error);
          };

          if (request.signal?.aborted) {
            rejectAsAborted();
            return;
          }

          request.signal?.addEventListener("abort", rejectAsAborted);
        }),
      ),
    );
    const client = new RpcClient(vi.fn());

    const request = client.call("slow_action", {}, {
      abortPrevious: true,
      credentials: "omit",
    });
    resetRpcClient(client);

    await expect(request).resolves.toEqual({ cancelled: true });
  });

  it("keeps a streaming call abortable until its last chunk", async () => {
    const encoder = new TextEncoder();
    let streamAborted = false;

    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, request: RequestInit) => {
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(encoder.encode('data: {"count":1}\n\n'));
            request.signal?.addEventListener("abort", () => {
              streamAborted = true;
              const error = new Error("cancelled");
              error.name = "AbortError";
              controller.error(error);
            });
          },
        });

        return Promise.resolve(
          new Response(stream, {
            status: 200,
            headers: { "Content-Type": "text/event-stream" },
          }),
        );
      }),
    );

    let firstChunkArrived: () => void;
    const gotFirstChunk = new Promise<void>((resolve) => {
      firstChunkArrived = resolve;
    });

    const client = new RpcClient(vi.fn());
    const request = client.call("tail_log", {}, {
      abortPrevious: true,
      credentials: "omit",
      onStream: () => firstChunkArrived(),
      onStreamError: vi.fn(),
    });

    // Reset while the response has arrived but its chunks have not run out:
    // the call is still in flight, so the controller has to still be there.
    await gotFirstChunk;
    resetRpcClient(client);
    await request;

    expect(streamAborted).toBe(true);
  });
  // A server that streams an upload hands the field to its handler while the
  // browser is still sending it, so it can only read the values that arrived
  // in front of the file. Writing files last is what makes the values beside
  // them reachable whatever order the caller wrote the payload in.
  it("writes every non-file value before the first file", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    vi.stubGlobal("fetch", fetchMock);

    const client = new RpcClient(vi.fn());
    // The file first in the payload, which is the order that used to survive
    // onto the wire.
    await client.call(
      "store",
      {
        upload: new File(["contents"], "notes.txt", { type: "text/plain" }),
        note: "beside it",
        count: 2,
      },
      { credentials: "omit" },
    );

    const [, request] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = request.body as FormData;
    const names = [...body.keys()];

    expect(names).toEqual(["note", "count", "upload"]);
    expect(body.get("note")).toBe("beside it");
    expect(body.get("count")).toBe("2");
    expect((body.get("upload") as File).name).toBe("notes.txt");
  });

  // A `FileList` is several parts under one name, and it is still last.
  it("keeps a FileList under one name and still writes it last", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    vi.stubGlobal("fetch", fetchMock);

    // `DataTransfer` is a browser API the test environment does not carry, so
    // the list is built against `FileList.prototype` directly â€” the check in
    // `createFormData` is `instanceof FileList`, which is what this satisfies.
    const picked = [new File(["a"], "a.txt"), new File(["b"], "b.txt")];
    const fileList = Object.create(FileList.prototype, {
      length: { value: picked.length },
      item: { value: (index: number) => picked[index] ?? null },
      0: { value: picked[0], enumerable: true },
      1: { value: picked[1], enumerable: true },
      [Symbol.iterator]: { value: () => picked[Symbol.iterator]() },
    }) as FileList;

    const client = new RpcClient(vi.fn());
    await client.call(
      "receive_all",
      { uploads: fileList, note: "after the files in the payload" },
      { credentials: "omit" },
    );

    const [, request] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = request.body as FormData;

    expect([...body.keys()]).toEqual(["note", "uploads", "uploads"]);
    expect(
      body.getAll("uploads").map((file) => (file as File).name),
    ).toEqual(["a.txt", "b.txt"]);
  });
});

/**
 * Passing `onUploadProgress` switches the whole request off `fetch` and onto
 * `XMLHttpRequest`, because `fetch` cannot report upload progress. That swaps
 * in a second, independent implementation of the response contract -- status
 * handling, redirects, JSON parsing, abort -- which every file upload with a
 * progress bar goes through.
 */
/** A fetch that never answers until its signal aborts, then rejects as aborted. */
function hangingFetch() {
  return vi.fn((_url: string, request: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      const rejectAsAborted = () => {
        const error = new Error("cancelled");
        error.name = "AbortError";
        reject(error);
      };
      if (request.signal?.aborted) return rejectAsAborted();
      request.signal?.addEventListener("abort", rejectAsAborted);
    }),
  );
}

function setCookies(...cookies: string[]) {
  for (const cookie of document.cookie.split(";")) {
    const name = cookie.split("=")[0]?.trim();
    if (name) document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
  }
  for (const cookie of cookies) document.cookie = `${cookie}; path=/`;
}

describe("RpcClient scopes, cancellation and payloads", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    setCookies();
  });

  it("replaces only the same scope's previous call of the same function", async () => {
    vi.stubGlobal("fetch", hangingFetch());
    const client = new RpcClient(vi.fn());
    const left = new RpcScope();
    const right = new RpcScope();

    const leftSearch = client.call("search", {}, { abortPrevious: true, credentials: "omit" }, left);
    const rightSearch = client.call("search", {}, { abortPrevious: true, credentials: "omit" }, right);
    const leftOther = client.call("tail", {}, { abortPrevious: true, credentials: "omit" }, left);
    const leftAgain = client.call("search", {}, { abortPrevious: true, credentials: "omit" }, left);

    await expect(leftSearch).resolves.toEqual({ cancelled: true });
    let settled = false;
    void Promise.race([rightSearch, leftOther, leftAgain]).then(() => (settled = true));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(settled).toBe(false);

    left.dispose();
    right.dispose();
    await expect(Promise.all([rightSearch, leftOther, leftAgain])).resolves.toEqual([
      { cancelled: true },
      { cancelled: true },
      { cancelled: true },
    ]);
  });

  it("reads abortPrevious from the options object and nothing else", async () => {
    const fetchMock = hangingFetch();
    vi.stubGlobal("fetch", fetchMock);
    setCookies("pp_csrf=token");
    const client = new RpcClient(vi.fn());
    const scope = new RpcScope();

    void client.call("search", {}, true as never, scope);
    void client.call("search", {}, true as never, scope);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

    expect(fetchMock.mock.calls.map(([, request]) => request.signal?.aborted)).toEqual([false, false]);
    scope.dispose();
  });

  it("cancels a call through its signal", async () => {
    vi.stubGlobal("fetch", hangingFetch());
    const client = new RpcClient(vi.fn());
    const stop = new AbortController();

    const call = client.call("search", {}, { signal: stop.signal, credentials: "omit" });
    stop.abort();

    await expect(call).resolves.toEqual({ cancelled: true });
    const already = await client.call("search", {}, { signal: stop.signal, credentials: "omit" });
    expect(already).toEqual({ cancelled: true });
  });

  it("stops a stream when its scope is disposed, delivering nothing after", async () => {
    const encoder = new TextEncoder();
    let push: (text: string) => void = () => {};
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, request: RequestInit) => {
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            push = (text) => {
              try {
                controller.enqueue(encoder.encode(text));
              } catch {
                // Already errored by the abort: nothing more can arrive.
              }
            };
            push('data: 1\n\n');
            request.signal?.addEventListener("abort", () => {
              const error = new Error("cancelled");
              error.name = "AbortError";
              controller.error(error);
            });
          },
        });
        return Promise.resolve(
          new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream" } }),
        );
      }),
    );

    const client = new RpcClient(vi.fn());
    const scope = new RpcScope();
    const chunks: unknown[] = [];
    const onStreamError = vi.fn();
    let first: () => void = () => {};
    const gotFirst = new Promise<void>((resolve) => (first = resolve));
    const call = client.call(
      "tail",
      {},
      {
        credentials: "omit",
        onStream: (chunk) => {
          chunks.push(chunk);
          first();
        },
        onStreamError,
      },
      scope,
    );

    await gotFirst;
    scope.dispose();
    push('data: 2\n\n');

    // A plain call stopped by its component's end never settles: the rest
    // of that script does not run against a component that is gone.
    const pending = Symbol("pending");
    const settle = (promise: Promise<unknown>) =>
      Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve(pending), 50))]);

    expect(await settle(call)).toBe(pending);
    expect(chunks).toEqual([1]);
    expect(onStreamError).not.toHaveBeenCalled();
    expect(await settle(client.call("tail", {}, { credentials: "omit" }, scope))).toBe(pending);
    // A call made cancellable answers the marker instead.
    await expect(
      client.call("tail", {}, { credentials: "omit", abortPrevious: true }, scope),
    ).resolves.toEqual({ cancelled: true });
  });

  it("sends a FormData payload as the values its fields hold", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const form = new FormData();
    form.append("title", "Hello");
    form.append("tags", "a");
    form.append("tags", "b");
    form.append("attachment", new File([], ""));

    await new RpcClient(vi.fn()).call("save", form, { credentials: "omit" });

    const [, request] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(request.body as string)).toEqual({ title: "Hello", tags: ["a", "b"] });
  });

  it("uploads a list of files taken from a FormData", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const form = new FormData();
    form.append("note", "two");
    form.append("files", new File(["a"], "a.txt"));
    form.append("files", new File(["b"], "b.txt"));

    await new RpcClient(vi.fn()).call("upload", form, { credentials: "omit" });

    const [, request] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = request.body as FormData;
    expect(body).toBeInstanceOf(FormData);
    expect(body.get("note")).toBe("two");
    expect((body.getAll("files") as File[]).map((file) => file.name)).toEqual(["a.txt", "b.txt"]);
  });

  it("reads this port's token first on plain HTTP and __Host- first over HTTPS", () => {
    expect(csrfCookieNames("http:", "3001")).toEqual([
      "pp_csrf_3001",
      "pp_csrf",
      "__Host-pp_csrf",
    ]);
    expect(csrfCookieNames("https:", "")).toEqual(["__Host-pp_csrf", "pp_csrf"]);
  });

  it("sends this port's token on plain HTTP even beside a stray __Host- cookie", async () => {
    const port = window.location.port;
    setCookies("__Host-pp_csrf=stray", port ? `pp_csrf_${port}=mine` : "pp_csrf=mine");
    const fetchMock = vi.fn().mockResolvedValue(
      new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await new RpcClient(vi.fn()).call("save", {}, { credentials: "same-origin" });

    const [, request] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect((request.headers as Record<string, string>)["X-CSRF-Token"]).toBe("mine");
  });

  /** A server that sets the token on a GET and answers the call after it. */
  function tokenThenAnswer() {
    return vi.fn((_url: string, request: RequestInit) => {
      if (request.method === "GET") document.cookie = "pp_csrf=fresh; path=/";
      return Promise.resolve(
        new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } }),
      );
    });
  }

  it("asks the call's own URL for a token when the page holds none", async () => {
    setCookies();
    const fetchMock = tokenThenAnswer();
    vi.stubGlobal("fetch", fetchMock);

    await new RpcClient(vi.fn()).call("save", {}, { url: "/orders" });

    expect(fetchMock.mock.calls.map(([url, request]) => [url, request.method, request.credentials])).toEqual([
      [`${window.location.origin}/orders`, "GET", "same-origin"],
      [`${window.location.origin}/orders`, "POST", "same-origin"],
    ]);
    const [, call] = fetchMock.mock.calls[1];
    expect((call.headers as Record<string, string>)["X-CSRF-Token"]).toBe("fresh");
  });

  it("asks csrfUrl for the token instead, and still posts to the call's URL", async () => {
    setCookies();
    const fetchMock = tokenThenAnswer();
    vi.stubGlobal("fetch", fetchMock);

    await new RpcClient(vi.fn()).call("save", {}, { url: "/orders", csrfUrl: "/session" });

    expect(fetchMock.mock.calls.map(([url, request]) => [url, request.method])).toEqual([
      [`${window.location.origin}/session`, "GET"],
      [`${window.location.origin}/orders`, "POST"],
    ]);
    const [, call] = fetchMock.mock.calls[1];
    expect((call.headers as Record<string, string>)["X-CSRF-Token"]).toBe("fresh");
  });

  it("asks for no token when the page holds one, or when the call sends no cookies", async () => {
    setCookies("pp_csrf=held");
    const held = tokenThenAnswer();
    vi.stubGlobal("fetch", held);
    await new RpcClient(vi.fn()).call("save", {}, { csrfUrl: "/session" });
    expect(held.mock.calls.map(([, request]) => request.method)).toEqual(["POST"]);

    setCookies();
    const omitted = tokenThenAnswer();
    vi.stubGlobal("fetch", omitted);
    await new RpcClient(vi.fn()).call("save", {}, { csrfUrl: "/session", credentials: "omit" });
    expect(omitted.mock.calls.map(([, request]) => request.method)).toEqual(["POST"]);
    const [, call] = omitted.mock.calls[0];
    expect((call.headers as Record<string, string>)["X-CSRF-Token"]).toBe("");
  });

  it("uses the server's text for a 401", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: "Sign in to see your orders." }), {
          status: 401,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );
    const failure = (await new RpcClient(vi.fn())
      .call("orders", {}, { credentials: "omit" })
      .catch((error: unknown) => error)) as RpcError;
    expect(failure.message).toBe("Sign in to see your orders.");
  });
});

describe("RpcClient upload with progress (XHR path)", () => {
  type FakeXhr = {
    status: number;
    statusText: string;
    responseText: string;
    withCredentials: boolean;
    upload: { onprogress: ((event: any) => void) | null } | null;
    onload: (() => void) | null;
    onerror: (() => void) | null;
    open: ReturnType<typeof vi.fn>;
    send: ReturnType<typeof vi.fn>;
    abort: ReturnType<typeof vi.fn>;
    setRequestHeader: ReturnType<typeof vi.fn>;
    getResponseHeader: (name: string) => string | null;
    headers: Record<string, string>;
    responseHeaders: Record<string, string>;
  };

  let lastXhr: FakeXhr | undefined;

  /**
   * `call` awaits CSRF resolution before it constructs the XHR, so a test that
   * drives the instance by hand has to wait for it to exist. Polling the
   * microtask queue keeps that wait independent of how many awaits precede it.
   */
  const waitForXhr = async (): Promise<FakeXhr> => {
    for (let attempt = 0; attempt < 50 && !lastXhr; attempt++) {
      await Promise.resolve();
    }
    if (!lastXhr) throw new Error("the client never constructed an XMLHttpRequest");
    return lastXhr;
  };

  /** Installs a fake XHR and returns a handle to the instance the client built. */
  const stubXhr = (
    respond: (xhr: FakeXhr) => void,
    options: { autoRespond?: boolean } = {},
  ) => {
    const autoRespond = options.autoRespond ?? true;
    lastXhr = undefined;

    class FakeXMLHttpRequest {
      status = 200;
      statusText = "OK";
      responseText = "";
      withCredentials = false;
      upload: FakeXhr["upload"] = { onprogress: null };
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      headers: Record<string, string> = {};
      responseHeaders: Record<string, string> = {};
      open = vi.fn();
      abort = vi.fn();
      setRequestHeader = vi.fn((name: string, value: string) => {
        this.headers[name] = value;
      });
      getResponseHeader = (name: string): string | null =>
        this.responseHeaders[name] ?? null;
      send = vi.fn(() => {
        if (!autoRespond) return;
        respond(this as unknown as FakeXhr);
      });

      constructor() {
        lastXhr = this as unknown as FakeXhr;
      }
    }

    vi.stubGlobal("XMLHttpRequest", FakeXMLHttpRequest);
  };

  const upload = (
    client: RpcClient,
    options: Record<string, any> = {},
  ): Promise<any> =>
    client.call(
      "store_file",
      { doc: new File(["x"], "doc.txt", { type: "text/plain" }) },
      { onUploadProgress: () => {}, credentials: "omit", ...options },
    );

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("sends the wire headers and resolves the parsed JSON body", async () => {
    stubXhr((xhr) => {
      xhr.status = 200;
      xhr.responseText = JSON.stringify({ stored: true, id: 7 });
      xhr.onload?.();
    });

    const onUploadComplete = vi.fn();
    const client = new RpcClient(vi.fn());
    const result = await upload(client, { onUploadComplete });

    expect(result).toEqual({ stored: true, id: 7 });
    expect(onUploadComplete).toHaveBeenCalledTimes(1);

    const xhr = await waitForXhr();
    expect(xhr.open).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(String),
      true,
    );
    expect(xhr.headers).toMatchObject({
      "X-PP-Function": "store_file",
      "X-PP-RPC": "true",
      "X-PulsePoint-Wire": "true",
    });
    // FormData carries its own multipart boundary; setting Content-Type by
    // hand would strip it and the server could not parse the body.
    expect(xhr.headers["Content-Type"]).toBeUndefined();
    expect(xhr.send).toHaveBeenCalledTimes(1);
    expect(xhr.send.mock.calls[0][0]).toBeInstanceOf(FormData);
  });

  it("honours the resolved credentials mode", async () => {
    stubXhr((xhr) => {
      xhr.responseText = "{}";
      xhr.onload?.();
    });
    // With credentials other than "omit" and no cookie token, the client first
    // fetches the page to pick up a CSRF token.
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response("", { status: 200 })),
    );

    const client = new RpcClient(vi.fn());
    await upload(client, { credentials: "include" });

    expect((await waitForXhr()).withCredentials).toBe(true);
  });

  it.each([
    [401, "Authentication required"],
    [403, "Permission denied"],
  ])("maps status %i to %s", async (status, message) => {
    stubXhr((xhr) => {
      xhr.status = status as number;
      xhr.responseText = "";
      xhr.onload?.();
    });

    const client = new RpcClient(vi.fn());
    await expect(upload(client)).rejects.toThrow(message as string);
  });

  it("prefers the server's error message on a failure status", async () => {
    stubXhr((xhr) => {
      xhr.status = 422;
      xhr.statusText = "Unprocessable Entity";
      xhr.responseText = JSON.stringify({ error: "File too large" });
      xhr.onload?.();
    });

    const client = new RpcClient(vi.fn());
    await expect(upload(client)).rejects.toThrow("File too large");
  });

  it("reads the detail of a Problem Details refusal of an upload", async () => {
    stubXhr((xhr) => {
      xhr.status = 423;
      xhr.statusText = "Locked";
      xhr.responseText = JSON.stringify({ status: 423, detail: "This team is suspended." });
      xhr.onload?.();
    });

    const client = new RpcClient(vi.fn());
    await expect(upload(client)).rejects.toThrow("This team is suspended.");
  });

  it("falls back to status text when the error body is not JSON", async () => {
    stubXhr((xhr) => {
      xhr.status = 500;
      xhr.statusText = "Internal Server Error";
      xhr.responseText = "<html>gateway blew up</html>";
      xhr.onload?.();
    });

    const client = new RpcClient(vi.fn());
    await expect(upload(client)).rejects.toThrow(
      "Request failed: 500 Internal Server Error",
    );
  });

  it("rejects an upload validation failure with field errors", async () => {
    stubXhr((xhr) => {
      xhr.status = 422;
      xhr.statusText = "Unprocessable Entity";
      xhr.responseText = JSON.stringify({
        error: "The doc field must be a PDF.",
        errors: { doc: ["The doc field must be a PDF."] },
      });
      xhr.onload?.();
    });

    const client = new RpcClient(vi.fn());
    const failure = (await upload(client).catch((error: unknown) => error)) as RpcError;

    expect(failure).toBeInstanceOf(RpcError);
    expect(failure.status).toBe(422);
    expect(failure.errors).toEqual({ doc: ["The doc field must be a PDF."] });
  });

  it("reports a network failure rather than hanging", async () => {
    stubXhr((xhr) => {
      xhr.onerror?.();
    });

    const client = new RpcClient(vi.fn());
    await expect(upload(client)).rejects.toThrow("Network error (XHR upload).");
  });

  it("delegates a same-origin X-PP-Redirect and reports it as redirected", async () => {
    stubXhr((xhr) => {
      xhr.status = 200;
      xhr.responseHeaders["X-PP-Redirect"] = "/dashboard";
      xhr.responseText = "";
      xhr.onload?.();
    });

    const redirect = vi.fn<(url: string) => Promise<void>>().mockResolvedValue();
    const onUploadComplete = vi.fn();
    const client = new RpcClient(redirect);
    const result = await upload(client, { onUploadComplete });

    expect(redirect).toHaveBeenCalledWith("/dashboard");
    expect(result).toEqual({ redirected: true, to: "/dashboard" });
    expect(onUploadComplete).toHaveBeenCalledTimes(1);
  });

  it("ignores a cross-origin redirect target from the server", async () => {
    stubXhr((xhr) => {
      xhr.status = 200;
      xhr.responseHeaders["X-PP-Redirect"] = "https://evil.example/phish";
      xhr.responseText = JSON.stringify({ ok: true });
      xhr.onload?.();
    });

    const redirect = vi.fn<(url: string) => Promise<void>>().mockResolvedValue();
    const client = new RpcClient(redirect);
    const result = await upload(client);

    // The same origin guard the fetch path applies must hold here too, or the
    // XHR branch becomes an open-redirect bypass.
    expect(redirect).not.toHaveBeenCalled();
    expect(result).toEqual({ ok: true });
  });

  it("returns the raw text when the response body is not JSON", async () => {
    stubXhr((xhr) => {
      xhr.status = 200;
      xhr.responseText = "plain acknowledgement";
      xhr.onload?.();
    });

    const client = new RpcClient(vi.fn());
    await expect(upload(client)).resolves.toBe("plain acknowledgement");
  });

  it("forwards upload progress, clamped, and reports an unknown total as null", async () => {
    stubXhr(
      (xhr) => {
        xhr.onload?.();
      },
      { autoRespond: false },
    );

    const events: Array<{ loaded: number; total: number | null; percent: number | null }> =
      [];
    const client = new RpcClient(vi.fn());
    const pending = upload(client, {
      onUploadProgress: (event: any) => events.push(event),
    });

    const xhr = await waitForXhr();
    xhr.upload!.onprogress!({
      lengthComputable: true,
      loaded: 50,
      total: 200,
    });
    // A stream of unknown length reports no total and no percentage rather
    // than a misleading zero.
    xhr.upload!.onprogress!({
      lengthComputable: false,
      loaded: 90,
      total: 0,
    });
    xhr.status = 200;
    xhr.responseText = "{}";
    xhr.onload?.();
    await pending;

    expect(events).toEqual([
      { loaded: 50, total: 200, percent: 25 },
      { loaded: 90, total: null, percent: null },
    ]);
  });

  it("aborts the in-flight upload when the client is reset", async () => {
    stubXhr(() => {}, { autoRespond: false });

    const client = new RpcClient(vi.fn());
    const pending = upload(client, { abortPrevious: true });
    const xhr = await waitForXhr();

    resetRpcClient(client);

    expect(xhr.abort).toHaveBeenCalledTimes(1);

    // Settle the promise so the test does not leave it dangling.
    xhr.status = 200;
    xhr.responseText = "{}";
    xhr.onload?.();
    await pending;
  });

  it("rejects when send() itself throws", async () => {
    class ThrowingXhr {
      status = 0;
      statusText = "";
      responseText = "";
      withCredentials = false;
      upload = { onprogress: null };
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      open = vi.fn();
      abort = vi.fn();
      setRequestHeader = vi.fn();
      getResponseHeader = () => null;
      send = vi.fn(() => {
        throw new Error("send failed");
      });
    }
    vi.stubGlobal("XMLHttpRequest", ThrowingXhr);

    const client = new RpcClient(vi.fn());
    await expect(upload(client)).rejects.toThrow("send failed");
  });
});
