import { nativeInputUpdateScheduler } from "./StateUpdateScheduler.js";
import {
  getRedirectUrlFromResponse,
  normalizeServerRedirectTarget,
} from "./ServerRedirectPolicy.js";
import type { RuntimeRpcError } from "./ComponentRuntime.js";

export type RpcOptions = {
  abortPrevious?: boolean;
  signal?: AbortSignal;
  url?: string;
  csrfUrl?: string;
  credentials?: RequestCredentials;
  onStream?: (chunk: any) => void;
  onStreamError?: (error: any) => void;
  onStreamComplete?: () => void;
  onUploadProgress?: (info: {
    loaded: number;
    total: number | null;
    percent: number | null;
  }) => void;
  onUploadComplete?: () => void;
};

export type RedirectHandler = (url: string) => Promise<void>;

/**
 * A failed `pp.rpc` call. `message` is the server's `error` text;
 * the rest carries what the server sent:
 *
 * - `status`: the HTTP status (401, 403, 422, 500, ...)
 * - `errors`: field messages from a validation failure, `{ email: ["..."] }`
 * - `requestId`: the correlation id to quote in a support request
 * - `body`: the parsed JSON body, or null
 */
export class RpcError extends Error implements RuntimeRpcError {
  readonly status: number;
  readonly errors: Record<string, string[]>;
  readonly requestId: string | null;
  readonly body: any;

  constructor(message: string, status: number, body: any = null) {
    super(message);
    this.name = "RpcError";
    this.status = status;
    this.body = body;
    this.requestId =
      body && typeof body.requestId === "string" ? body.requestId : null;
    this.errors =
      body &&
      typeof body.errors === "object" &&
      body.errors !== null &&
      !Array.isArray(body.errors)
        ? body.errors
        : {};
  }
}

/**
 * What a refused call's body says: `error`, as an RPC answers, or `detail`,
 * as Problem Details (`application/problem+json`) does. A server layer in
 * front of the RPC, one that refuses a whole team for example, answers with
 * the second.
 */
function refusalText(body: any): string | undefined {
  if (body?.error) return body.error;
  return typeof body?.detail === "string" ? body.detail : undefined;
}

/**
 * The calls one component has in flight.
 *
 * A component's `pp.rpc` runs in its own scope: `abortPrevious` replaces the
 * previous call of the same function from the same component — never another
 * component's — and every call still in flight, a stream included, is
 * aborted when the component is destroyed, so no response reaches the
 * setters of a component that is gone. Calls made outside any component
 * share the page's scope.
 */
export class RpcScope {
  private readonly inFlight = new Set<AbortController>();
  private readonly latest = new Map<string, AbortController>();
  private disposed = false;

  get isDisposed(): boolean {
    return this.disposed;
  }

  /** A controller for a new call; with `replace`, the previous one of that name is aborted. */
  begin(functionName: string, replace: boolean): AbortController {
    const controller = new AbortController();
    if (replace) {
      this.latest.get(functionName)?.abort();
      this.latest.set(functionName, controller);
    }
    this.inFlight.add(controller);
    return controller;
  }

  end(functionName: string, controller: AbortController): void {
    this.inFlight.delete(controller);
    if (this.latest.get(functionName) === controller) {
      this.latest.delete(functionName);
    }
  }

  /** Abort every call in flight. The scope stays usable. */
  abortAll(): void {
    for (const controller of [...this.inFlight]) {
      controller.abort();
    }
    this.inFlight.clear();
    this.latest.clear();
  }

  /** Abort every call in flight and refuse later ones: the owner is gone. */
  dispose(): void {
    this.disposed = true;
    this.abortAll();
  }
}

const CANCELLED = Object.freeze({ cancelled: true as const });

/**
 * A payload as the server reads it. A `FormData` — `new FormData(form)` —
 * becomes the object its entries describe: one value under a name stays a
 * value, several become a list, and a file input with nothing chosen (an
 * empty, nameless `File`) is left out.
 */
function payloadOf(data: Record<string, any> | FormData): Record<string, any> {
  if (!(data instanceof FormData)) return data;
  const out: Record<string, any> = {};
  for (const key of new Set(data.keys())) {
    const values = data
      .getAll(key)
      .filter((value) => !(value instanceof File && value.size === 0 && value.name === ""));
    if (values.length === 0) continue;
    out[key] = values.length === 1 ? values[0] : values;
  }
  return out;
}

function isFileValue(value: unknown): boolean {
  return (
    value instanceof File ||
    (value instanceof FileList && value.length > 0) ||
    (Array.isArray(value) && value.length > 0 && value.every((item) => item instanceof File))
  );
}

