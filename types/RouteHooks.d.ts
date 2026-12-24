import type { HooksSystem } from "./HooksSystem.js";
import type { SearchParams } from "./ComponentRuntime.js";
export declare function installParams(raw: unknown): void;
export declare const usePathname: (hooks: HooksSystem) => string;
export declare const useSearchParams: (hooks: HooksSystem) => Readonly<Pick<URLSearchParams, "entries" | "get" | "getAll" | "has" | "keys" | "size" | "toString" | "values" | typeof Symbol.iterator> & {
    forEach(callback: (value: string, key: string, params: SearchParams) => void, thisArg?: unknown): void;
}>;
export declare const useParams: (hooks: HooksSystem) => Readonly<Record<string, string | readonly string[] | undefined>>;
export declare function publishRoute(): void;
