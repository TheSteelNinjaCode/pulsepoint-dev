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
export declare class RpcError extends Error implements RuntimeRpcError {
    readonly status: number;
    readonly errors: Record<string, string[]>;
    readonly requestId: string | null;
    readonly body: any;
    constructor(message: string, status: number, body?: any);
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
export declare class RpcScope {
    private readonly inFlight;
    private readonly latest;
    private disposed;
    get isDisposed(): boolean;
    /** A controller for a new call; with `replace`, the previous one of that name is aborted. */
    begin(functionName: string, replace: boolean): AbortController;
    end(functionName: string, controller: AbortController): void;
    /** Abort every call in flight. The scope stays usable. */
    abortAll(): void;
    /** Abort every call in flight and refuse later ones: the owner is gone. */
    dispose(): void;
}
/** The CSRF cookie names a page reads, most specific first; see `getCsrfToken`. */
export declare function csrfCookieNames(protocol: string, port: string): string[];
export declare class RpcClient {
    private readonly redirect;
    /** Calls made outside any component. */
    private readonly pageScope;
    constructor(redirect: RedirectHandler);
    /** Abort every call made outside a component. Test teardown uses it. */
    abortAll(): void;
    call<T = any>(functionName: string, payload?: Record<string, any> | FormData, options?: RpcOptions, scope?: RpcScope): Promise<T | void>;
    private getCsrfToken;
    private resolveUrl;
    private resolveCredentials;
    private ensureCsrfToken;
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
    private createFormData;
    private assertSuccessfulResponse;
    private uploadWithProgress;
    private handleStream;
}