/** The CSRF cookie names a page reads, most specific first; see `getCsrfToken`. */
export function csrfCookieNames(protocol: string, port: string): string[] {
  const scoped = port ? [`pp_csrf_${port}`] : [];
  return protocol === "https:"
    ? ["__Host-pp_csrf", ...scoped, "pp_csrf"]
    : [...scoped, "pp_csrf", "__Host-pp_csrf"];
}

function isAbort(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

/**
 * Whether the page is being left. A call in flight when the browser leaves
 * the page — a stream above all, which is always in flight — is cut off by
 * the leaving: the browser fails it as a network error. That is no failure
 * of the call, and nothing is left to answer it.
 */
let leaving = false;
if (typeof addEventListener === "function") {
  addEventListener("pagehide", () => {
    leaving = true;
  });
  addEventListener("pageshow", () => {
    leaving = false;
  });
}

/**
 * How long a call that failed at the network waits before it says so. A
 * page being left is torn down inside that time and the call is never
 * answered; a page that stays was not left, and the failure is real.
 */
const LEAVING_GRACE_MS = 250;

/** A failure of the network, or of reading the answer: not the server's. */
function isNetworkFailure(error: unknown): boolean {
  return error instanceof TypeError;
}

export class RpcClient {
  /** Calls made outside any component. */
  private readonly pageScope = new RpcScope();

  constructor(private readonly redirect: RedirectHandler) {}

  /** Abort every call made outside a component. Test teardown uses it. */
  abortAll(): void {
    this.pageScope.abortAll();
  }

  async call<T = any>(
    functionName: string,
    payload: Record<string, any> | FormData = {},
    options: RpcOptions = {},
    scope: RpcScope = this.pageScope,
  ): Promise<T | void> {
    // Only a call made cancellable answers the marker; its type says so. A
    // plain call stopped because its component is gone never settles, so the
    // rest of that component's script does not run against a dead component.
    const cancelled = (): Promise<T> =>
      options.abortPrevious === true || options.signal
        ? Promise.resolve(CANCELLED as unknown as T)
        : new Promise<T>(() => {});

    if (scope.isDisposed || options.signal?.aborted) {
      return cancelled();
    }

    const data = payloadOf(payload);
    const controller = scope.begin(functionName, options.abortPrevious === true);
    const forward = () => controller.abort();
    options.signal?.addEventListener("abort", forward, { once: true });
    const release = () => {
      scope.end(functionName, controller);
      options.signal?.removeEventListener("abort", forward);
    };

    try {

      const requestUrl = this.resolveUrl(options.url);
      const credentials = this.resolveCredentials(
        requestUrl,
        options.credentials,
      );
      const csrfToken = await this.ensureCsrfToken(
        requestUrl,
        credentials,
        options.csrfUrl,
      );

      const baseHeaders: Record<string, string> = {
        "X-CSRF-Token": csrfToken,
        "X-PP-RPC": "true",
        "X-PulsePoint-Wire": "true",
        "X-PP-Function": functionName,
        "X-Requested-With": "XMLHttpRequest",
        Accept: "application/json, text/event-stream",
      };

      const hasFile = Object.values(data).some(isFileValue);

      let fetchOptions: RequestInit;

      if (hasFile) {
        const formData = this.createFormData(data);

        if (options.onUploadProgress) {
          const result = await this.uploadWithProgress<T>({
            url: requestUrl.toString(),
            headers: baseHeaders,
            body: formData,
            controller,
            credentials,
            options,
          });
          release();
          return result;
        }

        fetchOptions = {
          method: "POST",
          headers: baseHeaders,
          body: formData,
          credentials,
          signal: controller.signal,
        };
      } else {
        fetchOptions = {
          method: "POST",
          headers: {
            ...baseHeaders,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(data),
          credentials,
          signal: controller.signal,
        };
      }

      const response = await fetch(requestUrl.toString(), fetchOptions);
      await this.assertSuccessfulResponse(response);

      const redirectTo = getRedirectUrlFromResponse(response);
      if (redirectTo) {
        await this.redirect(redirectTo);
        release();
        return { redirected: true, to: redirectTo } as unknown as T;
      }

      const contentType = response.headers.get("Content-Type") || "";
      if (contentType.includes("text/event-stream") && response.body) {
        if (!options.onStream) {
          console.warn("RPC returned a stream, but no onStream handler provided.");
        }

        // The response has arrived, but a stream is only beginning: the call is
        // still in flight until the last chunk. Releasing the controller here
        // would leave `reset()` and a later `abortPrevious` with nothing to
        // abort, so a stream would outlive the component that started it.
        try {
          await this.handleStream(response.body, options, controller.signal);
        } finally {
          release();
        }
        return;
      }

      // The call is in flight until its body is read: a component that goes
      // meanwhile stops it, and an answer read all the same is not handed on.
      const answer = (await response.json()) as T;
      release();
      if (controller.signal.aborted) return cancelled();

      return answer;
    } catch (error) {
      release();

      // Replaced by a later call, stopped through `signal`, or its component
      // was destroyed: an answer of its own, never an error — before the
      // response, during it, or partway through a stream.
      if (isAbort(error) || controller.signal.aborted || leaving) {
        return cancelled();
      }
      if (isNetworkFailure(error)) {
        await new Promise((resolve) => setTimeout(resolve, LEAVING_GRACE_MS));
        if (leaving || controller.signal.aborted) return cancelled();
      }

      if (options.onStreamError) {
        options.onStreamError(error);
        return;
      }

      // A failed call is the caller's to handle: it receives the RpcError,
      // and the server has already recorded its own failures. Only a fault
      // that never reached the server — the network, a bug — is logged.
      if (!(error instanceof RpcError)) {
        console.error("RPC error:", error);
      }
      throw error;
    }
  }

  private getCsrfToken(): string {
    // Over HTTPS the server sets `__Host-pp_csrf`: the prefix binds the cookie
    // to this exact host, so no other subdomain can plant one. Over plain HTTP
    // — development — it sets a name suffixed with the port, which keeps two
    // apps on one host apart. Cookies are not scoped by port, so a page on
    // plain HTTP reads its own port's name first: a `__Host-` cookie another
    // app on the same host left behind would otherwise be sent instead, and
    // every call refused.
    const cookieNames = csrfCookieNames(
      window.location.protocol,
      window.location.port,
    );

    for (const name of cookieNames) {
      const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const match = document.cookie.match(
        new RegExp(`(?:^|;\\s*)${escapedName}=([^;]*)`),
      );
      if (match) return decodeURIComponent(match[1]);
    }

    return "";
  }

  private resolveUrl(url?: string): URL {
    const currentRoute = window.location.pathname.replace(/\/+$/, "") || "/";
    return new URL(url ?? currentRoute, window.location.origin);
  }

  private resolveCredentials(
    requestUrl: URL,
    credentials?: RequestCredentials,
  ): RequestCredentials {
    if (credentials) return credentials;
    return requestUrl.origin === window.location.origin
      ? "same-origin"
      : "include";
  }

  private async ensureCsrfToken(
    requestUrl: URL,
    credentials: RequestCredentials,
    csrfUrl?: string,
  ): Promise<string> {
    let token = this.getCsrfToken();

    if (token !== "" || credentials === "omit") {
      return token;
    }

    const targetUrl = new URL(
      csrfUrl ?? requestUrl.toString(),
      window.location.origin,
    );

    await fetch(targetUrl.toString(), {
      method: "GET",
      credentials,
      cache: "no-store",
      headers: {
        "X-Requested-With": "XMLHttpRequest",
        Accept: "text/html, application/json, */*",
      },
    });

    token = this.getCsrfToken();
    return token;
  }

  /**
   * Build the multipart body, with every non-file value written before the
   * first file.
   *
   * Multipart is read in order, so a server that streams an upload — handing
   * the field to the handler while the browser is still sending it — can only
   * see the values that arrived in front of it. Writing files last means the
   * arguments beside them are always reachable, whatever order the caller put
   * the payload's keys in.
   *
   * Within each group the caller's key order is kept, and a `FileList` still
   * appends under one name, which is what makes it arrive as a list.
   */
  private createFormData(data: Record<string, any>): FormData {
    const formData = new FormData();
    const files: Array<[string, File]> = [];

    for (const [key, value] of Object.entries(data)) {
      if (value instanceof File) {
        files.push([key, value]);
      } else if (value instanceof FileList || (Array.isArray(value) && isFileValue(value))) {
        Array.from(value as ArrayLike<File>).forEach((file) => files.push([key, file]));
      } else if (value != null) {
        formData.append(
          key,
          typeof value === "object" ? JSON.stringify(value) : String(value),
        );
      }
    }

    for (const [key, file] of files) {
      formData.append(key, file);
    }

    return formData;
  }

  private async assertSuccessfulResponse(response: Response): Promise<void> {
    if (response.ok) return;

    const errorData = await response.json().catch(() => null);
    if (response.status === 401) {
      throw new RpcError(refusalText(errorData) || "Authentication required", 401, errorData);
    }
    if (response.status === 403) {
      throw new RpcError(refusalText(errorData) || "Permission denied", 403, errorData);
    }
    if (!errorData && response.status === 415) {
      throw new RpcError("Server rejected data format (415).", 415, null);
    }
    throw new RpcError(
      refusalText(errorData) ||
        `Request failed: ${response.status} ${response.statusText}`,
      response.status,
      errorData,
    );
  }

  private uploadWithProgress<T>(args: {
    url: string;
    headers: Record<string, string>;
    body: FormData;
    controller: AbortController;
    credentials: RequestCredentials;
    options: RpcOptions;
  }): Promise<T> {
    const { url, headers, body, controller, credentials, options } = args;

    return new Promise<T>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", url, true);
      xhr.withCredentials = credentials === "include";

      for (const [key, value] of Object.entries(headers)) {
        xhr.setRequestHeader(key, value);
      }

      const onAbort = () => {
        try {
          xhr.abort();
        } catch {}
        const error = new Error("cancelled");
        error.name = "AbortError";
        reject(error);
      };
      controller.signal.addEventListener("abort", onAbort, { once: true });

      if (xhr.upload && options.onUploadProgress) {
        xhr.upload.onprogress = (event) => {
          const total = event.lengthComputable ? event.total : null;
          const percent =
            event.lengthComputable && event.total > 0
              ? Math.min(100, Math.max(0, (event.loaded / event.total) * 100))
              : null;

          options.onUploadProgress?.({ loaded: event.loaded, total, percent });
        };
      }

      xhr.onerror = () => {
        controller.signal.removeEventListener("abort", onAbort);
        reject(new Error("Network error (XHR upload)."));
      };

      xhr.onload = async () => {
        controller.signal.removeEventListener("abort", onAbort);

        if (xhr.status < 200 || xhr.status >= 300) {
          let parsed: any = null;
          try {
            parsed = JSON.parse(xhr.responseText || "null");
          } catch {}
          if (xhr.status === 401) {
            return reject(
              new RpcError(refusalText(parsed) || "Authentication required", 401, parsed),
            );
          }
          if (xhr.status === 403) {
            return reject(
              new RpcError(refusalText(parsed) || "Permission denied", 403, parsed),
            );
          }
          const message =
            refusalText(parsed) ||
            parsed?.message ||
            `Request failed: ${xhr.status} ${xhr.statusText}`;
          return reject(new RpcError(message, xhr.status, parsed));
        }

        const redirectTo = normalizeServerRedirectTarget(
          xhr.getResponseHeader("X-PP-Redirect") ||
            (xhr.status >= 300 && xhr.status < 400
              ? xhr.getResponseHeader("Location")
              : null),
        );

        if (redirectTo) {
          try {
            await this.redirect(redirectTo);
            options.onUploadComplete?.();
            return resolve({ redirected: true, to: redirectTo } as unknown as T);
          } catch (error) {
            return reject(error);
          }
        }

        const raw = xhr.responseText ?? "";
        let result: any = raw;
        try {
          result = JSON.parse(raw);
        } catch {}

        options.onUploadComplete?.();
        resolve(result as T);
      };

      try {
        xhr.send(body);
      } catch (error) {
        controller.signal.removeEventListener("abort", onAbort);
        reject(error);
      }
    });
  }

  private async handleStream(
    body: ReadableStream<Uint8Array>,
    options: RpcOptions,
    signal: AbortSignal,
  ): Promise<void> {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (signal.aborted) throw abortError();
        if (done) {
          options.onStreamComplete?.();
          break;
        }

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";

        for (const line of lines) {
          if (line.trim() === "" || !line.startsWith("data: ")) continue;

          const rawData = line.slice(6);
          let chunk: any = rawData;
          try {
            if (
              rawData === "true" ||
              rawData === "false" ||
              rawData === "null" ||
              !isNaN(Number(rawData)) ||
              rawData.startsWith("{") ||
              rawData.startsWith("[") ||
              rawData.startsWith('"')
            ) {
              chunk = JSON.parse(rawData);
            }
          } catch {}

          // A chunk read before an abort is not delivered after it.
          if (signal.aborted) throw abortError();
          // As a socket's messages: every chunk is delivered, and the state
          // it sets renders once per animation frame.
          nativeInputUpdateScheduler.runWithDeferral(true, () =>
            options.onStream?.(chunk),
          );
        }
      }
    } catch (error) {
      // An aborted stream is cancelled, not failed: the caller answers it.
      if (signal.aborted || isAbort(error)) throw abortError();
      if (options.onStreamError) {
        options.onStreamError(error);
      } else {
        throw error;
      }
    } finally {
      reader.releaseLock();
    }
  }
}

function abortError(): Error {
  const error = new Error("cancelled");
  error.name = "AbortError";
  return error;
}
